(() => {
  let active;
  function dismiss(root) {
    if (!active || (root && active.root !== root)) return;
    clearTimeout(active.timer);
    active.card.remove();
    active.live.textContent = '';
    active = undefined;
  }
  function show(root, message, { tone = 'success', origin = document.activeElement } = {}) {
    if (active?.root === root && active.message === message && active.tone === tone) {
      if (origin && !active.card.contains(origin)) active.origin = origin;
      active.resume();
      return;
    }
    dismiss();
    let surface = root.querySelector(':scope > .ui-notifications');
    if (!surface) {
      surface = document.createElement('div');
      surface.className = 'ui-notifications';
      surface.innerHTML = '<span class="ui-notification-live" role="status" aria-atomic="true"></span>';
      root.append(surface);
    }
    const live = surface.firstElementChild;
    const card = document.createElement('div');
    card.className = 'ui-notification';
    card.dataset.tone = tone;
    card.innerHTML = `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${tone === 'success' ? '<path d="m5 12 4 4L19 6"/>' : '<circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-8h.01"/>'}</svg><span></span><button class="vane-button vane-button-icon" type="button" aria-label="关闭提示"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="m6 6 12 12M18 6 6 18"/></svg></button>`;
    card.querySelector('span').textContent = message;
    const close = card.querySelector('button');
    const record = active = { card, live, root, message, tone, origin, resume };
    function resume() {
      if (active !== record || card.matches(':hover, :focus-within')) return;
      clearTimeout(record.timer);
      record.timer = setTimeout(dismiss, 4000);
    }
    const pause = () => clearTimeout(record.timer);
    close.onclick = () => {
      dismiss();
      const target = record.origin;
      if (target?.isConnected && !target.closest('[hidden], [inert], :disabled, dialog:not([open])')) target.focus({ preventScroll: true });
    };
    card.addEventListener('pointerenter', pause);
    card.addEventListener('pointerleave', resume);
    card.addEventListener('focusin', pause);
    card.addEventListener('focusout', () => queueMicrotask(resume));
    surface.append(card);
    requestAnimationFrame(() => { if (active === record) live.textContent = message; });
    resume();
  }
  window.uiNotifications = { show, dismiss };
})();
