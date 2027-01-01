(() => {
  const host = location.hostname;
  let siteLabel = 'Chrome AI';
  if (host.includes('chatgpt.com')) siteLabel = 'ChatGPT';
  else if (host.includes('gemini.google.com')) siteLabel = 'Gemini';
  else if (host.includes('claude.ai')) siteLabel = 'Claude Web';

  let lastState = 'idle';
  let wasGenerating = false;

  function isGeneratingNow() {
    if (host.includes('chatgpt.com')) {
      return Boolean(
        document.querySelector('button[data-testid="stop-button"]') ||
          document.querySelector('button[aria-label*="Stop"]')
      );
    }
    if (host.includes('gemini.google.com')) {
      return Boolean(
        document.querySelector('button[aria-label*="Stop"]') ||
          document.querySelector('.stop-icon, mat-icon[data-mat-icon-name="stop"]')
      );
    }
    if (host.includes('claude.ai')) {
      return Boolean(document.querySelector('button[aria-label*="Stop"]'));
    }
    return false;
  }

  function hasInteractivePrompt() {
    // Detect confirmation / permission / tool-approval buttons in web AI UIs.
    // "Run" is left out on purpose: code blocks have that button too.
    const buttons = Array.from(document.querySelectorAll('button'));
    return buttons.some((btn) => {
      const txt = (btn.innerText || '').trim().toLowerCase();
      return (
        txt === 'allow' ||
        txt === 'confirm' ||
        txt === 'approve' ||
        txt.includes('allow once')
      );
    });
  }

  function emit(state, summary) {
    if (state === lastState) return;
    lastState = state;
    try {
      chrome.runtime.sendMessage({
        type: 'ai_state',
        siteLabel,
        state,
        summary
      });
    } catch {
      // Extension context invalidated
    }
  }

  function checkState() {
    const generating = isGeneratingNow();
    const needsAction = hasInteractivePrompt();

    if (needsAction) {
      emit('needs_input', `${siteLabel} is asking for confirmation`);
      wasGenerating = false;
      return;
    }

    if (generating) {
      wasGenerating = true;
      emit('working', `${siteLabel} is generating...`);
      return;
    }

    if (wasGenerating && !generating) {
      wasGenerating = false;
      if (document.hidden) {
        emit('needs_input', `${siteLabel} finished and is ready for your input`);
      } else {
        emit('completed', `${siteLabel} finished`);
        setTimeout(() => {
          if (!isGeneratingNow() && lastState === 'completed') {
            emit('idle', '');
          }
        }, 4000);
      }
    }
  }

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && (lastState === 'needs_input' || lastState === 'completed')) {
      emit('idle', '');
    }
  });

  const observer = new MutationObserver(() => checkState());
  observer.observe(document.body, { childList: true, subtree: true });
  setInterval(checkState, 1500);
})();

