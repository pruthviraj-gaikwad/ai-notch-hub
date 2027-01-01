import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const folder = fileURLToPath(new URL('../integrations/claude-code/', import.meta.url));
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'notch-install-'));
const example = JSON.parse(fs.readFileSync(path.join(folder, 'settings.example.json'), 'utf8')).hooks;
let configDir;
let count = 0;

beforeEach(() => {
  configDir = path.join(root, String(++count), '.claude');
});
after(() => fs.rmSync(root, { recursive: true, force: true }));

const file = () => path.join(configDir, 'settings.json');
const read = () => JSON.parse(fs.readFileSync(file(), 'utf8'));
const backups = () => fs.readdirSync(configDir).filter((f) => f.endsWith('.bak'));
function write(content) {
  fs.mkdirSync(configDir, { recursive: true });
  fs.writeFileSync(file(), typeof content === 'string' ? content : JSON.stringify(content));
}
function install() {
  const home = path.dirname(configDir);
  const env = { ...process.env, USERPROFILE: home, HOME: home };
  delete env.CLAUDE_CONFIG_DIR; // never the real settings
  return spawnSync(process.execPath, [path.join(folder, 'install.js')], { env, encoding: 'utf8' });
}
const commands = (hooks) => Object.values(hooks).flat().flatMap((g) => g.hooks.map((h) => h.command));

test('a new user gets every hook, pointing to this folder', () => {
  assert.equal(install().status, 0);
  const { hooks } = read();
  assert.deepEqual(Object.keys(hooks), Object.keys(example));
  const expected = `node "${path.join(folder, 'notch-hook.js').replaceAll('\\', '/')}"`;
  for (const command of commands(hooks)) assert.equal(command, expected);
  assert.equal(hooks.PermissionRequest[0].matcher, example.PermissionRequest[0].matcher);
  assert.deepEqual(backups(), []);
});

test('other settings and hooks are kept and backed up; a second run changes nothing', () => {
  const mine = { matcher: 'Bash', hooks: [{ type: 'command', command: 'my-check' }] };
  const original = { model: 'opus', hooks: { PreToolUse: [mine], SessionStart: [mine] }, env: { A: '1' } };
  write(original);
  assert.equal(install().status, 0);
  const installed = read();
  assert.deepEqual([installed.model, installed.env], ['opus', { A: '1' }]);
  assert.deepEqual(installed.hooks.SessionStart, [mine]);
  assert.deepEqual(installed.hooks.PreToolUse[0], mine);
  assert.equal(installed.hooks.PreToolUse.length, 2);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(configDir, backups()[0]), 'utf8')), original);

  const text = fs.readFileSync(file(), 'utf8');
  assert.match(install().stdout, /already/);
  assert.equal(fs.readFileSync(file(), 'utf8'), text);
  assert.equal(backups().length, 1);
});

test('hooks from an old folder are replaced, even next to an own hook', () => {
  const old = { type: 'command', command: 'node "d:\\old\\integrations\\claude-code\\notch-hook.js"' };
  const mine = { type: 'command', command: 'my-check' };
  write({ hooks: { Stop: [{ hooks: [old, mine] }], SubagentStop: [{ hooks: [old] }] } });
  assert.equal(install().status, 0);
  const { hooks } = read();
  assert.ok(!commands(hooks).some((c) => c.includes('old')));
  assert.deepEqual(hooks.Stop[0], { hooks: [mine] });
  assert.equal(hooks.Stop.length, 2);
  assert.ok(!('SubagentStop' in hooks));
});

test('settings it cannot understand are left alone', () => {
  for (const broken of ['{ "model": "opus", ', '[]', '{"hooks": {"Stop": {}}}']) {
    write(broken);
    const { status, stderr } = install();
    assert.equal(status, 1);
    assert.match(stderr, /Could not install/);
    assert.equal(fs.readFileSync(file(), 'utf8'), broken);
    assert.deepEqual(backups(), []);
  }
});
