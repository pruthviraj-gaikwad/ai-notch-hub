const WS_URL = 'ws://127.0.0.1:47821';
// Chrome stops an idle extension after 30s, closing the socket. Calling an extension API
// resets that timer; socket traffic alone does not in every Chromium version.
const KEEPALIVE_MS = 20000;
let socket = null;
let reconnectTimer = null;
let keepaliveTimer = null;
// Latest unsent event per tab, held until the socket is open.
const unsent = new Map();

function connect() {
  if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) {
    return;
  }

  try {
    socket = new WebSocket(WS_URL);
  } catch {
    scheduleReconnect();
    return;
  }

  socket.onopen = () => {
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    clearInterval(keepaliveTimer);
    keepaliveTimer = setInterval(() => {
      if (socket?.readyState !== WebSocket.OPEN) return;
      socket.send(JSON.stringify({ type: 'ping' }));
      chrome.runtime.getPlatformInfo();
    }, KEEPALIVE_MS);
    flush();
  };

  socket.onmessage = async (event) => {
    try {
      const msg = JSON.parse(event.data);
      if (msg.type === 'focus_tab' && msg.tabId) {
        if (msg.windowId) {
          await chrome.windows.update(msg.windowId, { focused: true }).catch(() => {});
        }
        await chrome.tabs.update(msg.tabId, { active: true }).catch(() => {});
      }
    } catch {
      // Ignore malformed messages
    }
  };

  socket.onclose = () => {
    socket = null;
    clearInterval(keepaliveTimer);
    scheduleReconnect();
  };

  socket.onerror = () => {
    try {
      socket.close();
    } catch {}
  };
}

function scheduleReconnect() {
  if (reconnectTimer) return;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    connect();
  }, 4000);
}

function sendEvent(payload) {
  unsent.set(payload.sessionId, payload);
  connect();
  flush();
}

function flush() {
  if (socket?.readyState !== WebSocket.OPEN) return;
  for (const payload of unsent.values()) {
    socket.send(JSON.stringify({ type: 'event', payload }));
  }
  unsent.clear();
}

chrome.runtime.onMessage.addListener((message, sender) => {
  if (message?.type === 'ai_state' && sender.tab) {
    const tab = sender.tab;
    sendEvent({
      source: 'chrome',
      sessionId: `chrome:${tab.id}`,
      title: message.siteLabel || tab.title || 'Chrome AI',
      state: message.state,
      summary: message.summary || '',
      meta: {
        tabId: tab.id,
        windowId: tab.windowId,
        url: tab.url
      }
    });
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  sendEvent({
    source: 'chrome',
    sessionId: `chrome:${tabId}`,
    state: 'idle'
  });
});

connect();

