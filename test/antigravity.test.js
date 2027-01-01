import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { isRisky } from '../integrations/antigravity/risky.js';
import { EventHub } from '../src/hub.js';

const installer = fileURLToPath(new URL('../integrations/antigravity/install.js', import.meta.url));
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'notch home-'));
const configDir = path.join(home, '.gemini', 'config');
const hooksFile = path.join(configDir, 'hooks.json');
const windowsOnly = { skip: process.platform !== 'win32' };
let hub;
let env;

before(async () => {
  fs.mkdirSync(path.join(home, '.ai-notch'));
  fs.writeFileSync(path.join(home, '.ai-notch', 'token'), 'test-token');
  hub = new EventHub(0, 'test-token');
  await hub.start();
  env = { ...process.env, USERPROFILE: home, HOME: home, AI_NOTCH_PORT: hub.server.address().port };

  fs.mkdirSync(configDir, { recursive: true });
  fs.writeFileSync(hooksFile, '{"mine":{"Stop":[{"command":"echo {}"}]}}');
  execFileSync(process.execPath, [installer], { env });
});
after(() => {
  hub.stop();
  hub.server.closeAllConnections();
  fs.rmSync(home, { recursive: true, force: true });
});

/** Runs the installed hook the way Antigravity does on Windows. */
function runHook(event, input, extraEnv = {}) {
  const { 'ai-notch': hooks } = JSON.parse(fs.readFileSync(hooksFile, 'utf8'));
  const { command } = event === 'PreToolUse' ? hooks[event][0].hooks[0] : hooks[event][0];
  return new Promise((resolve) => {
    const child = spawn('cmd', ['/c', command], { cwd: configDir, env: { ...env, ...extraEnv } });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.on('close', (code) => resolve({ code, answer: JSON.parse(out) }));
    child.stdin.end(
      JSON.stringify({
        conversationId: 'c1',
        workspacePaths: ['C:\\code\\my app'],
        transcriptPath: 'C:\\Users\\x\\.gemini\\antigravity-ide\\brain\\t.jsonl',
        ...input
      })
    );
  });
}
const command = (CommandLine) => ({ toolCall: { name: 'run_command', args: { CommandLine } } });

async function answerCard(decision) {
  for (let i = 0; i < 200 && !hub.pendingPermissions.size; i++) await new Promise((r) => setTimeout(r, 20));
  const [{ item }] = hub.pendingPermissions.values();
  hub.resolvePermission(item.requestId, decision);
  return item;
}

test('only risky commands are recognised', () => {
  for (const c of [
    'git push', 'git -C "a b" push origin main', 'npm test && git push --force', 'git reset HEAD~1 --hard',
    'git clean -fd', 'rm -rf build', 'sudo rm x', '/bin/rm x', 'cmd /c "del a.txt"', 'rmdir /s x',
    'Remove-Item x -Recurse', 'ls; rm x', 'npm publish', 'pnpm -r publish', 'find . -name x -delete'
  ]) assert.equal(isRisky(c), true, c);
  for (const c of [
    'git status', 'git pull', 'git reset --soft HEAD~1', 'npm test', 'npm run format', 'echo warm',
    'cat model.py', 'dir', 'node delta.js', 'ls | grep push'
  ]) assert.equal(isRisky(c), false, c);
});

test('installing keeps existing hooks and backs them up', () => {
  assert.ok(JSON.parse(fs.readFileSync(hooksFile, 'utf8')).mine);
  assert.equal(fs.readdirSync(configDir).filter((f) => f.endsWith('.bak')).length, 1);
});

test('a risky command returns what was clicked in the notch', windowsOnly, async () => {
  for (const decision of ['allow', 'deny']) {
    const result = runHook('PreToolUse', command('git push'));
    const card = await answerCard(decision);
    assert.equal(card.command, 'git push');
    assert.equal(card.title, 'my app');
    assert.equal(card.meta.processName, 'Antigravity*');
    assert.equal((await result).answer.decision, decision);
  }
});

test('everything except a click falls back to the normal prompt', windowsOnly, async () => {
  const noAnswer = runHook('PreToolUse', command('git push'));
  await answerCard('ask');
  const results = await Promise.all([
    noAnswer,
    runHook('PreToolUse', command('npm test')),
    runHook('PreToolUse', command('git push'), { AI_NOTCH_PORT: '9' }), // notch closed
    runHook('PreToolUse', command('git push'), { PATH: `${process.env.SystemRoot}\\System32` }) // no Node
  ]);
  for (const { code, answer } of results) {
    assert.equal(code, 0);
    assert.deepEqual(answer, { decision: 'ask' });
  }
  assert.equal(hub.pendingPermissions.size, 0);
});

test('working and finished are shown', windowsOnly, async () => {
  const state = () => hub.sessions.get('antigravity:c1')?.state;
  assert.deepEqual((await runHook('PreInvocation', { invocationNum: 0 })).answer, {});
  assert.equal(state(), 'working');
  await runHook('Stop', { fullyIdle: false });
  assert.equal(state(), 'working');
  assert.deepEqual((await runHook('Stop', { fullyIdle: true, terminationReason: 'NO_TOOL_CALL' })).answer, {});
  assert.equal(state(), 'completed');
});
