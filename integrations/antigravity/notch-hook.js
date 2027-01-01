#!/usr/bin/env node
/**
 * Antigravity hook bridge for AI Notch. Usage: notch-hook.js <PreInvocation|PreToolUse|Stop>
 * Reads the hook JSON from stdin and always prints a JSON answer.
 *
 * Antigravity treats a PreToolUse answer without a decision as "allow", so every path
 * that is not an explicit click in the Notch must answer "ask" (the normal prompt).
 */
import path from 'node:path';
import { TOKEN_HEADER, readToken } from '../../src/token.js';
import { isRisky } from './risky.js';

const PORT = process.env.AI_NOTCH_PORT || 47821;
// Shorter than the 330 s hook timeout in install.js, so "ask" is sent before the hook is killed.
const ANSWER_WAIT_MS = 280 * 1000;

const event = process.argv[2];

async function post(endpoint, payload, timeoutMs = 1500) {
  const res = await fetch(`http://127.0.0.1:${PORT}${endpoint}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', [TOKEN_HEADER]: readToken() },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(timeoutMs)
  });
  return res.json();
}

async function readInput() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

/**
 * Which app's window Focus should open; the CLI has none of its own. The transcript folder
 * does not tell the two apps apart: the IDE also stores chats under "antigravity".
 */
function processName(input) {
  return /[\\/]antigravity-cli[\\/]/.test(input.transcriptPath || '') ? undefined : 'Antigravity*';
}

async function handle(input) {
  const session = {
    source: 'antigravity',
    sessionId: `antigravity:${input.conversationId || 'default'}`,
    title: path.basename(input.workspacePaths?.[0] || input.cwd || '') || 'Antigravity',
    meta: { processName: processName(input) }
  };

  if (event === 'PreInvocation') {
    await post('/event', { ...session, state: 'working', summary: 'Antigravity is working...' });
  } else if (event === 'Stop') {
    if (input.fullyIdle === false) return {}; // background tasks are still running
    const reason = String(input.terminationReason || '').toUpperCase();
    await post('/event', {
      ...session,
      state: reason === 'USER_CANCELED' ? 'session_end' : 'completed',
      summary: reason === 'ERROR' ? 'Antigravity stopped with an error' : 'Antigravity finished'
    });
  } else if (event === 'PreToolUse') {
    const command = String(input.toolCall?.args?.CommandLine || '');
    if (!isRisky(command)) return { decision: 'ask' };
    const { decision } = await post(
      '/permission',
      { ...session, prompt: { summary: 'Antigravity wants to run a risky command', command } },
      ANSWER_WAIT_MS
    );
    if (decision === 'allow') return { decision, reason: 'Approved in AI Notch' };
    if (decision === 'deny') return { decision, reason: 'Denied by the user in AI Notch' };
    return { decision: 'ask' };
  }
  return {};
}

let answer;
try {
  answer = await handle(await readInput());
} catch {
  // Notch closed, no answer in time, or unexpected input.
  answer = event === 'PreToolUse' ? { decision: 'ask' } : {};
}
process.stdout.write(JSON.stringify(answer));
