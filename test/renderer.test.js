import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import { before, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const electron = createRequire(import.meta.url)('electron');
let ui;

before(async () => {
  const harness = fileURLToPath(new URL('../test-support/ui-harness.js', import.meta.url));
  const stdout = await new Promise((resolve, reject) => {
    execFile(electron, [harness], { timeout: 30000 }, (err, out, stderr) =>
      err ? reject(new Error(`${err.message}\n${stderr}`)) : resolve(out)
    );
  });
  ui = JSON.parse(stdout.match(/RESULT (.*)/)[1]);
});

test('a click on Approve registers even if an update arrives mid-click', () => {
  assert.equal(ui.clickDuringUpdate, 'allow');
});

test('after the answer nothing is left on screen and nothing blocks clicks', () => {
  assert.deepEqual(ui.afterAnswer, ['state-hidden', false]);
});

test('a double-click answers only the first of two cards', () => {
  assert.deepEqual(ui.doubleClick, ['allow', 'pending']);
  assert.equal(ui.laterClick, 'allow');
});

test('a long command shows a hint until it has been scrolled to the end', () => {
  assert.equal(ui.hintOnLong, true);
  assert.equal(ui.hintAtEnd, false);
});

test('the tray list shows every AI, the top of the screen none of them', () => {
  assert.equal(ui.emptyList, 'state-compact');
  assert.equal(ui.modeOfList, 'state-list');
  assert.equal(ui.nothingAtTop, 'state-hidden');
  assert.deepEqual(ui.rows, [
    'ChatGPT|Chrome|Working',
    'Claude Code|notch for ai|Working',
    'Antigravity|reactNode|Finished'
  ]);
  assert.deepEqual(ui.focused, ['cc']);
  assert.equal(ui.rowsAfterRemove.length, 2);
});

test('a collapsed card leaves an orange dot, and a row opens its own card', () => {
  assert.equal(ui.modeWithCard, 'state-expanded');
  // ... hovering over the dot shows the card for as long as the mouse stays.
  assert.deepEqual(ui.collapsed, ['state-dot', 'attention', 'state-expanded', 'state-dot']);
  assert.equal(ui.urgentFirst, true);
  assert.deepEqual(ui.cardFromRow, ['state-expanded', 'p2']);
  assert.deepEqual(ui.answeredFromRow, ['pending', 'allow']);
});

test('a question from the session in front of the user only turns the dot orange', () => {
  assert.deepEqual(ui.inSight, [
    'state-dot attention',
    'state-expanded attention', // hovering opens it
    'state-dot attention',
    'state-expanded attention', // the user switched away
    'state-expanded attention', // another session asks
    'other'
  ]);
  // Opening by itself, the card ignores clicks for a moment.
  assert.deepEqual(ui.permissionInSight, ['state-dot attention', 'state-expanded', true]);
});
