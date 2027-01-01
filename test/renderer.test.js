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

test('a double-click answers only the first of two cards', () => {
  assert.deepEqual(ui.doubleClick, ['allow', 'pending']);
  assert.equal(ui.laterClick, 'allow');
});

test('a long command shows a hint until it has been scrolled to the end', () => {
  assert.equal(ui.hintOnLong, true);
  assert.equal(ui.hintAtEnd, false);
});

test('a finished session is announced, then gives way to a running one', () => {
  assert.equal(ui.dotWhenJustDone, 'completed');
  assert.equal(ui.dotAfterNotice, 'working');
});

test('hovering lists every AI, and a row opens its own window', () => {
  assert.equal(ui.modeBeforeHover, 'state-dot');
  assert.equal(ui.modeOnHover, 'state-list');
  assert.deepEqual(ui.rows, [
    'ChatGPT|Chrome|Working',
    'Claude Code|notch for ai|Working',
    'Antigravity|reactNode|Finished'
  ]);
  assert.deepEqual(ui.focused, ['cc']);
  assert.equal(ui.rowsAfterRemove.length, 2);
});

test('cards come before the list, and a row opens its own card', () => {
  assert.equal(ui.modeWithCard, 'state-expanded');
  assert.equal(ui.modeCollapsed, 'state-list');
  assert.deepEqual(ui.collapsedAway, ['state-dot', 'attention']);
  assert.equal(ui.urgentFirst, true);
  assert.equal(ui.cardFromRow, 'p2');
  assert.deepEqual(ui.answeredFromRow, ['pending', 'allow', true]);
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
