(function () {
  const $ = (id) => document.getElementById(id);
  const el = (tag, cls, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  };

  function fmtTokens(n) {
    if (!n) return '0';
    if (n >= 1e9) return (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return (n / 1e6).toFixed(2) + 'M';
    if (n >= 1e3) return (n / 1e3).toFixed(1) + 'K';
    return String(Math.round(n));
  }

  function cacheHitRate(u) {
    if (!u) return '—';
    const prompt = u.input + u.cacheRead + u.cacheWrite - u.cacheUnknown;
    if (prompt <= 0) return '—';
    if (!u.cacheRead) return '0.00%';
    if (u.cacheRead === prompt) return '100.00%';
    const percent = 100 * u.cacheRead / prompt;
    return Math.min(99.99, Math.max(0.01, percent)).toFixed(2) + '%';
  }

  function fmtCost(v) {
    if (!v) return '$0';
    if (v >= 100) return '$' + v.toFixed(0);
    if (v >= 1) return '$' + v.toFixed(2);
    if (v >= 0.01) return '$' + v.toFixed(3);
    return '<$0.01';
  }

  function fmtRel(iso, now) {
    const t = Date.parse(iso);
    if (!t) return '';
    const diff = t - now;
    if (diff <= 0) return '待刷新';
    const mins = Math.ceil(diff / 60000);
    if (mins < 60) return mins + '分';
    const hours = Math.floor(mins / 60);
    if (hours < 48) return hours + '时' + (mins % 60) + '分';
    return Math.floor(hours / 24) + '天' + (hours % 24) + '时';
  }

  function fmtClock(ms) {
    if (!ms) return '';
    return new Date(ms).toLocaleTimeString('zh-CN', { hour12: false });
  }

  const api = window.floatball;
  let remaining = false,
    period = 'today',
    active = 'quota',
    last;
  const body = document.querySelector('.view');
  const savedScroll = {};
  const themeButtons = document.querySelectorAll('[data-theme]');
  const tabs = document.querySelectorAll('[data-page]');
  const emptyBox = (text) => el('div', 'empty', text);
  function meter(value, hot = false) {
    const bar = el('div', 'track' + (hot ? ' hot' : ''));
    const fill = el('i');
    fill.style.width = Math.min(100, Math.max(0, value)) + '%';
    bar.append(fill);
    return bar;
  }
  function allowance(w, now) {
    const name = { '5 hours': '5 小时', '7 days': '7 天', Month: '月度' }[w.name] || w.name || '窗口';
    if (w.unlimited || !Number.isFinite(w.used)) {
      const row = el('div', 'plain');
      row.append(
        el('span', '', name),
        el(
          'span',
          '',
          w.unlimited ? '不限量' : w.balanceText || w.display || String(w.balance ?? '暂无读数'),
        ),
      );
      return row;
    }
    const pct = Math.round(remaining ? (w.remaining ?? Math.max(0, 100 - w.used)) : w.used);
    const rel = fmtRel(w.resetsAt, now);
    const row = el('div', 'bar' + (w.used >= 85 ? ' hot' : ''));
    const date = Date.parse(w.resetsAt);
    row.title = [
      w.name,
      w.display,
      '已用 ' +
        Math.round(w.used) +
        '% · 剩余 ' +
        Math.round(w.remaining ?? Math.max(0, 100 - w.used)) +
        '%',
      date ? '重置于 ' + new Date(date).toLocaleString('zh-CN') : '',
    ]
      .filter(Boolean)
      .join('\n');
    const track = meter(pct);
    for (const pos of [w.marker, 100 * (1 - (date - now) / (1000 * w.period))]) {
      if (pos > 0 && pos < 100) {
        const tick = el('em');
        tick.style.left = pos + '%';
        track.append(tick);
      }
    }
    row.append(el('span', '', name), track, el('b', '', pct + '%'), el('time', '', rel || '—'));
    return row;
  }
  function tiltSurface(card) {
    const surface = el('div', 'tilt-surface');
    surface.append(card);
    return surface;
  }

  // Measure the stationary surface so the transformed edges cannot move the hit area.
  let tilted;
  let cursor = null;
  function resetTilt() {
    if (!tilted) return;
    tilted.classList.remove('tilting');
    tilted.style.removeProperty('transform');
    tilted = null;
  }
  function updateTilt(point) {
    cursor = point;
    if (!point) return resetTilt();
    const surface = compact ? document.documentElement :
      document.elementFromPoint(point.x, point.y)?.closest('.tilt-surface');
    if (!surface) return resetTilt();
    const card = compact ? document.body : surface.firstElementChild;
    if (card !== tilted) resetTilt();
    const rect = surface.getBoundingClientRect();
    if (!rect.width || !rect.height) return resetTilt();
    const x = 2 * (point.x - rect.left) / rect.width - 1;
    const y = 2 * (point.y - rect.top) / rect.height - 1;
    const limit = 12 / Math.max(1, Math.hypot(x, y));
    // Lift the edge nearest the cursor so the compact controls stay under it.
    const rx = y * limit;
    const ry = -x * limit;
    // Keep the near edge inside the scroll viewport as it approaches the viewer.
    const depth = (rect.width * Math.abs(Math.sin(ry * Math.PI / 180)) +
      rect.height * Math.abs(Math.sin(rx * Math.PI / 180))) / 2;
    tilted = card;
    card.classList.add('tilting');
    card.style.transform = `perspective(800px) translateZ(-${depth}px) rotateX(${rx}deg) rotateY(${ry}deg)`;
  }
  // Only one coordinate source may drive a visible panel, including its transparent corners.
  let trackingWindow = false;
  api.onPanelCursor((point, tracking) => {
    trackingWindow = tracking;
    updateTilt(point);
  });
  window.addEventListener('pointermove', event => {
    if (!trackingWindow && event.pointerType !== 'touch') updateTilt({x:event.clientX, y:event.clientY});
  });
  document.documentElement.addEventListener('pointerleave', () => { if (!trackingWindow) updateTilt(null); });
  window.addEventListener('pointercancel', () => { if (!trackingWindow) updateTilt(null); });
  body.addEventListener('scroll', () => updateTilt(cursor));
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) updateTilt(null);
  });

  function account(q, now) {
    const card = el('div', 'pq-card q');
    const line = el('div', 'row');
    const name = q.name || q.provider;
    const plan = { prolite: 'Pro Lite', plus: 'Plus', pro: 'Pro' }[q.plan] || q.plan;
    const info = [name, plan, q.user].filter(Boolean).join(' · ');
    line.title = info;
    line.append(brand(name), el('b', '', name));
    if (plan) line.append(el('span', 'tag', plan));
    if (q.user) line.append(el('small', '', q.user));
    card.append(line);
    for (const w of q.windows) card.append(allowance(w, now));
    if (q.balance) {
      const bal = el('div', 'balance');
      bal.append(el('strong', '', q.balance));
      for (const part of q.balanceSplit) bal.append(el('small', '', part.label + ' ' + part.text));
      card.append(bal);
    }
    if (q.error) card.append(el('div', 'err', q.error));
    if (q.resets?.count) card.append(el('div', 'extra', '储备重置 × ' + q.resets.count));
    if (!q.balance && !q.windows.length && !q.error) card.append(el('div', 'extra', '暂无读数'));
    return card;
  }
  function renderQuota(root, snap) {
    root.replaceChildren();
    if (snap.errors.quotas || !snap.quotas.length)
      return root.append(emptyBox(snap.errors.quotas || '暂无额度'));
    const head = el('div', 'head');
    const mode = el('button', '', remaining ? '剩余' : '已用');
    mode.insertAdjacentHTML('beforeend', icon('flip', 14));
    mode.onclick = () => api.setRemaining(!remaining);
    head.append(
      el('b', '', '套餐额度'),
      el('span', '', snap.quotas.length + ' 个账户'),
      el('span', 'grow'),
      mode,
    );
    head.append(el('span', 'reset', '距重置'));
    const list = el('div', 'stack');
    for (const q of snap.quotas) list.append(tiltSurface(account(q, snap.now)));
    list.append(el('div', 'pq-foot'));
    root.append(head, list);
  }

  function renderUsage(root, snap) {
    root.replaceChildren();
    const periods = el('div', 'periods');
    for (const [id, name] of [
      ['today', '今天'],
      ['d7', '近 7 天'],
      ['d30', '近 30 天'],
    ]) {
      const btn = el('button', period === id ? 'on' : '', name);
      btn.onclick = () => {
        period = id;
        renderUsage(root, snap);
        measurePanel();
      };
      periods.append(btn);
    }
    periods.append(el('span', 'grow'), el('small', 'pq-sub', '请求趋势'));
    root.append(periods);
    const u = snap.usage[period];
    if (!u) return root.append(emptyBox(snap.errors.usage || '正在读取用量…'));
    const stats = el('div', 'box stats'),
      total = el('div', 'total');
    for (const [key, value] of [
      ['请求次数', u.calls.toLocaleString()],
      ['Token', fmtTokens(u.input + u.output + u.cacheRead)],
      ['错误', u.errors],
      ['预估费用', fmtCost(u.cost)],
    ]) {
      const block = el('div');
      block.append(el('span', '', key), el('b', '', value));
      total.append(block);
    }
    stats.append(total);
    if (u.series.length) {
      stats.insertAdjacentHTML('beforeend', chart(u.series.map((x) => x.calls)));
      const labels = el('div', 'labels');
      const step = Math.ceil(u.series.length / 5);
      u.series.forEach((item, i) => {
        if (i % step === 0) labels.append(el('span', '', item.label));
      });
      stats.append(labels);
      stats.title = u.series.map((x) => x.label + ' · ' + x.calls + ' 次').join('\n');
    }
    const head = el('div', 'head');
    head.append(el('b', '', '模型分布'), el('span', 'grow'), el('span', '', '请求次数 / 费用'));
    root.append(tiltSurface(stats), head);
    if (!u.models.length) root.append(emptyBox('暂无请求'));
    for (const m of u.models) {
      const row = el('div', 'metric');
      row.title = [m.name, m.sub].filter(Boolean).join(' · ');
      row.append(
        brand(m.name + ' ' + m.sub),
        el('b', '', m.name),
        meter((100 * m.calls) / Math.max(u.calls, 1)),
        el('small', '', m.calls.toLocaleString()),
        el('strong', '', fmtCost(m.cost)),
      );
      root.append(row);
    }
  }

  function renderRoute(root, snap) {
    const opened = new Set(Array.from(root.querySelectorAll('details[open]'), (d) => d.dataset.group));
    root.replaceChildren();
    if (!snap.groups.length) return root.append(emptyBox(snap.errors.groups || '暂无路由组'));
    const picks = el('div', 'pr-picks');
    for (const g of snap.groups) {
      const box = el('details');
      box.dataset.group = g.id;
      box.open = opened.has(g.id);
      box.ontoggle = () => {
        if (active === 'route') measurePanel();
      };
      const head = el('summary', 'pr-pick');
      head.append(brand(g.name));
      head.title = g.id + ' · ' + g.routing;
      head.append(el('span', 'pr-gname', g.name), el('span', 'pq-sub', g.routing || g.id));
      box.append(head);
      for (const m of g.members) {
        const row = el('div', 'member' + (m.served ? '' : ' off'), m.model);
        if (m.note) row.append(el('span', 'pq-sub', m.note));
        box.append(row);
      }
      picks.append(box);
    }
    root.append(el('div', 'head', snap.groups.length + ' 个路由组'), picks);
  }

  let compact = localStorage.getItem('compact') === '1';
  function renderSummary(snap) {
    const list = $('priorities');
    list.replaceChildren();
    if (snap.errors.quotas || !snap.summary.length) {
      list.append(el('span', '', snap.errors.quotas ? '额度读取异常' :
        snap.quotas.length ? '所选套餐不可用' : '暂无额度'));
    } else for (const { index, label, window: w, value, cycle } of snap.summary) {
      const q = snap.quotas[index];
      const row = el('div', 'priority');
      const name = q.name || q.provider;
      row.title = [name, q.plan, q.user, cycle, q.error].filter(Boolean).join(' · ');
      row.append(brand(name), el('b', '', label), el('small', '', cycle));
      if (value != null) {
        row.append(meter(value, w.used >= 85), el('strong', '', snap.display.mode + ' ' + value + '%'),
          el('small', '', fmtRel(w.resetsAt, snap.now) || '—'));
        row.lastChild.title = '距重置';
      } else {
        const fallback = q.windows.find(item => !item.aside);
        row.append(el('span', 'balanceText', q.error ? '读取异常' : q.balance ||
          (fallback?.unlimited ? '不限量' : fallback?.balanceText || fallback?.display || '暂无读数')));
      }
      list.append(row);
    }
    const u = snap.errors.usage ? null : snap.usage.today;
    $('today').replaceChildren();
    for (const [label, value] of [
      ['今日请求', u?.calls.toLocaleString()],
      ['Token', u && fmtTokens(u.input + u.output + u.cacheRead)],
      ['预估费用', u && fmtCost(u.cost)],
      ['缓存命中率', cacheHitRate(u)],
    ]) {
      const cell = el('div');
      cell.append(el('small', '', label), el('b', '', value ?? '—'));
      $('today').append(cell);
    }
  }

  function applyMode() {
    updateTilt(null);
    document.body.classList.toggle('compact', compact);
    $('mode').textContent = compact ? '完整' : '简约';
    $('mode').title = compact ? '切换到完整模式' : '切换到简约模式';
    api.watchRoutes(compact || active === 'route');
    if (last) render(last);
  }
  $('mode').onclick = () => {
    compact = !compact;
    localStorage.setItem('compact', compact ? '1' : '0');
    applyMode();
  };
  applyMode();

  function measurePanel() {
    if (compact) return api.rendered(94 + $('priorities').offsetHeight, true);
    const height =
      document.querySelector('header').offsetHeight +
      document.querySelector('nav').offsetHeight +
      document.querySelector('footer').offsetHeight +
      $(active).offsetHeight +
      12;
    api.rendered(height);
  }
  function footer() {
    if (!last) return;
    const key = { quota: 'quotas', usage: 'usage', route: 'groups' }[active];
    $('foot').textContent = last.errors[key]
      ? '读取异常'
      : last.fetchedAt[key]
        ? '更新于 ' + fmtClock(last.fetchedAt[key])
        : '正在读取…';
    measurePanel();
  }
  function render(snap) {
    last = snap;
    remaining = snap.remaining;
    document.body.dataset.i = String(snap.theme);
    document.body.style.setProperty('--tint', String((100 - snap.panelTransparency) / 100));
    document.body.classList.toggle('native', snap.native);
    document.body.classList.toggle('fallback', !snap.native);
    for (const b of themeButtons) b.setAttribute('aria-pressed', String(+b.dataset.theme === snap.theme));
    if (compact) {
      renderSummary(snap);
      measurePanel();
      return;
    }
    renderQuota($('quota'), snap);
    renderUsage($('usage'), snap);
    renderRoute($('groups'), snap);
    updateTilt(cursor);
    footer();
  }
  for (const btn of tabs) {
    btn.insertAdjacentHTML('afterbegin', icon(btn.dataset.page, 15));
    btn.onclick = () => {
      savedScroll[active] = body.scrollTop;
      active = btn.dataset.page;
      for (const b of tabs) {
        b.classList.toggle('on', b === btn);
        b.setAttribute('aria-pressed', String(b === btn));
        $(b.dataset.page).hidden = b !== btn;
      }
      body.scrollTop = savedScroll[active] || 0;
      api.watchRoutes(active === 'route');
      footer();
    };
  }
  for (const btn of themeButtons)
    btn.onclick = async () => {
      if (!(await api.setTheme(+btn.dataset.theme))) $('foot').textContent = '外观保存失败';
    };
  for (const [id, key] of [
    ['refresh', 'sync'],
    ['open', 'open'],
    ['close', 'close'],
  ])
    $(id).innerHTML = icon(key);
  $('refresh').onclick = api.refresh;
  $('open').onclick = api.openMain;
  $('close').onclick = api.closePanel;
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') api.closePanel();
  });
  window.addEventListener('resize', () => {
    if (last && !compact) measurePanel();
  });
  api.onSnapshot(render);
  api.getSnapshot().then(render);
})();
