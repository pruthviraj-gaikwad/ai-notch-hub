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
  let interactive = null;
  ipcMain.on('notch:set-interactive', (_e, value) => (interactive = value));
  const focused = [];
  ipcMain.on('notch:focus-item', (_e, item) => focused.push(item.id));
  ipcMain.on('notch:dismiss-session', (_e, id) => hub.dismissSession(id));
  ipcMain.on('notch:respond-permission', (_e, { requestId, decision }) =>
    hub.resolvePermission(requestId, decision)
  );

  const open = async (view) => {
    const win = new BrowserWindow({
      show: false,
      width: 440,
      height: 420,
      // A hidden window may draw only once a second; off-screen rendering keeps animations real-time.
      webPreferences: { preload: path.join(src, 'preload.js'), sandbox: false, offscreen: true }
    });
    win.webContents.setFrameRate(60);
    await win.loadFile(path.join(src, 'renderer', 'index.html'), { hash: view });
    hub.on('state', (s) => win.webContents.send('notch:state', s));
    win.webContents.debugger.attach();
    return win;
  };
  const cards = await open('cards');
  const list = await open('list');
  ipcMain.on('notch:open-card', (_e, id) => cards.webContents.send('notch:open-card', id));

  let target = cards; // the window that gets the mouse and the questions below
  const js = (code) => target.webContents.executeJavaScript(code);
  const mouse = (type, point, pressed = 0) =>
    target.webContents.debugger.sendCommand('Input.dispatchMouseEvent', {
      type,
      ...point,
      button: type === 'mouseMoved' ? 'none' : 'left',
      buttons: pressed,
      clickCount: type === 'mouseMoved' ? 0 : 1
    });
  const hoverApprove = async () => {
    await settled();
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
  /** Waits until the notch has finished changing size, so positions are final. */
  const settled = () =>
    js(`(async () => {
      const frame = () => new Promise(requestAnimationFrame);
      await frame();
      const resizing = document.getAnimations().filter((a) => a instanceof CSSTransition);
      await Promise.all(resizing.map((a) => a.finished.catch(() => {})));
      await frame();
      await frame();
    })()`);
  /** Waits up to 2 s; a slow PC must not look like a broken notch. */
  const until = async (done) => {
    for (let i = 0; i < 40 && !(await done()); i++) await sleep(50);
  };
  const mode = () => js("document.getElementById('notch').className.match(/state-\\w+/g).join(' ')");
  const dotColor = () => js("document.getElementById('dot-led').className.replace('status-led ', '')");
  const result = {};

  const hovered = ask('hovered');
  await sleep(900);
  await click(await hoverApprove(), () =>
    hub.ingestEvent({ source: 'chrome', sessionId: 'other', state: 'working' })
  );
  await sleep(150);
  result.clickDuringUpdate = hovered.decision;
  // The mouse is still where the card was: clicks there must reach the window below.
  result.afterAnswer = [await mode(), interactive];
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
  await settled();
  await js("{ const c = document.getElementById('exp-command'); c.scrollTop = c.scrollHeight; }");
  await until(async () => !(await hintShown()));
  result.hintAtEnd = await hintShown();
  hub.clearAll();

  // The list: opens on hover, most urgent first, each row opens its own AI.
  hub.clearAll();
  await sleep(100);
  target = list;
  result.emptyList = await mode();
  const add = (source, id, state, title) => hub.ingestEvent({ source, sessionId: id, state, title });
  add('antigravity', 'agy', 'completed', 'reactNode');
  add('claude', 'cc', 'working', 'notch for ai');
  add('chrome', 'gpt', 'working', 'ChatGPT');
  await until(async () => (await mode()) === 'state-list');
  result.modeOfList = await mode();
  const rows = () =>
    js("[...document.querySelectorAll('.ai-open')].map((r) => [...r.children].slice(1).map((c) => c.textContent).join('|'))");
  const center = async (selector) => {
    await settled();
    return js(`(() => {
      const r = document.querySelector('${selector}').getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    })()`);
  };
  target = cards;
  result.nothingAtTop = await mode();
  target = list;
  result.rows = await rows();
  if (process.env.NOTCH_SHOT) {
    fs.writeFileSync(process.env.NOTCH_SHOT, (await settled(), await list.webContents.capturePage()).toPNG());
  }
  const gptOrCc = await center('.ai-row:nth-child(2) .ai-open');
  await mouse('mouseMoved', gptOrCc);
  await click(gptOrCc, () => add('claude', 'cc', 'working', 'notch for ai')); // update mid-click
  await until(() => focused.length);
  result.focused = [...focused];
  await click(await center('.ai-row:nth-child(3) .ai-remove'));
  await until(async () => (await rows()).length === 2);
  result.rowsAfterRemove = await rows();

  // A collapsed card leaves an orange dot; the dot or the card's row in the list reopens it.
  const away = { x: 5, y: 400 };
  const onDot = { x: 220, y: 18 };
  const p1 = ask('p1');
  const p2 = ask('p2');
  target = cards;
  await sleep(900);
  result.modeWithCard = await mode();
  await click(await center('#btn-collapse'));
  await sleep(500);
  result.collapsed = [await mode(), await dotColor()];
  await mouse('mouseMoved', away);
  await mouse('mouseMoved', onDot);
  await sleep(100);
  result.collapsed.push(await mode());
  await mouse('mouseMoved', away);
  await sleep(500);
  result.collapsed.push(await mode());

  target = list;
  result.urgentFirst = (await rows()).slice(0, 2).every((r) => r.endsWith('Needs you'));
  const p2Row = (await rows()).findIndex((r) => r.includes('|p2|')) + 1;
  await click(await center(`.ai-row:nth-child(${p2Row}) .ai-open`));
  target = cards;
  await sleep(900);
  result.cardFromRow = [await mode(), await js("document.getElementById('exp-command').textContent")];
  await click(await hoverApprove());
  await sleep(150);
  result.answeredFromRow = [p1.decision, p2.decision];

  // While the user looks at the asking session, only the dot changes.
  hub.clearAll();
  await mouse('mouseMoved', away);
  await sleep(400);
  hub.setViewing('local_1');
  const question = (id, hostSession) =>
    hub.ingestEvent({ source: 'claude', sessionId: id, state: 'needs_input', command: id, meta: { hostSession } });
  const looks = async () => {
    await sleep(100);
    return [await mode(), await dotColor()].join(' ');
  };
  const command = () => js("document.getElementById('exp-command').textContent");
  question('seen', 'local_1');
  result.inSight = [await looks()];
  await mouse('mouseMoved', onDot);
  result.inSight.push(await looks());
  await mouse('mouseMoved', away);
  result.inSight.push(await looks());
  hub.setViewing(null);
  result.inSight.push(await looks());
  hub.setViewing('local_1');
  question('other', 'local_2');
  result.inSight.push(await looks(), await command());

  hub.clearAll();
  hub.requestPermission({ source: 'claude', sessionId: 'perm', prompt: { command: 'perm' }, meta: { hostSession: 'local_1' } });
  result.permissionInSight = [await looks()];
  await sleep(900);
  hub.setViewing(null);
  await sleep(100);
  result.permissionInSight.push(await mode(), await js("document.querySelector('.btn-approve').disabled"));

  console.log(`RESULT ${JSON.stringify(result)}`);
  app.exit(0);
}

run().catch((err) => {
  console.error(err);
  app.exit(1);
});
