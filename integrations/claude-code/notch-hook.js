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
const HUB_PORT = 47821;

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
  // The desktop app's window is named after the session, not the project folder.
  const meta = process.env.CLAUDE_CODE_ENTRYPOINT === 'claude-desktop' ? { processName: 'claude' } : {};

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

