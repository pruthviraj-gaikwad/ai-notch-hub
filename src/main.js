import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { EventHub, DEFAULT_PORT } from './hub.js';
import { watchDesktopChat } from './desktop-chat.js';
import { focusWindow } from './focus.js';
import { setStartWithWindows, startsWithWindows } from './startup.js';
import { loadOrCreateToken } from './token.js';
import { PANEL_HEIGHT, PANEL_WIDTH, TrayPanel } from './tray-panel.js';

const require = createRequire(import.meta.url);
const { app, BrowserWindow, dialog, ipcMain, screen, Tray, Menu, nativeImage } = require('electron');

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const OVERLAY_WIDTH = 440;
const OVERLAY_HEIGHT = 420;
const WM_ACTIVATEAPP = 0x001c;

let mainWindow = null; // cards, top middle
let listWindow = null; // list of AIs, next to the tray icon
let trayPanel = null;
let tray = null;
let stopWatchingChat = () => {};
const hub = new EventHub(DEFAULT_PORT, loadOrCreateToken());

/** A transparent, click-through window above all others that never takes the focus. */
function createOverlay(bounds, view, show) {
  const window = new BrowserWindow({
    ...bounds,
    show,
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    hasShadow: false,
    focusable: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  window.setAlwaysOnTop(true, 'screen-saver');
  window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  window.setIgnoreMouseEvents(true, { forward: true });

  // Windows paints a title bar over a transparent window when the app gains or loses focus.
  // Setting the background again clears it; 'blur' does not fire for an unfocusable window.
  if (process.platform === 'win32') {
    window.hookWindowMessage(WM_ACTIVATEAPP, () =>
      setImmediate(() => {
        if (!window.isDestroyed()) window.setBackgroundColor('#00000000');
      })
    );
  }

  window.loadFile(path.join(__dirname, 'renderer', 'index.html'), { hash: view });
  return window;
}

function createWindows() {
  const { width } = screen.getPrimaryDisplay().bounds;
  const x = Math.round(width / 2 - OVERLAY_WIDTH / 2);
  mainWindow = createOverlay({ x, y: 0, width: OVERLAY_WIDTH, height: OVERLAY_HEIGHT }, 'cards', true);
  listWindow = createOverlay({ width: PANEL_WIDTH, height: PANEL_HEIGHT }, 'list', false);
}

function createTray() {
  // Electron cannot load SVG here, so these are rendered from icon.svg. The @ versions are
  // picked up automatically on high-DPI screens.
  const icon = nativeImage.createFromPath(path.join(__dirname, 'assets', 'tray.png'));

  tray = new Tray(icon);
  trayPanel = new TrayPanel({
    window: listWindow,
    tray,
    screen,
    mayOpen: () => !hub.paused,
    // Drops sessions that expired since the last event.
    beforeOpen: () => listWindow.webContents.send('notch:state', hub.getSnapshot())
  });
  updateTray();
}

const startWatchingChat = () =>
  watchDesktopChat(
    (event) => hub.ingestEvent(event),
    (hostSession) => hub.setViewing(hostSession)
  );

/** Stopped: no list, no cards, no chat checks. Only the tray icon stays, to start it again. */
function setStopped(stopped) {
  hub.setPaused(stopped);
  stopWatchingChat();
  stopWatchingChat = () => {};
  if (stopped) {
    mainWindow.hide();
    trayPanel.close();
  } else {
    stopWatchingChat = startWatchingChat();
    mainWindow.showInactive();
  }
  updateTray();
}

function updateTray() {
  // While running, hovering shows the list; a tooltip would cover it.
  tray.setToolTip(hub.paused ? 'AI Notch (stopped)' : '');

  const contextMenu = Menu.buildFromTemplate([
    {
      label: 'Simulate Git Permission Prompt',
      enabled: !hub.paused,
      click: () => {
        hub.requestPermission({
          source: 'claude',
          title: 'notch-for-ai',
          prompt: {
            command: 'git checkout -b feat/notch && git push -u origin feat/notch',
            summary: 'Claude Code wants to run a git command'
          }
        });
      }
    },
    {
      label: 'Clear All Notifications',
      click: () => hub.clearAll()
    },
    { type: 'separator' },
    {
      id: 'startup',
      label: 'Start with Windows',
      type: 'checkbox',
      checked: startsWithWindows(app),
      visible: process.platform === 'win32',
      click: (item) => {
        setStartWithWindows(app, item.checked);
        item.checked = startsWithWindows(app); // show what Windows really saved
      }
    },
    {
      label: `Hub Port: ${DEFAULT_PORT}`,
      enabled: false
    },
    {
      label: hub.paused ? 'Start AI Notch' : 'Stop AI Notch',
      click: () => setStopped(!hub.paused)
    },
    {
      label: 'Quit AI Notch',
      click: () => app.quit()
    }
  ]);

  // It can also be switched off in Task Manager while the Notch is running.
  contextMenu.on('menu-will-show', () => {
    contextMenu.getMenuItemById('startup').checked = startsWithWindows(app);
    trayPanel.setMenuOpen(true);
  });
  contextMenu.on('menu-will-close', () => trayPanel.setMenuOpen(false));
  tray.setContextMenu(contextMenu);
}

function registerIpc() {
  ipcMain.handle('notch:get-state', () => hub.getSnapshot());

  ipcMain.on('notch:set-interactive', (event, interactive) => {
    const window = BrowserWindow.fromWebContents(event.sender);
    if (!window) return;
    if (interactive) {
      window.setIgnoreMouseEvents(false);
    } else {
      window.setIgnoreMouseEvents(true, { forward: true });
    }
    if (window === listWindow) trayPanel.listHovered = interactive;
  });

  ipcMain.on('notch:open-card', (_event, sessionId) => {
    mainWindow.webContents.send('notch:open-card', sessionId);
    trayPanel.close();
  });

  ipcMain.on('notch:respond-permission', (_event, { requestId, decision }) => {
    hub.resolvePermission(requestId, decision, `User clicked ${decision} in AI Notch`);
  });

  ipcMain.on('notch:dismiss-session', (_event, sessionId) => {
    hub.dismissSession(sessionId);
  });

  ipcMain.on('notch:focus-item', (_event, item) => {
    if (item?.source === 'chrome' && item?.meta?.tabId) {
      hub.sendToChromeExtension({
        type: 'focus_tab',
        tabId: item.meta.tabId,
        windowId: item.meta.windowId
      });
    } else {
      focusWindow({
        pid: item?.meta?.pid,
        processName: item?.meta?.processName,
        windowTitle: item?.meta?.windowTitle || item?.title,
        source: item?.source
      });
    }
  });
}

// A second launch exits; the copy already running keeps the port and the cards.
const isFirstInstance = app.requestSingleInstanceLock();
if (!isFirstInstance) app.quit();

app.whenReady().then(async () => {
  if (!isFirstInstance) return;
  try {
    await hub.start();
  } catch (err) {
    dialog.showErrorBox(
      'AI Notch could not start',
      err.code === 'EADDRINUSE'
        ? `Port ${DEFAULT_PORT} is already in use, possibly by an older copy of AI Notch. Close it and try again.`
        : err.message
    );
    app.exit(1);
    return;
  }
  createWindows();
  createTray();
  registerIpc();
  stopWatchingChat = startWatchingChat();

  hub.on('state', (snapshot) => {
    for (const window of [mainWindow, listWindow]) {
      if (!window.isDestroyed()) window.webContents.send('notch:state', snapshot);
    }
  });

  screen.on('display-metrics-changed', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    const { width } = screen.getPrimaryDisplay().bounds;
    mainWindow.setPosition(Math.round(width / 2 - OVERLAY_WIDTH / 2), 0);
  });
});

app.on('before-quit', () => {
  stopWatchingChat();
  hub.stop();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

