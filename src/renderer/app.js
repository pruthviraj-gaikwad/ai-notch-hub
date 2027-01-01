const notchEl = document.getElementById('notch');
const dotLed = document.getElementById('dot-led');
const compactLed = document.getElementById('compact-led');
const compactSource = document.getElementById('compact-source');
const compactText = document.getElementById('compact-text');
const compactBadge = document.getElementById('compact-badge');

const listView = document.getElementById('list-view');

const expSource = document.getElementById('exp-source');
const expTitle = document.getElementById('exp-title');
const expQueue = document.getElementById('exp-queue');
const expSummary = document.getElementById('exp-summary');
const expCommand = document.getElementById('exp-command');
const expMore = document.getElementById('exp-more');
const expActions = document.getElementById('exp-actions');
const btnCollapse = document.getElementById('btn-collapse');

// A finished session is announced this long before running ones take over the pill again.
const COMPLETED_NOTICE_MS = 8000;
// Longer than a double-click, so its second click cannot answer the next card.
const ANSWER_GUARD_MS = 700;

const STATES = {
  needs_permission: { order: 0, label: 'Needs you' },
  needs_input: { order: 0, label: 'Needs you' },
  working: { order: 1, label: 'Working' },
  completed: { order: 2, label: 'Finished' }
};

let currentState = { pending: [], sessions: [] };
let shownItem = null;
let actionsKey = '';
let noticeTimer = null;
let userCollapsed = false;
let chosenSessionId = null; // permission card picked from the list
const listRows = new Map(); // session id -> row element
let isHovered = false;

// Keep transparent region click-through; only capture mouse over the notch itself
notchEl.addEventListener('mouseenter', () => {
  isHovered = true;
  window.notchAPI.setInteractive(true);
  render();
  refreshState(); // drops sessions that expired since the last event
});

notchEl.addEventListener('mouseleave', () => {
  isHovered = false;
  window.notchAPI.setInteractive(false);
  render();
});

notchEl.addEventListener('click', (e) => {
  if (e.target.closest('button')) return;
  if (notchEl.classList.contains('state-compact') || notchEl.classList.contains('state-dot')) {
    const active = getPrimaryItem();
    if (active) {
      userCollapsed = false;
      render();
    }
  }
});

btnCollapse.addEventListener('click', (e) => {
  e.stopPropagation();
  userCollapsed = true;
  render();
});

function getPrimaryItem() {
  if (currentState.pending.length > 0) {
    return currentState.pending.find((p) => p.sessionId === chosenSessionId) || currentState.pending[0];
  }
  const { sessions } = currentState;
  return (
    sessions.find((s) => s.state === 'needs_input') ||
    sessions.find((s) => noticeTimeLeft(s) > 0) ||
    sessions.find((s) => s.state === 'working') ||
    sessions[0] ||
    null
  );
}

function noticeTimeLeft(session) {
  return session.state === 'completed' ? session.updatedAt + COMPLETED_NOTICE_MS - Date.now() : 0;
}

function scheduleNoticeEnd() {
  clearTimeout(noticeTimer);
  const left = currentState.sessions.map(noticeTimeLeft).filter((ms) => ms > 0);
  if (left.length) noticeTimer = setTimeout(render, Math.min(...left) + 20);
}

// Tells the user when part of a long command is out of view.
function updateMoreHint() {
  const hidden = expCommand.scrollHeight - expCommand.scrollTop - expCommand.clientHeight;
  expMore.classList.toggle('hidden', expCommand.classList.contains('hidden') || hidden <= 4);
}
expCommand.addEventListener('scroll', updateMoreHint);
new ResizeObserver(updateMoreHint).observe(expCommand);

function formatSourceName(item) {
  if (!item) return 'AI';
  if (item.source === 'chrome') {
    const t = (item.title || '').toLowerCase();
    if (t.includes('chatgpt')) return 'ChatGPT';
    if (t.includes('gemini')) return 'Gemini';
    if (t.includes('claude')) return 'Claude Web';
    return 'Chrome AI';
  }
  if (item.source === 'claude') return 'Claude Code';
  return item.source.charAt(0).toUpperCase() + item.source.slice(1);
}

function getLedClass(item) {
  if (!item) return '';
  if (item.state === 'needs_permission' || item.state === 'needs_input') return 'attention';
  if (item.state === 'completed') return 'completed';
  return 'working';
}

function render() {
  scheduleNoticeEnd();
  const primary = getPrimaryItem();
  shownItem = primary;
  const pendingCount = currentState.pending.length;
  const attentionCount =
    pendingCount +
    currentState.sessions.filter((s) => s.state === 'needs_input').length;

  if (attentionCount === 0) userCollapsed = false; // collapsing only applies to the cards it hid

  const ledClass = getLedClass(primary);
  dotLed.className = `status-led ${ledClass}`;
  compactLed.className = `status-led ${ledClass}`;
  notchEl.classList.toggle('has-attention', attentionCount > 0);

  // Determine layout mode
  let mode = 'state-dot';
  if (primary && !userCollapsed && (pendingCount > 0 || primary.state === 'needs_input')) {
    mode = 'state-expanded';
  } else if (primary && isHovered) {
    mode = 'state-list';
  } else if (primary && (primary.state === 'working' || primary.state === 'completed' || userCollapsed)) {
    mode = 'state-compact';
  } else if (isHovered) {
    mode = 'state-compact';
  }

  notchEl.classList.remove('state-dot', 'state-compact', 'state-list', 'state-expanded');
  notchEl.classList.add(mode);

  if (!primary) {
    compactSource.textContent = 'AI Notch';
    compactText.textContent = 'Listening for AIs...';
    compactBadge.classList.add('hidden');
    actionsKey = '';
    return;
  }

  renderList();

  // Compact view
  compactSource.textContent = formatSourceName(primary);
  compactText.textContent =
    primary.state === 'needs_permission'
      ? primary.command || primary.summary || 'Permission needed'
      : primary.summary || (primary.state === 'working' ? 'Running...' : 'Ready');

  if (attentionCount > 0) {
    compactBadge.textContent = String(attentionCount);
    compactBadge.classList.remove('hidden');
  } else {
    compactBadge.classList.add('hidden');
  }

  // Expanded view
  expSource.textContent = formatSourceName(primary);
  expSource.dataset.source = primary.source || 'claude';
  expTitle.textContent = primary.title || '';

  if (pendingCount > 1) {
    expQueue.textContent = `1/${pendingCount}`;
    expQueue.classList.remove('hidden');
  } else {
    expQueue.classList.add('hidden');
  }

  expSummary.textContent = primary.summary || 'AI is waiting for your input';

  if (primary.command) {
    if (expCommand.textContent !== primary.command) {
      expCommand.textContent = primary.command;
      expCommand.scrollTop = 0;
    }
    expCommand.classList.remove('hidden');
  } else {
    expCommand.classList.add('hidden');
  }
  updateMoreHint();

  renderActions(primary);
}

function renderList() {
  const sessions = [...currentState.sessions].sort(
    // By name, not by latest update, so rows do not swap places under the cursor.
    (a, b) =>
      (STATES[a.state]?.order ?? 1) - (STATES[b.state]?.order ?? 1) ||
      `${formatSourceName(a)} ${a.title} ${a.id}`.localeCompare(`${formatSourceName(b)} ${b.title} ${b.id}`)
  );
  for (const [id, row] of listRows) {
    if (sessions.some((s) => s.id === id)) continue;
    row.remove();
    listRows.delete(id);
  }
  sessions.forEach((session, index) => {
    // Rows are reused: replacing one under the cursor would swallow the click.
    if (!listRows.has(session.id)) listRows.set(session.id, createRow(session.id));
    const row = listRows.get(session.id);
    updateRow(row, session);
    if (listView.children[index] !== row) listView.insertBefore(row, listView.children[index] || null);
  });
}

function createRow(id) {
  const row = document.createElement('div');
  row.className = 'ai-row';
  row.setAttribute('role', 'listitem');

  const open = document.createElement('button');
  open.className = 'ai-open';
  for (const name of ['status-led', 'ai-name', 'ai-title', 'ai-state']) {
    const part = document.createElement('span');
    part.className = name;
    open.append(part);
  }
  open.onclick = () => openSession(id);

  const remove = document.createElement('button');
  remove.className = 'ai-remove';
  remove.textContent = '×';
  remove.title = 'Remove from list';
  remove.onclick = () => window.notchAPI.dismissSession(id);

  row.append(open, remove);
  return row;
}

function updateRow(row, session) {
  const name = formatSourceName(session);
  const [led, nameEl, titleEl, stateEl] = row.firstChild.children;
  led.className = `status-led ${getLedClass(session)}`;
  nameEl.textContent = name;
  titleEl.textContent = session.source === 'chrome' && session.title === name ? 'Chrome' : session.title;
  stateEl.textContent = STATES[session.state]?.label || 'Working';
  row.dataset.state = session.state;
  // Removing a waiting request would leave its caller without a visible card.
  row.lastChild.classList.toggle('hidden', session.state === 'needs_permission');
}

function openSession(id) {
  const session = currentState.sessions.find((s) => s.id === id);
  if (!session) return;
  if (session.state === 'needs_permission') {
    chosenSessionId = id;
    userCollapsed = false;
    render();
    return;
  }
  window.notchAPI.focusItem(session);
  if (session.state === 'needs_input') window.notchAPI.dismissSession(id);
}

function renderActions(item) {
  // Replacing a button under the cursor re-triggers hover and swallows the click,
  // so only rebuild when a different card is shown.
  const key = JSON.stringify([item.id, item.state, item.source]);
  if (key === actionsKey) return;
  actionsKey = key;
  expActions.innerHTML = '';

  if (item.state === 'needs_permission' && item.requestId) {
    const approveBtn = document.createElement('button');
    approveBtn.className = 'btn btn-approve';
    approveBtn.textContent = 'Approve';
    approveBtn.onclick = () => {
      window.notchAPI.respondPermission(item.requestId, 'allow');
    };

    const denyBtn = document.createElement('button');
    denyBtn.className = 'btn btn-deny';
    denyBtn.textContent = 'Deny';
    denyBtn.onclick = () => {
      window.notchAPI.respondPermission(item.requestId, 'deny');
    };

    const focusBtn = document.createElement('button');
    focusBtn.className = 'btn btn-focus';
    focusBtn.textContent = 'Focus';
    focusBtn.onclick = () => window.notchAPI.focusItem(shownItem);

    for (const btn of [approveBtn, denyBtn]) {
      btn.disabled = true;
      setTimeout(() => (btn.disabled = false), ANSWER_GUARD_MS);
    }

    expActions.append(approveBtn, denyBtn, focusBtn);
  } else {
    const focusBtn = document.createElement('button');
    focusBtn.className = 'btn btn-focus-primary';
    focusBtn.textContent = item.source === 'chrome' ? 'Open Tab' : 'Focus Window';
    focusBtn.onclick = () => {
      window.notchAPI.focusItem(shownItem);
      window.notchAPI.dismissSession(item.id);
    };

    const dismissBtn = document.createElement('button');
    dismissBtn.className = 'btn btn-focus';
    dismissBtn.textContent = 'Dismiss';
    dismissBtn.onclick = () => window.notchAPI.dismissSession(item.id);

    expActions.append(focusBtn, dismissBtn);
  }
}

function refreshState() {
  window.notchAPI.getInitialState().then((state) => {
    if (state.updatedAt < (currentState.updatedAt || 0)) return; // an event arrived meanwhile
    currentState = state;
    render();
  });
}
refreshState();

window.notchAPI.onStateUpdate((state) => {
  const prevPending = currentState.pending.length;
  currentState = state;
  if (state.pending.length > prevPending) {
    userCollapsed = false; // Auto-expand on new permission request
  }
  render();
});

