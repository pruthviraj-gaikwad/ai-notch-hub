#!/usr/bin/env node
/**
 * Claude Code Hook Bridge for AI Notch
 * Reads hook JSON from stdin and forwards to http://127.0.0.1:47821.
 * Fails open (exits 0 silently) if AI Notch is not running.
 */
import http from 'node:http';
import path from 'node:path';
import { TOKEN_HEADER, readToken } from '../../src/token.js';

const HUB_HOST = '127.0.0.1';
const HUB_PORT = process.env.AI_NOTCH_PORT || 47821;

function postJson(endpoint, payload, timeoutMs = 1500) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify(payload);
    const req = http.request(
      {
        hostname: HUB_HOST,
        port: HUB_PORT,
        path: endpoint,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(body),
          [TOKEN_HEADER]: readToken()
        },
        timeout: timeoutMs
      },
      (res) => {
        let data = '';
        res.on('data', (chunk) => (data += chunk));
        res.on('end', () => {
          try {
            resolve(JSON.parse(data || '{}'));
          } catch {
            resolve({});
          }
        });
      }
    );
    req.on('error', reject);
    req.on('timeout', () => {
      req.destroy(new Error('Request timed out'));
    });
    req.write(body);
    req.end();
  });
}

// The Claude desktop app's "next step" box, filled in just before a turn ends.
const NEXT_STEP_TOOL = 'mcp__ccd_turn__wrap_up';

/** The event for a next-step box; without a question in it nothing waits for the user. */
function describeNextStep({ ask, steps, actions } = {}) {
  if (!ask) return { state: 'working', summary: 'Claude is working...' };
  const list = (value) => (Array.isArray(value) ? value : []);
  const lines = [
    ...list(steps).map((s) => (s.number ? `${s.number}. ${s.text}` : s.text)),
    ...list(actions).map((a) => a.label || String(a.action || '').replaceAll('_', ' '))
  ];
  return {
    state: 'needs_input',
    awaitingReply: true,
    summary: ask,
    command: lines.filter(Boolean).map((line) => `• ${line}`).join('\n')
  };
}

/** What to show for a prompt the Notch cannot answer itself, or null for any other tool. */
function describeQuestion({ tool_name: toolName, tool_input: toolInput }) {
  if (toolName === 'ExitPlanMode') return { summary: 'Claude wants your OK on a plan' };
  if (toolName !== 'AskUserQuestion') return null;
  const command = (toolInput?.questions || [])
    .map(({ question, options = [] }) => [question, ...options.map((o) => `• ${o.label}`)].join('\n'))
    .join('\n\n');
  return { summary: 'Claude has a question for you', command };
}

async function main() {
  const chunks = [];
  for await (const chunk of process.stdin) {
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return;

  let input;
  try {
    input = JSON.parse(raw);
  } catch {
    return;
  }

  const eventName = input.hook_event_name || '';
  const sessionId = `claude:${input.session_id || 'default'}`;
  const title = input.cwd ? path.basename(input.cwd) : 'Claude Code';
  // The desktop app's window is named after the session, not the project folder. hostSession is
  // the app's own id, which lets the Notch know when the user is already looking at this session.
  const meta =
    process.env.CLAUDE_CODE_ENTRYPOINT === 'claude-desktop'
      ? { processName: 'claude', hostSession: process.env.CLAUDE_CODE_HOST_SESSION_ID }
      : {};

  if (eventName === 'PreToolUse' && input.tool_name === NEXT_STEP_TOOL) {
    const event = describeNextStep(input.tool_input);
    await postJson('/event', { source: 'claude', sessionId, title, meta, ...event }).catch(() => {});
    return;
  }

  // Questions are shown when asked; once answered (or dismissed) Claude is working again.
  if (eventName === 'PreToolUse' || eventName === 'PostToolUse' || eventName === 'PostToolUseFailure') {
    const question = describeQuestion(input);
    if (!question) return;
    const event =
      eventName === 'PreToolUse'
        ? { state: 'needs_input', ...question }
        : { state: 'working', summary: 'Claude is working...' };
    await postJson('/event', { source: 'claude', sessionId, title, meta, ...event }).catch(() => {});
    return;
  }

  if (eventName === 'UserPromptSubmit') {
    await postJson('/event', {
      source: 'claude',
      sessionId,
      title,
      meta,
      state: 'working',
      summary: 'Claude is working...'
    }).catch(() => {});
    return;
  }

  if (eventName === 'Stop') {
    await postJson('/event', {
      source: 'claude',
      sessionId,
      title,
      meta,
      state: 'completed',
      summary: 'Claude finished its response'
    }).catch(() => {});
    return;
  }

  if (eventName === 'Notification') {
    // Claude's reminder would replace the question already shown, or bring back a dismissed one.
    if (/AskUserQuestion|ExitPlanMode/.test(input.message || '')) return;
    await postJson('/event', {
      source: 'claude',
      sessionId,
      title,
      meta,
      state: 'needs_input',
      summary: input.message || 'Claude needs your input'
    }).catch(() => {});
    return;
  }

  if (eventName === 'PermissionRequest') {
    const toolName = input.tool_name || 'Tool';
    // These need an actual answer from the user, not just allow/deny.
    if (toolName === 'AskUserQuestion' || toolName === 'ExitPlanMode') return;
    const toolInput = input.tool_input || {};
    const command =
      toolInput.command ||
      toolInput.file_path ||
      (Object.keys(toolInput).length ? JSON.stringify(toolInput) : '');

    try {
      const resp = await postJson(
        '/permission',
        {
          source: 'claude',
          sessionId,
          title,
          meta,
          prompt: {
            summary: `Allow ${toolName}?`,
            command
          }
        },
        5 * 60 * 1000 // Wait up to 5 mins for user click in Notch
      );

      if (resp.decision === 'allow' || resp.decision === 'deny') {
        process.stdout.write(
          JSON.stringify({
            hookSpecificOutput: {
              hookEventName: 'PermissionRequest',
              decision:
                resp.decision === 'allow'
                  ? { behavior: 'allow' }
                  : { behavior: 'deny', message: resp.reason || 'Denied in AI Notch' }
            }
          })
        );
      }
    } catch {
      // Hub unreachable or timed out -> fail open to normal Claude prompt
    }
  }
}

main().catch(() => process.exit(0));

