import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PANEL_HEIGHT, PANEL_WIDTH, TrayPanel, panelPosition } from '../src/tray-panel.js';

const workArea = { x: 0, y: 0, width: 1536, height: 824 };
const icon = { x: 1400, y: 830, width: 24, height: 30 };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function setup() {
  const cursor = { x: 1410, y: 840 };
  const tray = Object.assign(new EventEmitter(), { getBounds: () => icon });
  const window = {
    visible: false,
    isDestroyed: () => false,
    setBounds() {},
    moveTop() {},
    setIgnoreMouseEvents() {},
    showInactive() { this.visible = true; },
    hide() { this.visible = false; }
  };
  const screen = { getCursorScreenPoint: () => cursor, getDisplayNearestPoint: () => ({ workArea }) };
  const state = { mayOpen: true };
  const panel = new TrayPanel({ window, tray, screen, mayOpen: () => state.mayOpen, beforeOpen() {} });
  return { cursor, tray, window, panel, state };
}

test('the panel stays on the screen, above the icon', () => {
  assert.deepEqual(panelPosition(icon, workArea), { x: 1536 - PANEL_WIDTH, y: 824 - PANEL_HEIGHT });
  assert.deepEqual(panelPosition({ x: 800, y: 600, width: 20, height: 20 }, workArea), {
    x: 810 - PANEL_WIDTH / 2,
    y: 596 - PANEL_HEIGHT
  });
});

test('the list stays while the mouse is over the icon or the list, then closes', async () => {
  const { cursor, tray, window, panel } = setup();
  tray.emit('mouse-enter');
  await sleep(700);
  assert.equal(window.visible, true, 'mouse resting on the icon');
  cursor.y = 700;
  panel.listHovered = true;
  await sleep(700);
  assert.equal(window.visible, true, 'mouse on the list');
  panel.listHovered = false;
  await sleep(700);
  assert.equal(window.visible, false);
  tray.emit('mouse-move');
  assert.equal(window.visible, true, 'opens again');
  panel.close();
});

test('the list makes way for the tray menu and stays away while stopped', () => {
  const { tray, window, panel, state } = setup();
  tray.emit('mouse-enter');
  panel.setMenuOpen(true);
  tray.emit('mouse-move');
  assert.equal(window.visible, false);
  panel.setMenuOpen(false);
  state.mayOpen = false;
  tray.emit('mouse-enter');
  assert.equal(window.visible, false);
});
