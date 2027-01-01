import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';
import { WebSocket } from 'ws';
import { EventHub, EXTENSION_ORIGIN } from '../src/hub.js';

const script = fs.readFileSync(
  new URL('../integrations/chrome-extension/background.js', import.meta.url),
  'utf8'
);

class ExtensionSocket extends WebSocket {
  constructor(url) {
    super(url, { origin: EXTENSION_ORIGIN });
  }
}

/** Runs the extension's background script against `port` with a minimal chrome API. */
function startExtension(port) {
  const ext = { focused: [], intervals: [], apiCalls: 0 };
  const addListener = (name) => ({ addListener: (fn) => (ext[name] = fn) });
  vm.runInNewContext(script.replace('47821', String(port)), {
    WebSocket: ExtensionSocket,
    setTimeout: (fn) => setTimeout(fn, 50).unref(),
    clearTimeout,
    setInterval: (fn) => ext.intervals.push(fn),
    clearInterval: () => {},
    chrome: {
      runtime: {
        onMessage: addListener('onMessage'),
        getPlatformInfo: async () => ext.apiCalls++
      },
      tabs: {
        onRemoved: addListener('onRemoved'),
        update: async (id) => ext.focused.push(id)
      },
      windows: { update: async () => {} }
    }
  });
  ext.report = (state) =>
    ext.onMessage({ type: 'ai_state', siteLabel: 'ChatGPT', state }, { tab: { id: 7, windowId: 1 } });
  return ext;
}

async function until(check) {
  for (let i = 0; i < 100; i++) {
    if (check()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  assert.fail('condition not met in time');
}

function stop(hub) {
  for (const ws of hub.wsClients) ws.terminate();
  hub.stop();
}

const tabState = (hub) => hub.sessions.get('chrome:7')?.state;

test('an event reported before the socket is open still arrives', async () => {
  const hub = new EventHub(0, 't');
  await hub.start();
  const ext = startExtension(hub.server.address().port);
  ext.report('needs_input');
  await until(() => tabState(hub) === 'needs_input');

  hub.sendToChromeExtension({ type: 'focus_tab', tabId: 7, windowId: 1 });
  await until(() => ext.focused.includes(7));

  let pings = 0;
  for (const ws of hub.wsClients) ws.on('message', (raw) => (pings += raw.toString().includes('ping')));
  ext.intervals.at(-1)();
  await until(() => pings === 1);
  assert.equal(ext.apiCalls, 1);
  stop(hub);
});

test('after the notch restarts, only the latest state of a tab is sent', async () => {
  const first = new EventHub(0, 't');
  await first.start();
  const { port } = first.server.address();
  const ext = startExtension(port);
  await until(() => first.wsClients.size === 1);
  stop(first);
  await until(() => !first.server.listening && first.wsClients.size === 0);

  ext.report('working');
  ext.report('completed');
  const second = new EventHub(port, 't');
  const seen = [];
  second.on('state', (s) => seen.push(...s.sessions.map((x) => x.state)));
  await second.start();
  await until(() => tabState(second) === 'completed');
  assert.deepEqual(seen, ['completed']);
  stop(second);
});
