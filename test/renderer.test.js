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
  assert.equal(ui.pillWhenJustDone, 'done');
  assert.equal(ui.pillAfterNotice, 'busy');
});
