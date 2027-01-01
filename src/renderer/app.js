const notchEl = document.getElementById('notch');
const dotLed = document.getElementById('dot-led');
const compactLed = document.getElementById('compact-led');
const compactSource = document.getElementById('compact-source');
const compactText = document.getElementById('compact-text');
const compactBadge = document.getElementById('compact-badge');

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

let currentState = { pending: [], sessions: [] };
let shownItem = null;
let actionsKey = '';
let noticeTimer = null;
let userCollapsed = false;
let isHovered = false;

// Keep transparent region click-through; only capture mouse over the notch itself
notchEl.addEventListener('mouseenter', () => {
  isHovered = true;
  window.notchAPI.setInteractive(true);
  render();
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
    return currentState.pending[0];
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

  const ledClass = getLedClass(primary);
  dotLed.className = `status-led ${ledClass}`;
  compactLed.className = `status-led ${ledClass}`;
  notchEl.classList.toggle('has-attention', attentionCount > 0);

  // Determine layout mode
  let mode = 'state-dot';
  if (primary && !userCollapsed && (pendingCount > 0 || primary.state === 'needs_input')) {
    mode = 'state-expanded';
  } else if (primary && (isHovered || primary.state === 'working' || primary.state === 'completed' || userCollapsed)) {
    mode = 'state-compact';
  } else if (isHovered) {
    mode = 'state-compact';
  }

  notchEl.classList.remove('state-dot', 'state-compact', 'state-expanded');
  notchEl.classList.add(mode);

  if (!primary) {
    compactSource.textContent = 'AI Notch';
    compactText.textContent = 'Listening for AIs...';
    compactBadge.classList.add('hidden');
    actionsKey = '';
    return;
  }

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

window.notchAPI.getInitialState().then((state) => {
  currentState = state;
  render();
});

window.notchAPI.onStateUpdate((state) => {
  const prevPending = currentState.pending.length;
  currentState = state;
  if (state.pending.length > prevPending) {
    userCollapsed = false; // Auto-expand on new permission request
  }
  render();
});

