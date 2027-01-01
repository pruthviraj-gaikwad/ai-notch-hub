import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('notchAPI', {
  onStateUpdate: (callback) => {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('notch:state', listener);
    return () => ipcRenderer.removeListener('notch:state', listener);
  },
  getInitialState: () => ipcRenderer.invoke('notch:get-state'),
  /** A row of the list asks the Notch to show its card. */
  openCard: (sessionId) => ipcRenderer.send('notch:open-card', sessionId),
  onOpenCard: (callback) => ipcRenderer.on('notch:open-card', (_event, sessionId) => callback(sessionId)),
  setInteractive: (interactive) => ipcRenderer.send('notch:set-interactive', interactive),
  respondPermission: (requestId, decision) =>
    ipcRenderer.send('notch:respond-permission', { requestId, decision }),
  dismissSession: (sessionId) => ipcRenderer.send('notch:dismiss-session', sessionId),
  focusItem: (item) => ipcRenderer.send('notch:focus-item', item)
});

