import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ChatTracker, watchDesktopChat } from '../src/desktop-chat.js';

/** Each check is [chat, answering]; returns the reported states. */
function track(...checks) {
  const states = [];
  const tracker = new ChatTracker((event) => states.push(event.state));
  for (const [chat, answering = false] of checks) tracker.check({ chat, answering });
  return states;
}

test('an answer is reported once as working, then finished', () => {
  assert.deepEqual(track(['a'], ['a', true], ['a', true], ['a'], ['a'], ['a']), ['working', 'completed']);
  assert.deepEqual(track(['new', true], ['b'], ['b']), ['working', 'completed']);
  assert.deepEqual(track(['a', true], ['a'], ['a', true]), ['working'], 'one missed check is ignored');
});

test('leaving a chat mid-answer never claims it finished', () => {
  assert.deepEqual(track(['a', true], [null], [null]), ['working', 'session_end']);
  assert.deepEqual(track(['a', true], ['b'], ['b']), ['working', 'session_end']);
  assert.deepEqual(track([null], ['a'], ['b']), []);
});

test('the watcher starts and stops', { skip: process.platform !== 'win32' }, async () => {
  const stop = watchDesktopChat(() => {});
  await new Promise((r) => setTimeout(r, 1500));
  stop();
});
