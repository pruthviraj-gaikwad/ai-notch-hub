// Runs the real renderer in a hidden Electron window, drives it with mouse input
// and prints one JSON line. Started by test/renderer.test.js.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { EventHub } from '../src/hub.js';

const { app, BrowserWindow, ipcMain } = createRequire(import.meta.url)('electron');
const src = fileURLToPath(new URL('../src/', import.meta.url));
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'notch-ui-')));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function run() {
  await app.whenReady();
  const hub = new EventHub(0, 'test');
  ipcMain.handle('notch:get-state', () => hub.getSnapshot());
  ipcMain.on('notch:set-interactive', () => {});
  ipcMain.on('notch:respond-permission', (_e, { requestId, decision }) =>
    hub.resolvePermission(requestId, decision)
  );

  const win = new BrowserWindow({
    show: false,
    width: 440,
    height: 420,
    webPreferences: { preload: path.join(src, 'preload.js'), sandbox: false, backgroundThrottling: false }
  });
  await win.loadFile(path.join(src, 'renderer', 'index.html'));
  hub.on('state', (s) => win.webContents.send('notch:state', s));
  win.webContents.debugger.attach();

  const js = (code) => win.webContents.executeJavaScript(code);
  const mouse = (type, point, pressed = 0) =>
    win.webContents.debugger.sendCommand('Input.dispatchMouseEvent', {
      type,
      ...point,
      button: type === 'mouseMoved' ? 'none' : 'left',
      buttons: pressed,
      clickCount: type === 'mouseMoved' ? 0 : 1
    });
  const hoverApprove = async () => {
    const point = await js(`(() => {
      const r = document.querySelector('.btn-approve').getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    })()`);
    await mouse('mouseMoved', point);
    await sleep(100);
    return point;
  };
  const click = async (point, during = () => {}) => {
    await mouse('mousePressed', point, 1);
    during();
    await sleep(50);
    await mouse('mouseReleased', point);
  };
  const ask = (id, command = id) => {
    const answer = { decision: 'pending' };
    hub
      .requestPermission({ source: 'claude', sessionId: id, title: id, prompt: { requestId: id, command } })
      .then((r) => (answer.decision = r.decision));
    return answer;
  };
  const pillText = () => js("document.getElementById('compact-text').textContent");
  const result = {};

  const hovered = ask('hovered');
  await sleep(900);
  await click(await hoverApprove(), () =>
    hub.ingestEvent({ source: 'chrome', sessionId: 'other', state: 'working' })
  );
  await sleep(150);
  result.clickDuringUpdate = hovered.decision;
  hub.clearAll();

  const first = ask('first');
  const second = ask('second');
  await sleep(900);
  const point = await hoverApprove();
  await click(point);
  await sleep(100);
  await click(point);
  await sleep(150);
  result.doubleClick = [first.decision, second.decision];
  await sleep(700);
  await click(point);
  await sleep(150);
  result.laterClick = second.decision;
  hub.clearAll();

  ask('long', `echo ${'words '.repeat(400)} && rm -rf important`);
  await sleep(500);
  const hintShown = () => js("!document.getElementById('exp-more').classList.contains('hidden')");
  result.hintOnLong = await hintShown();
  // Let the card finish opening first: a late resize also refreshes the hint and would
  // hide a broken scroll listener.
  await js(`(async () => {
    const frame = () => new Promise(requestAnimationFrame);
    await frame();
    await Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {})));
    await frame();
    await frame();
  })()`);
  await js("{ const c = document.getElementById('exp-command'); c.scrollTop = c.scrollHeight; }");
  // A hidden window can take over 200 ms to draw a frame and report the scroll.
  for (let i = 0; i < 40 && (await hintShown()); i++) await sleep(50);
  result.hintAtEnd = await hintShown();
  hub.clearAll();

  hub.ingestEvent({ source: 'cursor', sessionId: 'busy', state: 'working', summary: 'busy' });
  hub.ingestEvent({ source: 'claude', sessionId: 'done', state: 'completed', summary: 'done' });
  await sleep(100);
  result.pillWhenJustDone = await pillText();
  hub.sessions.get('done').updatedAt -= 7500;
  hub.emitSnapshot();
  await sleep(800);
  result.pillAfterNotice = await pillText();

  console.log(`RESULT ${JSON.stringify(result)}`);
  app.exit(0);
}

run().catch((err) => {
  console.error(err);
  app.exit(1);
});
