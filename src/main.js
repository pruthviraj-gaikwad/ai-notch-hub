import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { EventHub, DEFAULT_PORT } from './hub.js';
import { watchDesktopChat } from './desktop-chat.js';
import { focusWindow } from './focus.js';
import { setStartWithWindows, startsWithWindows } from './startup.js';
import { loadOrCreateToken } from './token.js';

const require = createRequire(import.meta.url);
const { app, BrowserWindow, dialog, ipcMain, screen, Tray, Menu, nativeImage } = require('electron');

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const OVERLAY_WIDTH = 440;
const OVERLAY_HEIGHT = 420;
const WM_ACTIVATEAPP = 0x001c;

let mainWindow = null;
let tray = null;
let stopWatchingChat = () => {};
const hub = new EventHub(DEFAULT_PORT, loadOrCreateToken());

function createNotchWindow() {
  const primaryDisplay = screen.getPrimaryDisplay();
  const { width: screenWidth } = primaryDisplay.bounds;
  const x = Math.round(screenWidth / 2 - OVERLAY_WIDTH / 2);

  mainWindow = new BrowserWindow({
    width: OVERLAY_WIDTH,
    height: OVERLAY_HEIGHT,
    x,
    y: 0,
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

  mainWindow.setAlwaysOnTop(true, 'screen-saver');
  mainWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  mainWindow.setIgnoreMouseEvents(true, { forward: true });

  // Windows paints a title bar over a transparent window when the app gains or loses focus.
  // Setting the background again clears it; 'blur' does not fire for an unfocusable window.
  if (process.platform === 'win32') {
    mainWindow.hookWindowMessage(WM_ACTIVATEAPP, () =>
      setImmediate(() => {
        if (!mainWindow.isDestroyed()) mainWindow.setBackgroundColor('#00000000');
      })
    );
  }

  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));
}

function createTray() {
  // Electron cannot load SVG here, so these are rendered from icon.svg. The @ versions are
  // picked up automatically on high-DPI screens.
  const icon = nativeImage.createFromPath(path.join(__dirname, 'assets', 'tray.png'));

  tray = new Tray(icon);
  updateTray();
}

const startWatchingChat = () =>
  watchDesktopChat(
    (event) => hub.ingestEvent(event),
    (hostSession) => hub.setViewing(hostSession)
  );

/** Stopped: no dot, no cards, no chat checks. Only the tray icon stays, to start it again. */
function setStopped(stopped) {
  hub.setPaused(stopped);
  stopWatchingChat();
  stopWatchingChat = () => {};
  if (stopped) {
    mainWindow.hide();
  } else {
    stopWatchingChat = startWatchingChat();
    mainWindow.showInactive();
  }
  updateTray();
}

function updateTray() {
  tray.setToolTip(hub.paused ? 'AI Notch (stopped)' : `AI Notch (127.0.0.1:${DEFAULT_PORT})`);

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
  });
  tray.setContextMenu(contextMenu);
}

function registerIpc() {
  ipcMain.handle('notch:get-state', () => hub.getSnapshot());

  ipcMain.on('notch:set-interactive', (_event, interactive) => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (interactive) {
      mainWindow.setIgnoreMouseEvents(false);
    } else {
      mainWindow.setIgnoreMouseEvents(true, { forward: true });
    }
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
  createNotchWindow();
  createTray();
  registerIpc();
  stopWatchingChat = startWatchingChat();

  hub.on('state', (snapshot) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('notch:state', snapshot);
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

