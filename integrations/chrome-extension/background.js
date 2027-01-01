const WS_URL = 'ws://127.0.0.1:47821';
let socket = null;
let reconnectTimer = null;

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
  connect();
  if (socket && socket.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify({ type: 'event', payload }));
  }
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

