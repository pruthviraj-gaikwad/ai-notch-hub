import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { EventHub } from '../src/hub.js';

const script = fileURLToPath(new URL('../integrations/claude-code/notch-hook.js', import.meta.url));
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'notch-claude-'));
let hub;

before(async () => {
  fs.mkdirSync(path.join(home, '.ai-notch'));
  fs.writeFileSync(path.join(home, '.ai-notch', 'token'), 'test-token');
  hub = new EventHub(0, 'test-token');
  await hub.start();
});
after(() => {
  hub.stop();
  hub.server.closeAllConnections();
  fs.rmSync(home, { recursive: true, force: true });
});

function runHook(input) {
  const env = { ...process.env, USERPROFILE: home, HOME: home, AI_NOTCH_PORT: hub.server.address().port };
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [script], { env });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.on('close', (code) => resolve({ code, out }));
    child.stdin.end(JSON.stringify({ session_id: 's', cwd: 'C:\\code\\my app', ...input }));
  });
}
const session = () => hub.sessions.get('claude:s');

test("Claude's question is shown, then cleared once answered", async () => {
  const question = {
    tool_name: 'AskUserQuestion',
    tool_input: { questions: [{ question: 'Delete it?', options: [{ label: 'No' }, { label: 'Yes' }] }] }
  };
  // No output: the hook must never answer or block the question.
  assert.deepEqual(await runHook({ hook_event_name: 'PreToolUse', ...question }), { code: 0, out: '' });
  assert.equal(session().state, 'needs_input');
  assert.equal(session().command, 'Delete it?\n• No\n• Yes');

  await runHook({
    hook_event_name: 'Notification',
    message: 'Claude needs your permission to use AskUserQuestion'
  });
  assert.equal(session().command, 'Delete it?\n• No\n• Yes');

  for (const answered of ['PostToolUse', 'PostToolUseFailure']) {
    await runHook({ hook_event_name: 'PreToolUse', ...question });
    await runHook({ hook_event_name: answered, ...question });
    assert.equal(session().state, 'working');
    assert.equal(session().command, '');
  }

  await runHook({ hook_event_name: 'PreToolUse', tool_name: 'ExitPlanMode', tool_input: {} });
  assert.equal(session().summary, 'Claude wants your OK on a plan');
});

test('a next-step question stays until the user replies', async () => {
  const box = (tool_input) =>
    runHook({ hook_event_name: 'PreToolUse', tool_name: 'mcp__ccd_turn__wrap_up', tool_input });
  const remind = { hook_event_name: 'Notification', message: 'Claude is waiting for your input' };
  const shown = () => [session().state, session().summary, session().command];

  const result = await box({
    recap: 'r',
    ask: 'Ready to try it?',
    steps: [{ number: 8, text: 'Try it' }, { text: 'Save it' }]
  });
  assert.deepEqual(result, { code: 0, out: '' });
  const question = ['needs_input', 'Ready to try it?', '• 8. Try it\n• Save it'];
  assert.deepEqual(shown(), question);
  await runHook({ hook_event_name: 'Stop' });
  await runHook(remind);
  assert.deepEqual(shown(), question);

  await runHook({ hook_event_name: 'UserPromptSubmit' });
  assert.equal(session().state, 'working');
  await runHook({ hook_event_name: 'Stop' });
  assert.equal(session().state, 'completed');

  await box({ recap: 'r', ask: 'Save?', actions: [{ label: 'Yes' }, { action: 'create_pr' }] });
  assert.equal(session().command, '• Yes\n• create pr');

  // A later turn with nothing to decide ends as finished.
  await box({ recap: 'r' });
  await runHook({ hook_event_name: 'Stop' });
  assert.equal(session().state, 'completed');
});
