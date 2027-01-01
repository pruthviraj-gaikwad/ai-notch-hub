import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import { WebSocket } from 'ws';
import { focusWindow } from '../src/focus.js';
import { EventHub, EXTENSION_ORIGIN } from '../src/hub.js';
import { TOKEN_HEADER } from '../src/token.js';

const TOKEN = 'test-token';
const AUTH = { [TOKEN_HEADER]: TOKEN };
let hub;
let port;

before(async () => {
  hub = new EventHub(0, TOKEN);
  await hub.start();
  port = hub.server.address().port;
});
after(() => {
  hub.stop();
  hub.server.closeAllConnections();
});
beforeEach(() => hub.clearAll());

function send(method, url, { headers = AUTH, body, onRequest } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: url, headers }, (res) => {
      let data = '';
      res.on('data', (c) => (data += c));
      res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(data) }));
    });
    req.on('error', reject);
    req.end(body && JSON.stringify(body));
    onRequest?.(req);
  });
}

async function until(check) {
  for (let i = 0; i < 100; i++) {
    if (check()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  assert.fail('condition not met in time');
}

const permission = (requestId) => ({
  source: 'claude',
  sessionId: `s-${requestId}`,
  prompt: { requestId, command: 'git push' }
});

test('rejects missing token, web origins and foreign hosts', async () => {
  assert.equal((await send('GET', '/state', { headers: {} })).status, 401);
  assert.equal((await send('GET', '/state', { headers: { ...AUTH, origin: 'https://evil.example' } })).status, 403);
  assert.equal((await send('GET', '/state', { headers: { ...AUTH, host: `evil.example:${port}` } })).status, 403);
  assert.equal((await send('GET', '/state')).status, 200);
});

test('a decision must be explicit, and reaches the waiting caller', async () => {
  const waiting = send('POST', '/permission', { body: permission('a') });
  await until(() => hub.pendingPermissions.has('a'));
  assert.equal((await send('POST', '/resolve', { body: { requestId: 'a' } })).status, 400);
  assert.ok(hub.pendingPermissions.has('a'));
  await send('POST', '/resolve', { body: { requestId: 'a', decision: 'allow' } });
  assert.equal((await waiting).body.decision, 'allow');
});

test('the card clears when the caller disconnects', async () => {
  let req;
  const waiting = send('POST', '/permission', { body: permission('b'), onRequest: (r) => (req = r) });
  waiting.catch(() => {});
  await until(() => hub.pendingPermissions.has('b'));
  req.destroy();
  await until(() => !hub.pendingPermissions.has('b'));
});

test('quitting hands pending requests back instead of denying them', async () => {
  const other = new EventHub(0, TOKEN);
  await other.start();
  const waiting = other.requestPermission(permission('c'));
  other.stop();
  assert.equal((await waiting).decision, 'ask');
});

test('a repeated notification does not leave a card behind after the answer', async () => {
  const waiting = hub.requestPermission(permission('d'));
  hub.ingestEvent({ source: 'claude', sessionId: 's-d', state: 'needs_input' });
  hub.resolvePermission('d', 'deny');
  await waiting;
  assert.equal(hub.sessions.get('s-d').state, 'working');
});

test('a prompt answered in the terminal is withdrawn when the session moves on', async () => {
  const waiting = hub.requestPermission(permission('e'));
  hub.ingestEvent({ source: 'claude', sessionId: 's-e', state: 'completed' });
  assert.equal((await waiting).decision, 'ask');
  assert.equal(hub.pendingPermissions.size, 0);
  assert.equal(hub.sessions.get('s-e').state, 'completed');
});

test('sockets accept only the bundled extension or a token', async () => {
  const connects = (headers) =>
    new Promise((resolve) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}`, { headers });
      ws.on('open', () => (ws.close(), resolve(true)));
      ws.on('error', () => resolve(false));
    });
  assert.equal(await connects({ origin: 'https://evil.example' }), false);
  assert.equal(await connects({ origin: 'chrome-extension://aaaa' }), false);
  assert.equal(await connects({}), false);
  assert.equal(await connects({ origin: EXTENSION_ORIGIN }), true);
  assert.equal(await connects(AUTH), true);
});

test('the extension manifest key matches the allowed origin', () => {
  const file = new URL('../integrations/chrome-extension/manifest.json', import.meta.url);
  const { key } = JSON.parse(fs.readFileSync(file, 'utf8'));
  const hex = createHash('sha256').update(Buffer.from(key, 'base64')).digest('hex').slice(0, 32);
  const id = [...hex].map((c) => String.fromCharCode(97 + parseInt(c, 16))).join('');
  assert.equal(EXTENSION_ORIGIN, `chrome-extension://${id}`);
});

test('a process name is not replaced by a title match in another app', { skip: process.platform !== 'win32' }, async () => {
  assert.equal(await focusWindow({ processName: 'no-such-process', windowTitle: 'a' }), false);
});

test('window titles are never executed', { skip: process.platform !== 'win32' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'notch-'));
  const marker = path.join(dir, 'marker');
  try {
    for (const [open, close] of [["'", "'"], ['\u2019', '\u2018']]) {
      const windowTitle = `zzqq${open}+$(New-Item -ItemType File -Path "${marker}")+${close}`;
      assert.equal(await focusWindow({ windowTitle }), false);
    }
    assert.equal(fs.existsSync(marker), false);
  } finally {
    fs.rmSync(dir, { recursive: true });
  }
});

test('a finished session disappears by itself after 5 minutes', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'], now: 1_000_000 });
  const local = new EventHub(0, 'x');
  await local.start();
  t.after(() => local.stop());
  const finish = () => local.ingestEvent({ source: 'claude', sessionId: 's', state: 'completed' });
  let shown;
  local.on('state', (s) => (shown = s.sessions.length));

  for (const round of ['first', 'second']) {
    finish();
    t.mock.timers.tick(4 * 60 * 1000 + 50 * 1000);
    assert.equal(shown, 1, round);
    t.mock.timers.tick(30 * 1000); // no event arrives, only time passes
    assert.equal(shown, 0, round);
  }
});

test('a long silent task stays listed, a finished one expires', () => {
  const local = new EventHub(0, 'x');
  for (const state of ['working', 'completed']) {
    local.ingestEvent({ source: 'claude', sessionId: state, state });
    local.sessions.get(state).updatedAt -= 30 * 60 * 1000;
  }
  assert.deepEqual(local.getSnapshot().sessions.map((s) => s.id), ['working']);
});

test('a stopped notch hands every request back at once', async () => {
  const local = new EventHub(0, 'x');
  const ask = () => local.requestPermission({ source: 'claude', sessionId: 's', prompt: { command: 'git push' } });
  const waiting = ask();
  local.setPaused(true);
  assert.equal((await waiting).decision, 'ask');
  assert.equal((await ask()).decision, 'ask');
  assert.equal(local.getSnapshot().pending.length, 0);

  local.setPaused(false);
  const shown = ask();
  const [{ requestId }] = local.getSnapshot().pending;
  local.resolvePermission(requestId, 'allow');
  assert.equal((await shown).decision, 'allow');
});
