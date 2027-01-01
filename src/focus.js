import { execFile } from 'node:child_process';

const FALLBACK_TITLES = {
  cursor: 'Cursor',
  antigravity: 'Antigravity',
  claude: 'Claude',
  chrome: 'Chrome'
};

// Constant script: the title and PID come from outside the app, so they are passed
// as environment variables and never become part of the PowerShell source.
const PS_SCRIPT = `
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class WinFocus {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
}
"@
$target = $null
$targetPid = [int]$env:NOTCH_FOCUS_PID
$title = $env:NOTCH_FOCUS_TITLE
if ($targetPid -gt 0) {
  $p = Get-Process -Id $targetPid -ErrorAction SilentlyContinue
  if ($p -and $p.MainWindowHandle -ne 0) { $target = $p.MainWindowHandle }
}
if (-not $target -and $title) {
  $match = Get-Process | Where-Object {
    $_.MainWindowHandle -ne 0 -and
    $_.MainWindowTitle.IndexOf($title, [StringComparison]::OrdinalIgnoreCase) -ge 0
  } | Select-Object -First 1
  if ($match) { $target = $match.MainWindowHandle }
}
if ($target) {
  if ([WinFocus]::IsIconic($target)) { [WinFocus]::ShowWindow($target, 9) | Out-Null }
  [WinFocus]::SetForegroundWindow($target) | Out-Null
  Write-Output 'found'
}
`;

/**
 * Focuses a Windows application window by PID or window title substring.
 * Resolves to true if a matching window was found.
 */
export function focusWindow({ pid, windowTitle, source } = {}) {
  const title = String(windowTitle || FALLBACK_TITLES[source] || '').replace(/\0/g, '');
  const numericPid = Number.isInteger(pid) && pid > 0 ? pid : 0;

  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', PS_SCRIPT],
      {
        windowsHide: true,
        env: { ...process.env, NOTCH_FOCUS_PID: String(numericPid), NOTCH_FOCUS_TITLE: title }
      },
      (err, stdout) => resolve(!err && stdout.includes('found'))
    );
  });
}
