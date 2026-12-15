(function () {
  const CIRC = 2 * Math.PI * 27;
  const ballEl = document.getElementById('ball');
  const ring = document.getElementById('ring');
  const pct = document.getElementById('pct');
  ring.style.strokeDasharray = String(CIRC);

  let dragging = false;
  let raf = 0;

  function level(v) {
    if (v >= 85) return 'high';
    if (v >= 60) return 'mid';
    return 'low';
  }

  function render(snap) {
    document.body.style.setProperty('--ball-size', (snap.ballSize ?? 64) + 'px');
    document.body.dataset.i = String(snap.theme ?? 0);
    const d = snap.display;
    const v = d.value;
    ring.style.strokeDashoffset = String(CIRC * (1 - (v ?? 0) / 100));
    pct.textContent = v == null ? '–' : String(v);
    ballEl.className = 'ball ' + (v == null ? 'none' : level(d.used));
    ballEl.setAttribute('aria-label', d.title);
    ballEl.title = d.title;
    document.getElementById('mode').textContent = d.mode;
    const identity = document.getElementById('identity');
    identity.hidden = !d.name;
    if (d.name && identity.dataset.plan !== d.key) {
      const badge = document.createElement('b');
      badge.textContent = d.number;
      identity.replaceChildren(brand(d.name), badge);
      identity.dataset.plan = d.key;
    }
  }

  let lastStep = -Infinity;
  ballEl.addEventListener('wheel', e => {
    if (dragging || !e.deltaY || performance.now() - lastStep < 180) return;
    cancelHover();
    lastStep = performance.now();
    window.floatball.step(Math.sign(e.deltaY));
  });
  let hoverTimer;
  function cancelHover() {
    clearTimeout(hoverTimer);
    hoverTimer = null;
  }
  ballEl.addEventListener('mouseenter', (e) => {
    cancelHover();
    if (dragging || e.buttons) return;
    hoverTimer = setTimeout(() => {
      hoverTimer = null;
      if (!dragging) window.floatball.showPanel();
    }, 1000);
  });
  ballEl.addEventListener('mouseleave', cancelHover);
  ballEl.addEventListener('mousedown', (e) => {
    cancelHover();
    if (e.button !== 0) return;
    dragging = true;
    window.floatball.dragStart();
    e.preventDefault();
  });

  window.addEventListener('mousemove', () => {
    if (!dragging || raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      window.floatball.dragMove();
    });
  });

  window.addEventListener('mouseup', (e) => {
    if (!dragging || e.button !== 0) return;
    dragging = false;
    window.floatball.dragEnd();
  });

  document.addEventListener('mouseleave', () => {
    if (!dragging) return;
    dragging = false;
    window.floatball.dragCancel();
  });

  ballEl.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    window.floatball.menu();
  });

  window.floatball.onSnapshot(render);
  window.floatball.getSnapshot().then(render);
})();

