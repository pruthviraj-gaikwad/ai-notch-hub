/**
 * Watches the Claude desktop app through Windows UI Automation (made for screen readers):
 * - chats, which have no hooks or API: is one open, and is its "Stop response" button present?
 * - which Claude Code session is in front of the user, so its questions need no card.
 * Only the page address and that button are read from the window.
 */
import { spawn } from 'node:child_process';
import readline from 'node:readline';

const RESTART_MS = 30 * 1000;
// One missed check must not look like the end of an answer.
const CHECKS_TO_BELIEVE = 2;

const SESSION = {
  source: 'claude-desktop',
  sessionId: 'claude-desktop:chat',
  title: 'Desktop app',
  meta: { processName: 'claude' }
};

// Prints one JSON line per check. Exits with the Notch, even if that is killed.
const PS_SCRIPT = `
$ErrorActionPreference = 'Stop'
Add-Type -Namespace Notch -Name Win -MemberDefinition '[DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow(); [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr window, out uint processId);'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
$element = [Windows.Automation.AutomationElement]
$all = [Windows.Automation.TreeScope]::Descendants
$isPage = New-Object Windows.Automation.PropertyCondition($element::ControlTypeProperty, [Windows.Automation.ControlType]::Document)
$isStop = New-Object Windows.Automation.AndCondition(
  (New-Object Windows.Automation.PropertyCondition($element::ControlTypeProperty, [Windows.Automation.ControlType]::Button)),
  (New-Object Windows.Automation.PropertyCondition($element::NameProperty, 'Stop response')))
while (Get-Process -Id $env:NOTCH_PID -ErrorAction SilentlyContinue) {
  $chat = $null
  $answering = $false
  $session = $null
  $pageSeen = $false
  $claude = @(Get-Process claude -ErrorAction SilentlyContinue)
  $frontWindow = [Notch.Win]::GetForegroundWindow()
  $frontId = 0
  [void][Notch.Win]::GetWindowThreadProcessId($frontWindow, [ref]$frontId)
  $front = $claude.Id -contains $frontId
  $windows = @($claude.MainWindowHandle | Where-Object { $_ -and $_ -ne 0 })
  if ($front -and $windows -notcontains $frontWindow) { $windows += $frontWindow }
  foreach ($handle in $windows) {
    try {
      $window = $element::FromHandle($handle)
      foreach ($page in $window.FindAll($all, $isPage)) {
        $pattern = $null
        if (-not $page.TryGetCurrentPattern([Windows.Automation.ValuePattern]::Pattern, [ref]$pattern)) { continue }
        $address = $pattern.Current.Value
        if ($front -and $handle -eq $frontWindow -and $address -match '^https://claude\\.ai/') {
          $pageSeen = $true
          if ($address -match '/(local_[\\w-]+)') { $session = $Matches[1] }
        }
        if ($address -match '^https://claude\\.ai/(new|chat/[\\w-]+)') {
          $chat = $Matches[1]
          $answering = $null -ne $window.FindFirst($all, $isStop)
        }
      }
    } catch { }
  }
  [Console]::Out.WriteLine((@{ chat = $chat; answering = $answering; front = $front; pageSeen = $pageSeen; session = $session } | ConvertTo-Json -Compress))
  if ($windows.Count) { Start-Sleep -Milliseconds 1500 } else { Start-Sleep -Seconds 10 }
}
`;

/** Turns checks of the window into events for the hub. */
export class ChatTracker {
  constructor(report) {
    this.report = report;
    this.answeringChat = null; // the chat being answered, or null
    this.quietChecks = 0;
  }

  check({ chat, answering }) {
    if (answering) {
      if (!this.answeringChat) this._send('working', 'Claude is answering...');
      this.answeringChat = chat;
      this.quietChecks = 0;
      return;
    }
    if (!this.answeringChat || ++this.quietChecks < CHECKS_TO_BELIEVE) return;

    // A new chat gets its own address while it is being answered.
    const sameChat = chat && (chat === this.answeringChat || this.answeringChat === 'new');
    this.answeringChat = null;
    // Out of sight the end of the answer is unknown, so do not claim it finished.
    if (sameChat) this._send('completed', 'Claude finished its response');
    else this._send('session_end');
  }

  /** No more checks are coming. */
  lostSight() {
    for (let i = 0; i < CHECKS_TO_BELIEVE; i++) this.check({ chat: null, answering: false });
  }

  _send(state, summary) {
    this.report({ ...SESSION, state, summary });
  }
}

/** The session in front of the user, null if none, or undefined if this check could not tell. */
export function viewedSession({ front, pageSeen, session }) {
  if (!front) return null;
  return pageSeen ? session : undefined;
}

/**
 * Starts watching; returns a function that stops it. `onView` gets the id of the Claude Code
 * session the user is looking at, or null.
 */
export function watchDesktopChat(report, onView = () => {}) {
  if (process.platform !== 'win32') return () => {};
  const tracker = new ChatTracker(report);
  let child = null;
  let restart = null;

  const start = () => {
    child = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(PS_SCRIPT, 'utf16le').toString('base64')],
      { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, NOTCH_PID: String(process.pid) } }
    );
    readline.createInterface({ input: child.stdout }).on('line', (line) => {
      try {
        const result = JSON.parse(line);
        tracker.check(result);
        const session = viewedSession(result);
        if (session !== undefined) onView(session);
      } catch {
        // Not a check result
      }
    });
    child.on('error', () => {}); // 'close' follows
    child.on('close', () => {
      tracker.lostSight();
      onView(null);
      restart = setTimeout(start, RESTART_MS);
    });
  };
  start();

  return () => {
    child.removeAllListeners('close');
    clearTimeout(restart);
    child.kill();
    tracker.lostSight();
    onView(null);
  };
}
