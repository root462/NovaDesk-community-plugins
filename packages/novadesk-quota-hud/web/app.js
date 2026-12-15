const $ = id => document.getElementById(id);
const settingsPage = location.pathname.endsWith('/settings');
const controlToken = document.querySelector('meta[name="quota-control"]')?.content;
const bridge = !settingsPage && window.webkit?.messageHandlers?.frame;
const post = message => bridge?.postMessage(message);
const panel = $('panel');
if (bridge) { document.body.classList.add('native'); document.documentElement.style.overflow = 'hidden'; }
panel.classList.toggle('configuring', settingsPage);
$('settings-view').hidden = !settingsPage;
$('overview').hidden = settingsPage;
if (settingsPage) document.title = '额度悬浮窗设置 · NovaDesk';

let data, busy = false, refreshing = false;
let floating = null, floatingOrder = [], picked = [];
let readVersion = 0, timer, readError = '', lastFit = 0;
let running = null, statusVersion = 0, statusTimer;
let fittedStyle = '', numbersIdeal = 280, lastWidth = 0;
const styleNames = new Set(['card', 'glass', 'compact', 'list', 'numbers']);
const logoProviders = new Set(['codex', 'zcode', 'ollama-cloud', 'clinepass']);
const measure = document.createElement('canvas').getContext('2d');
const pickStructures = new Map();
const uiLocale = window.QHUD_LANG === 'en' ? 'en-US' : 'zh-CN';
const numbers = new Intl.NumberFormat(uiLocale, { maximumFractionDigits: 2 });
const time = new Intl.DateTimeFormat(uiLocale, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
const same = (a, b) => a === b || (Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((s, i) => s === b[i]));

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}
function result(id, text = '', error = false) {
  const node = $(id);
  node.classList.toggle('bad', error);
  node.textContent = text;
}
function age(iso) {
  const at = Date.parse(iso);
  if (!Number.isFinite(at) || at > Date.now()) return '读取时间未知';
  const minutes = Math.floor((Date.now() - at) / 60000);
  if (minutes < 1) return '刚刚读取';
  if (minutes < 60) return `${minutes} 分钟前读取`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)} 小时前读取`;
  return `${Math.floor(minutes / 1440)} 天前读取`;
}
function resetText(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return '';
  const date = new Date(seconds * 1000);
  if (!Number.isFinite(date.getTime())) return '';
  const mins = Math.ceil((date.getTime() - Date.now()) / 60000);
  const remaining = mins <= 0 ? '已到重置时间' : mins >= 1440 ? `${Math.floor(mins / 1440)} 天 ${Math.floor(mins % 1440 / 60)} 小时后重置` : mins >= 60 ? `${Math.floor(mins / 60)} 小时 ${mins % 60} 分钟后重置` : `${mins} 分钟后重置`;
  return `${remaining} · ${time.format(date)}`;
}
function compactLabel(label) {
  return label.replace(/^(5小时|5 hours?)$/i, '5h').replace(/^(本周|this week|week|weekly)$/i, '周')
    .replace(/^(本月|this month|month|monthly)$/i, '月').replace(/^daily$/i, '日').replace(/^MCP\s*·\s*Month$/i, 'MCP月');
}
function readings(account) {
  return (account.windows || []).filter(w => Number.isFinite(w.used_percentage)).map(w => ({
    label: w.label, short: compactLabel(w.label), ratio: w.used_percentage,
    value: `${numbers.format(w.used_percentage)}%`, reset: resetText(w.resets_at),
  }));
}
function readingStatus(account) {
  if (account.error || account.freshness === 'error') return '异常';
  if (account.freshness === 'unknown') return '时间未知';
  if (account.stale || account.freshness === 'stale' || readError || data.novadesk.error) return '旧值';
  return '';
}
function accountName(account, showStatus = true) {
  const name = el('div', 'account-name');
  const status = readingStatus(account);
  name.title = [account.label, account.user, status, account.error, age(account.readAt)].filter(Boolean).join(' · ');
  const logo = el('span', 'provider-logo fallback-logo');
  logo.setAttribute('aria-hidden', 'true');
  if (logoProviders.has(account.provider)) {
    const img = el('img');
    img.alt = '';
    img.className = account.provider === 'zcode' ? 'color-logo' : 'mono-logo';
    img.src = `static/logos/${account.provider}.png`;
    img.onerror = () => { img.remove(); logo.classList.add('fallback-logo'); };
    logo.classList.remove('fallback-logo');
    logo.append(img);
  }
  name.append(logo, el('span', 'name-text', account.label));
  if (showStatus && status) name.append(el('span', account.error ? 'flag error' : 'flag', status));
  return name;
}
function meter(account, m) {
  const bar = el('span', m.ratio >= 90 ? 'meter warn' : 'meter');
  bar.style.setProperty('--fill', `${Math.max(0, Math.min(100, m.ratio))}%`);
  bar.setAttribute('role', 'meter');
  bar.setAttribute('aria-label', `${account.label} ${m.label} 已用`);
  bar.setAttribute('aria-valuemin', '0');
  bar.setAttribute('aria-valuemax', '100');
  bar.setAttribute('aria-valuenow', String(m.ratio));
  bar.setAttribute('aria-valuetext', m.value);
  return bar;
}
function formatTokens(n) {
  n = Math.max(0, Number(n) || 0);
  if (!n) return '0M';
  const billion = n >= 1e9;
  const v = n / (billion ? 1e9 : 1e6);
  const digits = v >= 100 ? 0 : v >= 10 ? 1 : 2;
  const text = v.toFixed(digits).replace(/\.0+$|(\.\d*?)0+$/, '$1');
  return text + (billion ? 'B' : 'M');
}
function tokenValue(account) {
  return data?.settings?.showTokens === false ? '' : formatTokens(account.todayTokens || 0);
}
function tokenNode(account, cls = 'tokens', label = '') {
  if (data?.settings?.showTokens === false) return null;
  const node = el('span', cls, `${label ? label + ' ' : ''}${formatTokens(account.todayTokens || 0)}`);
  node.title = '今日 Token';
  return node;
}
function metric(m) {
  const cell = el('div', 'metric');
  cell.title = [m.label, `已用 ${m.value}`, m.reset].filter(Boolean).join(' · ');
  cell.append(el('span', 'period', m.short), el('span', 'value', m.value));
  return cell;
}
function cardMetrics(section, account, metrics) {
  const grid = el('div', 'card-grid');
  grid.style.setProperty('--columns', Math.min(metrics.length, 3));
  for (const m of metrics) {
    const cell = metric(m);
    cell.append(meter(account, m));
    grid.append(cell);
  }
  const name = accountName(account);
  const tokens = tokenNode(account, 'tokens', '今日用量');
  if (tokens) name.append(tokens);
  section.append(name, grid);
  if (readingStatus(account)) section.append(el('p', 'timestamp', account.error || age(account.readAt)));
}
function glassMetrics(section, account, metrics) {
  const primary = metrics.reduce((top, m) => m.ratio > top.ratio ? m : top);
  const hero = el('div', 'glass-primary');
  const caption = el('div', 'glass-caption');
  caption.append(meter(account, primary), el('span', 'timestamp', account.error || age(account.readAt)));
  hero.append(metric(primary), caption);
  const name = accountName(account);
  const tokens = tokenNode(account, 'tokens', '今日用量');
  if (tokens) name.append(tokens);
  section.append(name, hero);
  if (metrics.length > 1) {
    const rest = el('div', 'glass-secondary');
    rest.append(...metrics.filter(m => m !== primary).map(metric));
    section.append(rest);
  }
}
function compactMetrics(section, account, metrics) {
  const grid = el('div', 'compact-grid');
  for (const m of metrics) {
    const cell = metric(m);
    cell.append(meter(account, m));
    grid.append(cell);
  }
  const name = accountName(account);
  const tokens = tokenNode(account);
  if (tokens) name.append(tokens);
  section.append(name, grid);
}
// A window keeps its colour across accounts: the monthly quota is orange on
// every account, the weekly one purple, and so on, never "third column".
function toneFor(label) {
  const short = String(label || '').toLowerCase();
  if (short.includes('5h') || short.includes('5小时')) return 0;
  if (short.includes('周') || short.includes('week')) return 1;
  if (short.includes('月') || short.includes('month')) return 2;
  if (short.includes('日') || short.includes('day')) return 3;
  return 4;
}
function numbersMetrics(section, account, metrics) {
  // Numbers only: the provider's mark, then each window's percentage. Two
  // windows or more also say which window each number belongs to (5h|week|month),
  // each window in its own colour so they read apart at a glance.
  section.title = [account.label, metrics.map(m => `${m.label} ${m.value}`).join(' · '), age(account.readAt)].filter(Boolean).join(' · ');
  const box = el('div', 'numbers-metrics');
  box.style.setProperty('--windows', metrics.length);
  const tokens = tokenNode(account, 'numbers-tokens');
  if (tokens) { box.style.setProperty('--windows', metrics.length + 1); box.append(tokens); }
  metrics.forEach((m, i) => {
    box.append(el('span', `numbers-value tone-${toneFor(m.short)}${i ? ' sep' : ''}`, m.value));
  });
  section.append(accountName(account, false), box);
}
function listMetrics(section, account, metrics) {
  let last, month;
  for (const m of metrics) {
    const row = metric(m);
    row.prepend(accountName(account, false));
    row.insertBefore(meter(account, m), row.lastElementChild);
    section.append(row);
    last = row;
    if (/月|month/i.test(m.short)) month = row;
  }
  const tokens = tokenNode(account);
  const target = month || last;
  if (tokens && target) target.querySelector('.value')?.append(' ', tokens);
}
// The numbers window is only as wide as its widest row: logo, the window
// labels or values, separators, and the panel's own padding.
function textWidth(text, font) {
  measure.font = font;
  return measure.measureText(text).width;
}
function measureNumbersWidth(rows) {
  const valueFont = '600 13px -apple-system, BlinkMacSystemFont, sans-serif';
  let widest = 0;
  for (const { account, metrics } of rows) {
    const rowsToken = data?.settings?.showTokens === false ? '' : formatTokens(account.todayTokens || 0);
    // Only the values are drawn: the window's colour says which window each
    // number belongs to, and the tooltip spells it out.
    let text = metrics.reduce((sum, m) => sum + textWidth(m.value, valueFont), 0)
      + Math.max(0, metrics.length - 1) * 11;
    if (rowsToken) text += 11 + textWidth(rowsToken, '10px -apple-system, BlinkMacSystemFont, sans-serif');
    widest = Math.max(widest, 16 + 6 + text);
  }
  return Math.min(340, Math.max(130, Math.ceil(widest + 15)));
}
function columnWidth(texts, font, extra, min, max) {
  measure.font = `${font}px -apple-system, BlinkMacSystemFont, sans-serif`;
  return Math.ceil(Math.min(max, texts.reduce((width, t) => Math.max(width, measure.measureText(t).width + extra), min)));
}
function currentStyle() {
  return styleNames.has(data?.settings?.style) ? data.settings.style : 'card';
}
function applyOpacity(value) {
  const alpha = Math.min(1, Math.max(0.3, Number(value) || 1));
  panel.style.setProperty('--panel-alpha', String(alpha));
  if ($('opacity')) $('opacity').value = String(Math.round(alpha * 100));
  if ($('opacity-value')) $('opacity-value').textContent = `${Math.round(alpha * 100)}%`;
}
let appearanceAbort;
function applyAppearance(look) {
  if (!look) return;
  applyOpacity(look.opacity);
  applyContentOpacity(look.contentOpacity);
  if (data && look.style && look.style !== data.settings.style) { data.settings.style = look.style; renderOverview(); }
  if (data && look.showTokens !== undefined && look.showTokens !== data.settings.showTokens) { data.settings.showTokens = look.showTokens; renderOverview(); }
}
// The settings page and the floating window are separate WebViews. The
// service holds this request open and answers the moment an appearance is
// saved, so a dragged slider updates the window without polling.
function watchAppearance() {
  if (!bridge || settingsPage || appearanceAbort) return;
  const controller = new AbortController();
  appearanceAbort = controller;
  const loop = async () => {
    while (!controller.signal.aborted) {
      try {
        const res = await fetch(new URL('api/events', location.href), {
          headers: controlToken ? { 'X-Quota-Control': controlToken } : {}, signal: controller.signal,
        });
        if (res.status === 403) { reloadForToken(); return; }
        if (!res.ok) throw new Error('appearance');
        applyAppearance(await res.json());
      } catch {
        if (controller.signal.aborted) return;
        await new Promise(r => setTimeout(r, 800));
      }
    }
  };
  loop();
}
function applyContentOpacity(value) {
  const alpha = Math.min(1, Math.max(0.1, Number(value) || 1));
  panel.style.setProperty('--content-alpha', String(alpha));
  if ($('content-opacity')) $('content-opacity').value = String(Math.round(alpha * 100));
  if ($('content-opacity-value')) $('content-opacity-value').textContent = `${Math.round(alpha * 100)}%`;
}
function styleButtons() {
  return [...document.querySelectorAll('#style [data-style]')];
}
function syncStylePicker() {
  const current = currentStyle();
  for (const button of styleButtons()) {
    button.setAttribute('aria-checked', String(button.dataset.style === current));
    button.disabled = !data || busy;
  }
}
function renderOverview() {
  if (!data || settingsPage) return;
  const layout = currentStyle();
  panel.dataset.style = layout;
  const order = data.floatingOrder || [];
  const ranked = [...data.accounts].sort((a,b) => (order.indexOf(a.slug) < 0 ? order.length : order.indexOf(a.slug)) - (order.indexOf(b.slug) < 0 ? order.length : order.indexOf(b.slug)));
  const accounts = ranked.filter(a => data.floatingSelection == null || data.floatingSelection.includes(a.slug));
  const rows = accounts.map(account => ({ account, metrics: readings(account) })).filter(row => row.metrics.length);
  const cards = $('cards');
  cards.dataset.layout = layout;
  if (layout === 'compact' || layout === 'list') {
    const nameTexts = layout === 'compact' && data?.settings?.showTokens !== false
      ? rows.map(row => `今日用量 ${formatTokens(row.account.todayTokens || 0)}`)
      : rows.map(row => row.account.label);
    cards.style.setProperty('--name-width', `${columnWidth(nameTexts, 10.5, 19, 50, 90)}px`);
    if (layout === 'list') cards.style.setProperty('--period-width', `${columnWidth(rows.flatMap(row => row.metrics.map(m => m.short)), 10, 0, 18, 44)}px`);
  }
  if (layout === 'numbers') numbersIdeal = measureNumbersWidth(rows);
  const render = { card: cardMetrics, glass: glassMetrics, compact: compactMetrics, list: listMetrics, numbers: numbersMetrics }[layout];
  const nodes = rows.map(({ account, metrics }) => {
    const section = el('article', readingStatus(account) ? 'account old' : 'account');
    section.setAttribute('aria-label', account.label);
    render(section, account, metrics);
    return section;
  });
  $('open-quota').hidden = !nodes.length;
  if (!nodes.length) {
    const empty = el('div', 'empty', accounts.length || !data.accounts.length ? '暂无账号额度' : '没有选中可显示的账号');
    const button = el('button', 'secondary', '选择显示账号');
    button.onclick = openPluginSettings;
    empty.append(button);
    nodes.push(empty);
  }
  cards.replaceChildren(...nodes);
  fit();
}
function showConnection() {
  const message = readError || data?.novadesk.error || '';
  const node = $('connection');
  node.hidden = !message;
  if (message) {
    const source = readError ? '插件服务连接失败' : 'NovaDesk 读取失败';
    node.textContent = `${source}${data?.accounts.length ? '，显示上次读数' : ''} · ${message}`;
  }
  if (!data && message) $('cards').replaceChildren(el('p', 'empty', '可点刷新重试'));
}
function feedbackForEdit(target) {
  result(target === 'hud' ? 'hud-result' : 'floating-result');
  renderSettings();
}
function pickList(target, draft) {
  const accounts = data.accounts.map(a => ({ slug: a.slug, label: a.label, info: a.user || a.provider }));
  const order = target === 'floating' ? floatingOrder : picked;
  accounts.sort((a,b) => (order.indexOf(a.slug) < 0 ? order.length : order.indexOf(a.slug)) - (order.indexOf(b.slug) < 0 ? order.length : order.indexOf(b.slug)));
  const list = $(`${target}-pick`);
  const signature = JSON.stringify([accounts, busy, draft]);
  if (pickStructures.get(target) !== signature) {
    const focus = list.contains(document.activeElement) ? document.activeElement.value : null;
    list.replaceChildren(...accounts.map(a => {
      const li = el('li'), label = el('label'), input = el('input'), name = el('span', 'identity');
      input.type = 'checkbox';
      input.value = a.slug;
      name.append(el('span', '', a.label), el('span', 'who', a.info));
      label.append(input, name);
      li.append(label);
      const controls = el('span', 'order-controls');
      for (const [direction, text, delta] of [['上移', '↑', -1], ['下移', '↓', 1]]) {
        const button = el('button', 'reorder', text);
        button.type = 'button';
        button.setAttribute('aria-label', `${direction} ${a.label}`);
        button.title = `${direction} ${a.label}`;
        const movable = target === 'hud' ? accounts.filter(row => picked.includes(row.slug)) : accounts;
        const position = movable.findIndex(row => row.slug === a.slug);
        button.disabled = busy || position < 0 || (delta < 0 ? position === 0 : position === movable.length - 1);
        button.onclick = () => {
          const sequence = movable.map(row => row.slug);
          [sequence[position], sequence[position + delta]] = [sequence[position + delta], sequence[position]];
          if (target === 'floating') floatingOrder = sequence;
          else picked = sequence.filter(slug => picked.includes(slug));
          pickStructures.delete(target);
          feedbackForEdit(target);
          $(`${target}-pick`).querySelector(`button[aria-label="${CSS.escape(direction + ' ' + a.label)}"]`)?.focus();
        };
        controls.append(button);
      }
      li.append(controls);
      return li;
    }));
    if (!accounts.length) list.append(el('li', 'hint', '暂无可选账号'));
    pickStructures.set(target, signature);
    if (focus) list.querySelector(`input[value="${CSS.escape(focus)}"]`)?.focus({ preventScroll: true });
  }
  for (const input of list.querySelectorAll('input')) {
    input.checked = draft == null || draft.includes(input.value);
    input.disabled = busy;
  }
}
function changePick(kind, input) {
  if (!(input instanceof HTMLInputElement)) return;
  const draft = kind === 'hud' ? picked : floating ?? data.accounts.map(a => a.slug);
  const next = input.checked ? [...new Set([...draft, input.value])] : draft.filter(s => s !== input.value);
  if (kind === 'hud') picked = next; else floating = next;
  feedbackForEdit(kind);
}
function renderSettings() {
  if (!data || !settingsPage) return;
  $('settings-controls').disabled = busy;
  syncStylePicker();
  $('all').checked = floating == null;
  $('all').disabled = busy;
  pickList('floating', floating);
  pickList('hud', picked);
  const floatDirty = !same(floating, data.floatingSelection ?? null) || !same(floatingOrder, data.floatingOrder || []);
  const draftDirty = !same(picked, data.selection);
  const exported = data.hud.selected || [];
  const active = data.hud.mode !== 'off';
  const existing = data.hud.hasExistingStatusline;
  $('save-floating').disabled = busy || !floatDirty;
  $('save-draft').disabled = busy || !draftDirty;
  $('floating-count').textContent = `${floating == null ? '含新增账号' : `${floating.length} 个账号`}${floatDirty ? ' · 未保存' : ''}`;
  $('draft-count').textContent = `${picked.length} 个账号 · ${draftDirty ? '草稿未保存' : '草稿已保存'}`;
  const current = data.hud.mode === 'replace' ? '已替换额度' : existing ? '已追加' : '已创建';
  $('hud-state').textContent = active ? `${current} · ${exported.length} 个启用账号` : '尚未应用';
  $('hud-note').classList.toggle('bad', !!data.hud.error);
  $('hud-note').textContent = data.hud.error ? 'Claude Code 配置无法读取，请修复后重试。'
    : existing ? '追加：保留原状态栏，在末尾显示所选额度。替换额度：保留原 HUD 的模型、上下文等内容，只替换能识别的额度片段；无法识别的内容保留。'
    : '当前没有其他状态栏命令。创建后只显示所选的 NovaDesk 额度。';
  $('export').textContent = existing ? '追加到现有状态栏' : '创建额度状态栏';
  $('export-replace').hidden = !existing;
  $('export').disabled = $('export-replace').disabled = busy || !picked.length || !!data.hud.error;
  $('export-off').disabled = busy || !active || !!data.hud.error;
  applyOpacity(data.settings.opacity ?? 1);
  applyContentOpacity(data.settings.contentOpacity ?? 1);
  $('opacity').disabled = busy;
  $('content-opacity').disabled = busy;
  const seconds = String(data.settings.refreshSeconds);
  if (![...$('every').options].some(o => o.value === seconds)) $('every').add(new Option(`${seconds} 秒`, seconds));
  $('every').value = seconds;
  $('every').disabled = busy;
  const auto = String(data.settings.autoRefreshSeconds ?? 300);
  if (![...$('auto').options].some(o => o.value === auto)) $('auto').add(new Option(`${auto} 秒`, auto));
  $('auto').value = auto;
  $('auto').disabled = busy;
  $('show-tokens').checked = data.settings.showTokens !== false;
  $('show-tokens').disabled = busy;
  renderWindowStatus();
  renderAbout();
}
function renderAbout() {
  const a = data?.about;
  if (!a) return;
  const set = (id, text) => { const node = $(id); if (node) node.textContent = text; };
  set('about-version', `v${a.version}`);
  set('about-plugin', a.version);
  set('about-service', `${a.servicePort} · pid ${a.servicePid}`);
  set('about-gateway', a.novadeskPort ? `127.0.0.1:${a.novadeskPort}` : '—');
  set('about-root', a.pluginRoot);
  set('about-state', a.stateDir);
  set('about-runtime', a.runtime);
  set('about-system', `${a.platform} ${a.arch} · ${a.os}`);
  set('about-language', a.lang);
  const mode = data?.hud?.mode || 'off';
  const labels = { off: '未应用', hud: '账号 HUD', replace: '替换额度', statusline: '独立状态栏', append: '追加额度' };
  set('about-hud', labels[mode] || mode);
}
function diagnostics() {
  const a = data?.about || {};
  return [
    `Quota HUD ${a.version || ''}`,
    `service: ${a.servicePort || ''} pid ${a.servicePid || ''}`,
    `novadesk: 127.0.0.1:${a.novadeskPort || ''}`,
    `plugin: ${a.pluginRoot || ''}`,
    `state: ${a.stateDir || ''}`,
    `claude: ${a.claudeDir || ''}`,
    `runtime: ${a.runtime || ''}`,
    `system: ${a.platform || ''} ${a.arch || ''} ${a.os || ''}`,
    `language: ${a.lang || ''}`,
    `hud: ${data?.hud?.mode || 'off'}`,
  ].join('\n');
}
function renderWindowStatus() {
  $('window-actions').hidden = data?.mac === false;
  $('float-note').textContent = running === null ? '窗口状态未知' : running ? '悬浮窗已打开' : '悬浮窗已关闭';
  $('toggle-float').textContent = running ? '关闭悬浮窗' : '打开悬浮窗';
  $('toggle-float').disabled = busy || running === null;
}
async function readWindowStatus() {
  const version = ++statusVersion;
  clearTimeout(statusTimer);
  try {
    const status = await request('control/state');
    if (version === statusVersion) {
      running = status.running;
      if (data && status.accountsRevision !== data.accountsRevision && !busy && !refreshing) await load();
    }
  } catch {
    if (version === statusVersion) running = null;
  } finally {
    if (version === statusVersion) {
      renderWindowStatus();
      if (!document.hidden) statusTimer = setTimeout(readWindowStatus, 2000);
    }
  }
}
function accept(next, committed) {
  applyOpacity(next.settings?.opacity ?? 1);
  applyContentOpacity(next.settings?.contentOpacity ?? 1);
  watchAppearance();
  if (!data || committed === 'floating' || same(floatingOrder, data.floatingOrder || [])) floatingOrder = [...(next.floatingOrder || [])];
  if (!data || committed === 'floating' || same(floating, data.floatingSelection ?? null)) floating = next.floatingSelection ?? null;
  if (!data || committed === 'hud' || same(picked, data.selection)) picked = [...next.selection];
  const visible = new Set(next.accounts.map(a => a.slug));
  if (data?.accounts.some(a => !visible.has(a.slug))) {
    result('hud-result');
    result('floating-result');
  }
  picked = picked.filter(slug => visible.has(slug));
  if (floating !== null) floating = floating.filter(slug => visible.has(slug));
  floatingOrder = floatingOrder.filter(slug => visible.has(slug));
  data = next;
  readError = '';
  clearRetry();
  showConnection();
  renderOverview();
  renderSettings();
}
// The page runs in NovaDesk's sandboxed frame (no storage, opaque origin), so
// the "already reloaded" flag is a URL parameter rather than sessionStorage.
function reloadForToken() {
  const url = new URL(location.href);
  if (url.searchParams.has('retry')) return false;
  url.searchParams.set('retry', '1');
  location.replace(url.href);
  return true;
}
// After a successful read, drop the retry marker so the next restart can
// recover the same way instead of showing the error for the rest of the visit.
function clearRetry() {
  const url = new URL(location.href);
  if (!url.searchParams.has('retry')) return;
  url.searchParams.delete('retry');
  try { history.replaceState(null, '', url.href); } catch { /* reload will clear it */ }
}
async function request(path, body) {
  const headers = {};
  if (controlToken) headers['X-Quota-Control'] = controlToken;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(new URL(path, location.href), {
    method: body === undefined ? 'GET' : 'POST', headers, body: JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
  let json = {};
  try { json = await res.json(); } catch { /* an empty reply still carries its status */ }
  if (!res.ok) {
    const error = new Error(json.error || `HTTP ${res.status}`);
    error.status = res.status;
    throw error;
  }
  return json;
}
function schedule() {
  clearTimeout(timer);
  timer = setTimeout(() => { if (document.hidden) schedule(); else load(); }, (data?.settings.refreshSeconds || 60) * 1000);
}
async function load(fresh = false) {
  if (busy || refreshing) return;
  const version = ++readVersion;
  if (fresh) {
    refreshing = true;
    $('announce').textContent = '正在刷新数据';
  }
  try {
    const next = await request(fresh ? 'api/refresh' : 'api/state', fresh ? {} : undefined);
    if (version === readVersion) {
      accept(next);
      if (fresh) $('announce').textContent = next.novadesk.error ? '刷新失败' : '已刷新';
    }
  } catch (e) {
    if (version === readVersion) {
      // The service restarted: this page holds the previous process's token.
      // Reload once to get the new one instead of sitting on a dead view.
      // A sandboxed NovaDesk frame has no sessionStorage (opaque origin), so the
      // retry flag rides on the URL: a reload keeps it, a fresh open does not.
      if (e.status === 403 && reloadForToken()) return;
      readError = e.status === 403 ? '控制凭证已失效，请重新打开插件页' : e.message;
      showConnection();
      renderOverview();
    }
  } finally {
    if (fresh) refreshing = false;
    schedule();
  }
}
async function mutate(id, path, body, committed, success) {
  if (busy) return;
  busy = true;
  ++readVersion;
  clearTimeout(timer);
  for (const button of styleButtons()) button.disabled = true;
  renderSettings();
  result(id, id === 'style-result' ? '' : '正在保存…');
  try {
    const response = await request(path, body);
    accept(response.state || response, committed);
    result(id, success(response));
  } catch (e) {
    result(id, e.message, true);
  } finally {
    busy = false;
    syncStylePicker();
    renderSettings();
    schedule();
  }
}
function exportHud(mode) {
  const slugs = [...picked];
  const verb = mode === 'replace' ? '已替换原额度部分，显示' : data.hud.hasExistingStatusline ? '已追加' : '已创建状态栏，显示';
  mutate('hud-result', 'api/hud', { mode, slugs }, 'hud', report => {
    if (mode === 'off') return '已恢复原来的状态栏配置。';
    return `${verb} ${report.written.length} 个账号 · ${report.written.map(a => a.label).join('、')}`;
  });
}
let opening = false;
async function openNovaDesk(path, label) {
  if (opening) return;
  opening = true;
  result('action-result');
  try { await request(path, {}); }
  catch (error) { result('action-result', `无法打开${label} · ${error.message}`, true); }
  finally { opening = false; }
}
function openPluginSettings() { return openNovaDesk('api/plugin-settings', '插件设置'); }
function openQuotaPanel() { return openNovaDesk('api/novadesk-panel', 'NovaDesk 额度面板'); }
function fit() {
  if (!bridge) return;
  const height = Math.ceil(panel.getBoundingClientRect().height);
  const style = currentStyle();
  const wanted = style === 'numbers' ? numbersIdeal : style === 'compact' ? 300 : 340;
  const widthChanged = data && (fittedStyle !== style || wanted !== lastWidth);
  if (height === lastFit && !widthChanged) return;
  const message = { op: 'fit', height, style, titleVisible: true };
  if (widthChanged) {
    message.width = wanted;
    fittedStyle = style;
    lastWidth = wanted;
  }
  post(message);
  lastFit = height;
}
async function closeWindow() {
  if (!bridge) return;
  try { await request('api/float/closed', {}); } catch { /* the window still closes */ }
  post({ op: 'close' });
}
// A drag streams values: each step is coalesced and posted, so the window
// follows the handle instead of waiting for the pointer to be released.
let lookTimer, lookPending = null;
function saveLook(patch, now = false) {
  lookPending = { ...(lookPending || {}), ...patch };
  clearTimeout(lookTimer);
  if (now) flushLook();
  else lookTimer = setTimeout(flushLook, 60);
}
let lookBusy = false;
async function flushLook() {
  if (lookBusy || !lookPending) return;
  lookBusy = true;
  const patch = lookPending;
  lookPending = null;
  try { await request('api/settings', patch); }
  catch (error) { result('option-result', error.message, true); }
  finally { lookBusy = false; if (lookPending) flushLook(); }
}
$('opacity').oninput = e => { const v = Number(e.target.value) / 100; applyOpacity(v); saveLook({ opacity: v }); };
$('opacity').onchange = e => saveLook({ opacity: Number(e.target.value) / 100 }, true);
$('content-opacity').oninput = e => { const v = Number(e.target.value) / 100; applyContentOpacity(v); saveLook({ contentOpacity: v }); };
$('content-opacity').onchange = e => saveLook({ contentOpacity: Number(e.target.value) / 100 }, true);
$('style').onclick = e => {
  const button = e.target.closest('[data-style]');
  if (!button || button.disabled || button.getAttribute('aria-checked') === 'true') return;
  mutate('style-result', 'api/settings', { style: button.dataset.style }, undefined, () => '已保存悬浮窗样式。');
};
$('style').addEventListener('keydown', e => {
  if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
  const buttons = styleButtons();
  const index = buttons.indexOf(document.activeElement);
  if (index < 0) return;
  e.preventDefault();
  const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : -1;
  buttons[(index + step + buttons.length) % buttons.length].focus();
});
$('open-quota').onclick = openQuotaPanel;
// A single click keeps its old meaning (NovaDesk's menu-bar panel); a double
// click refreshes, or opens NovaDesk when it lands on the provider's logo.
let clickTimer;
function clearClickTimer() { clearTimeout(clickTimer); clickTimer = null; }
$('cards').onclick = e => {
  if (e.detail > 1 || e.target.closest('button') || $('open-quota').hidden) return;
  clearClickTimer();
  clickTimer = setTimeout(() => { clickTimer = null; openQuotaPanel(); }, 250);
};
$('cards').ondblclick = e => {
  clearClickTimer();
  if (e.target.closest('.provider-logo')) openPluginSettings();
  else load(true);
};
for (const kind of ['floating', 'hud']) {
  $(`${kind}-pick`).onchange = e => changePick(kind, e.target);
}
$('all').onchange = () => { floating = $('all').checked ? null : data.accounts.map(a => a.slug); feedbackForEdit('floating'); };
$('save-floating').onclick = () => mutate('floating-result', 'api/floating-selection', { slugs: floating, order: floatingOrder }, 'floating', () => '已保存悬浮窗的显示选择。');
$('save-draft').onclick = () => mutate('hud-result', 'api/selection', { slugs: picked }, 'hud', () => '已保存账号草稿。');
$('export').onclick = () => exportHud('statusline');
$('export-replace').onclick = () => exportHud('replace');
$('export-off').onclick = () => exportHud('off');
$('every').onchange = () => mutate('option-result', 'api/settings', { refreshSeconds: Number($('every').value) }, undefined, () => '已保存读取间隔。');
$('star').onclick = async () => {
  try {
    const answer = await request('api/star', {});
    result('star-result', answer.starred ? '已通过 gh 点 Star，谢谢！' : '已打开 GitHub 页面，请点 Star。');
    if (answer.starred) $('star').textContent = '★ Star';
  } catch (error) {
    result('star-result', `Star 失败：${error.message}`, true);
  }
};
$('copy-diagnostics').onclick = async () => {
  const text = diagnostics();
  try {
    await navigator.clipboard.writeText(text);
    result('about-result', '已复制诊断信息。');
  } catch {
    const area = el('textarea');
    area.value = text;
    document.body.append(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    result('about-result', ok ? '已复制诊断信息。' : '复制失败，请手动选择。', !ok);
  }
};
$('show-tokens').onchange = () => mutate('option-result', 'api/settings', { showTokens: $('show-tokens').checked }, undefined, () => $('show-tokens').checked ? '已显示今日 Token 用量。' : '已隐藏今日 Token 用量。');
$('auto').onchange = () => mutate('option-result', 'api/settings', { autoRefreshSeconds: Number($('auto').value) }, undefined, () => Number($('auto').value) ? '已开启自动刷新。' : '已关闭自动刷新。');
$('toggle-float').onclick = async () => {
  if (busy || running === null) return;
  clearTimeout(statusTimer);
  ++statusVersion;
  await mutate('window-result', 'api/float', { open: !running }, undefined, r => {
    running = r.state.float.running;
    return running ? '已打开悬浮窗。' : '已关闭悬浮窗。';
  });
  readWindowStatus();
};
// A drag consumes the click WebKit can dispatch on release.
let dragOrigin = null, dragged = false;
if (bridge) {
  panel.addEventListener('pointerdown', e => {
    dragged = false;
    dragOrigin = e.button === 0 && !e.target.closest('button, input, label, select, a, #settings-view')
      ? { x: e.clientX, y: e.clientY } : null;
  });
  panel.addEventListener('pointermove', e => {
    if (!dragOrigin || !(e.buttons & 1)) return;
    if (Math.hypot(e.clientX - dragOrigin.x, e.clientY - dragOrigin.y) < 4) return;
    dragOrigin = null;
    dragged = true;
    post({ op: 'drag' });
  });
  panel.addEventListener('click', e => {
    if (dragged) { e.preventDefault(); e.stopImmediatePropagation(); dragged = false; }
  }, true);
  for (const event of ['pointerup', 'pointercancel']) panel.addEventListener(event, () => { dragOrigin = null; });
}
if (!settingsPage) {
  panel.addEventListener('contextmenu', e => {
    e.preventDefault();
    e.stopPropagation();
    post({ op: 'menu' });
  });
  window.qhudMenu = action => {
    if (action === 'settings') openPluginSettings();
    else if (action === 'refresh') load(true);
    else if (action === 'close') closeWindow();
  };
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && bridge) closeWindow();
  });
  new ResizeObserver(fit).observe(panel);
}
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) {
    load();
    if (settingsPage) readWindowStatus();
  } else {
    clearTimeout(statusTimer);
  }
});
async function syncPreferences() {
  if (!document.hidden && !busy && !refreshing) {
    try {
      const preferences = await request('api/preferences');
      if (data && preferences.revision !== data.preferencesRevision) await load();
    } catch { /* The normal read cycle reports service connection errors. */ }
  }
  setTimeout(syncPreferences, 2000);
}
if (settingsPage) readWindowStatus();
else if (bridge) syncPreferences();
load();
