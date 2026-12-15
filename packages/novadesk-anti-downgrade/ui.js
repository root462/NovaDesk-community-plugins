const $ = id => document.getElementById(id);
const base = new URL('./', location.href);
const token = document.querySelector('meta[name="guard-token"]').content;
const date = s => s ? new Date(s).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }) : '—';
let current, loading = false, rendered = '';
let mutationEpoch = 0;
const expanded = new Set();
const checkingProbes = new Set();
const signingOut = new Set();
const updatingProxy = new Set();
let relayRendered = '';
let proxyRendered = '';
let filterProxyUrl = '';
let pickingAccount = null; // { user, currentProxy, anchor }

const bad = text => /失败|未通过|异常|暂停|未确认|需要重新登录|失效/.test(text || '');
const pauseLabel = category => ({ connection: '连接或检测失败', probe: '探针异常' })[category] || '';
const accountGroups = ['需要重新登录', '已暂停', '探针待处理', '已启用', '已停用或未监控'];

function probeTime(a) {
  const at = a.probeResult?.checkedAt || a.probeResult?.at;
  return at && Number.isFinite(Date.parse(at)) ? new Date(at).toLocaleTimeString('zh-CN', { timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }) : '';
}
function probeLabel(a) {
  if (a.probeRunning) return '探针检测中';
  const status = a.probeStatus || a.probeResult?.kind || '';
  const label = status === '已暂停' ? '探针异常' : status;
  return [label, status === a.probeResult?.kind ? probeTime(a) : ''].filter(Boolean).join(' ');
}
const baseEmail = user => String(user || '').trim().toLowerCase().split(' · ')[0];

function probeTooltip(a) {
  const p = a.probeResult;
  if (!p) return '';
  const cfg = current?.probeConfig || {};
  const model = p.requestedModel || cfg.model || 'codex/gpt-6.1-sol';
  const effort = p.probeEffort === 'low' ? '轻度' : p.probeEffort || '轻度（当前）';
  if (p.network || p.kind === '连接或检测失败' || p.kind === '探针跳过') return `${model} · ${effort} · ${p.reason || p.kind}`.replace(/\s+/g, ' ').trim();
  const answer = String(p.probeAnswer || '未取得回答').replace(/\s+/g, ' ').trim();
  const expected = cfg.answer || '高市早苗';
  return `${model} · ${effort} · 回答：${answer} · 应为：${expected}`;
}

function shortPort(url) {
  try {
    const u = new URL(url);
    return u.port ? `:${u.port}` : u.host;
  } catch {
    return String(url || '').replace(/^https?:\/\//, '');
  }
}

function findProxyItem(url) {
  const norm = String(url || '').trim().toLowerCase();
  if (!norm) return null;
  return (current?.proxies?.items || []).find(item => item.url.toLowerCase() === norm) || null;
}

function accountView(x, s) {
  const a = s.accounts[x.user] || {};
  const on = !x.paused && (x.on || x.active);
  const needsSignIn = !!(a.authRequired || x.lapsed || x.error);
  const at = a.probeResult?.checkedAt || a.probeResult?.at || '';
  const latestProbe = probeLabel(a);
  let result = latestProbe || '尚未探针';
  if (needsSignIn) result = ['需要重新登录', latestProbe].filter(Boolean).join(' · ');
  else if (a.guardPaused) result = `已自动暂停 · ${latestProbe || pauseLabel(a.pauseCategory) || '尚未探针'}`;
  else if (x.paused) result = ['已暂停', latestProbe].filter(Boolean).join(' · ');
  else if (!on) result = '已停用';
  else if (a.enabled === false) result = '未监控';
  return {
    user: x.user,
    key: x.user,
    expandKey: x.user.toLowerCase(),
    x,
    a,
    note: a.note || '',
    proxy: String(x.proxy || '').trim(),
    result,
    at,
    on,
    needsSignIn,
    canSignOut: !needsSignIn,
    reason: a.probeResult?.reason || a.reason || '',
  };
}

function sortedAccounts(data) {
  const signInUser = data.signIn?.expires > Date.now() ? data.signIn.user : '';
  const codexAccounts = (data.accounts || []).filter(a => a.agent === 'codex');
  return codexAccounts.map(x => {
    const view = accountView(x, data.state), a = view.a;
    let rank;
    if (view.needsSignIn) rank = 0;
    else if (a.guardPaused || x.paused) rank = 1;
    else if (!(x.on || x.active) || a.enabled === false) rank = 4;
    else if (a.pausePending || bad(view.result) || /故障|未执行/.test(view.result)) rank = 2;
    else rank = 3;
    if (rank !== 0) return { ...view, rank };
    const lastProbe = a.probeHistory?.[0] || a.probeResult;
    const lastKind = lastProbe?.kind || '';
    let signInRank = 2;
    if (view.key === signInUser) signInRank = 0;
    else if (lastKind === '探针通过') signInRank = 1;
    else if (/异常|失败|故障|未确认/.test(lastKind)) signInRank = 3;
    const lastProbeAt = Date.parse(lastProbe?.checkedAt || lastProbe?.at || '') || 0;
    return { ...view, rank, signInRank, lastProbeAt };
  }).sort((a, b) => a.rank - b.rank ||
    (a.rank === 0 ? a.signInRank - b.signInRank || b.lastProbeAt - a.lastProbeAt : 0) ||
    a.user.localeCompare(b.user));
}

function usageWindows(card, settings = {}) {
  const all = card?.windows || [], picks = settings.windows || [];
  const picked = all.filter(w => picks.includes(w.trayKind));
  return picked.length ? picked : all.filter(w => !w.aside && !w.model);
}
function usageValue(w, left) {
  if (w.unlimited) return { text: '∞', fill: 0, used: 0 };
  if (w.used == null || !Number.isFinite(Number(w.used)) || w.text) return { text: '—', fill: 0, used: 0 };
  const used = Math.max(0, Math.min(100, Number(w.used))), fill = left ? 100 - Math.round(used) : Math.round(used);
  return { text: `${fill}%`, fill, used };
}
function usageLabel(w) {
  return w.trayKind || String(w.name || '').trim().replace(/^(\d+)\s*hours?$/i, '$1h').replace(/^(\d+)\s*days?$/i, '$1d');
}
function weeklyCountdown(card, now = Date.now()) {
  const week = card?.windows?.find(w => /^(7\s*days?|7d|weekly|周限|一周|7\s*天)$/i.test(w.name || '') || w.trayKind === '7d');
  const reset = Date.parse(week?.resetsAt);
  if (!Number.isFinite(reset)) return { text: '周限时间未知', reset: 0 };
  if (reset <= now) return { text: '周限待刷新', reset };
  const minutes = Math.ceil((reset - now) / 60_000), hours = Math.floor(minutes / 60), rest = minutes % 60;
  return { text: `周限 ${hours ? `${hours}小时` : ''}${rest || !hours ? `${rest}分` : ''}`, reset };
}
function usageMeters(user) {
  const box = el('div', null, 'usage'), meters = el('div', null, 'usage-meters'), settings = current.usage?.settings || {};
  const { fresh, saved } = accountQuota(user);
  const windowsOf = card => usageWindows(card, settings).filter(w => usageValue(w, settings.left).text !== '—');
  const liveWindows = fresh?.error ? [] : windowsOf(fresh);
  const cached = !liveWindows.length && !!windowsOf(saved).length;
  const card = cached ? saved : fresh;
  const windows = cached ? windowsOf(saved) : liveWindows;
  if (!windows.length) { const empty = el('span', '—', 'usage-empty'); empty.title = current.usageError || card?.error || 'NovaDesk 暂无可读用量'; meters.append(empty); }
  for (const w of windows) {
    const v = usageValue(w, settings.left), meter = el('span', null, `quota-meter${v.used >= 100 ? ' exhausted' : v.used >= 90 ? ' full' : ''}`), caption = el('span', null, 'quota-caption'), track = el('span', null, 'quota-track');
    caption.append(el('span', usageLabel(w), 'quota-label'), el('b', v.text, 'quota-value'));
    track.style.setProperty('--p', v.fill); track.append(el('i')); meter.append(caption, track);
    meter.title = `${w.name} · ${settings.left ? '剩余' : '已用'} ${v.text}${w.resetsAt ? `\n恢复：${date(w.resetsAt)}` : ''}${card.readAt || card.asOf ? `\nNovaDesk 读取：${date(card.readAt || card.asOf)}` : ''}${fresh?.error ? `\n${fresh.error}` : ''}`;
    meters.append(meter);
  }
  box.append(meters);
  if (cached || fresh?.asOf || fresh?.readDeferred) {
    const label = el('span', '上次用量', 'usage-cached');
    label.title = card?.readAt || card?.asOf ? date(card.readAt || card.asOf) : '';
    box.append(label);
  }
  return box;
}
function accountQuota(user) {
  const norm = String(user || '').trim().toLowerCase();
  const email = baseEmail(user);
  const pick = list => {
    if (!Array.isArray(list)) return undefined;
    const exact = list.find(c => String(c.user || '').trim().toLowerCase() === norm);
    if (exact) return exact;
    const byEmail = list.filter(c => baseEmail(c.user) === email);
    return byEmail.length === 1 ? byEmail[0] : undefined;
  };
  const fresh = pick(current.usage?.cards), saved = pick(current.usage?.savedCards);
  return { fresh, saved, card: { ...saved, ...fresh, until: fresh?.until || saved?.until, resets: fresh?.resets ?? saved?.resets } };
}
function accountWeekly(user, now = Date.now()) {
  const { fresh, saved } = accountQuota(user);
  const live = weeklyCountdown(fresh, now);
  if (live.reset) return { ...live, estimated: false };
  const cached = weeklyCountdown(saved, now);
  if (cached.reset) return { ...cached, estimated: true };
  const probe = current.state.accounts[user]?.probeResult;
  const checked = Date.parse(probe?.checkedAt || probe?.at || '');
  if (!Number.isFinite(checked)) return { ...cached, estimated: false };
  return { ...weeklyCountdown({ windows: [{ name: '7 days', resetsAt: new Date(checked + 7 * 86400_000).toISOString() }] }, now), estimated: true };
}
function accountTooltip(x, now = Date.now()) {
  const { card } = accountQuota(x.user), resets = card.resets;
  const cards = resets?.each || [];
  const expired = cards.filter(c => c.until && Date.parse(c.until) <= now).length;
  const count = resets ? Math.max(0, resets.count - expired) : null;
  const deadlines = cards.map(c => Date.parse(c.until)).filter(at => Number.isFinite(at) && at > now);
  const first = deadlines.length ? Math.min(...deadlines) : Date.parse(resets?.until);
  return [x.user,
    `${card.plan || x.plan || '套餐未知'}${card.until ? ` · ${date(card.until)} 到期` : ' · 到期时间未知'}`,
    count === null ? '重置卡数量未知' : `${count} 张重置卡`,
    count === 0 ? '' : first > now ? `最早一张需在 ${date(first)} 前使用` : '重置卡期限未知'].filter(Boolean).join('\n');
}
function weeklyNote(user) {
  const countdown = accountWeekly(user), note = el('span', countdown.text.replace('周限 ', countdown.estimated ? '周限约 ' : '周限 '), `weekly-reset${countdown.reset > Date.now() && countdown.reset - Date.now() <= 24 * 3600_000 ? ' soon' : ''}`);
  note.title = accountTooltip(current.accounts.find(x => x.user === user) || { user });
  note.dataset.estimated = countdown.estimated ? '1' : '';
  note.dataset.resetAt = countdown.reset || '';
  return note;
}
function updateCountdowns() {
  document.querySelectorAll('.weekly-reset[data-reset-at]').forEach(n => {
    const reset = Number(n.dataset.resetAt); if (!reset) return;
    n.textContent = weeklyCountdown({ windows: [{ name: '7 days', resetsAt: new Date(reset).toISOString() }] }).text.replace('周限 ', n.dataset.estimated ? '周限约 ' : '周限 ');
    n.classList.toggle('soon', reset > Date.now() && reset - Date.now() <= 24 * 3600_000);
  });
}
function relayReason(raw) {
  let text = String(raw || '');
  const errors = [];
  for (const line of text.split('\n')) {
    const start = line.indexOf('{'); if (start < 0) continue;
    try { const event = JSON.parse(line.slice(start)); if (event.type === 'turn.failed' || event.type === 'error') errors.push(event.error?.message || event.message || ''); } catch {}
  }
  if (errors.length) text = errors.at(-1);
  if (/\b429\b|upstream rate limit|too many requests/i.test(text)) return '中转限流（HTTP 429），等待下轮检查';
  if (/超过60秒|TimeoutError|timed?\s*out|timeout/i.test(text)) return '探针等待超过60秒，等待下轮检查';
  if (/\b403\b/.test(text)) return '中转拒绝访问（HTTP 403）';
  return text.replace(/^Codex 探针执行失败：/, '').trim();
}
async function api(path, body) {
  const timeout = path === 'probe/check' ? 60_000 : (path === 'proxies/sync' || path === 'proxies/sync-tw' || path === 'proxies/add-clash') ? 40_000 : path === 'account/signout' ? 35_000 : 25_000;
  const res = await fetch(new URL(`api/${path}`, base), { method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(timeout) });
  const value = await res.json(); if (!res.ok) throw Error(value.error || `HTTP ${res.status}`); return value;
}
function el(tag, text, cls) { const n = document.createElement(tag); if (text != null) n.textContent = text; if (cls) n.className = cls; return n; }
async function copyText(value) {
  try { await navigator.clipboard.writeText(value); return true; } catch {}
  try {
    const ta = document.createElement('textarea');
    ta.value = value;
    ta.style.cssText = 'position:fixed;left:-9999px;opacity:0';
    document.body.append(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch { return false; }
}
async function action(fn) { try { await fn(); rendered = ''; proxyRendered = ''; await get(); } catch (e) { $('error').textContent = `操作失败：${e.message}`; } }

function closeProxyPicker() {
  if (!pickingAccount) return;
  pickingAccount = null;
  const pop = $('proxy-popover');
  pop.hidden = true;
  pop.replaceChildren();
  proxyRendered = '';
  rendered = '';
  if (current) { renderProxies(); render(); }
}

function applyInstantProxyPatch(res) {
  mutationEpoch++;
  if (!current) return;
  if (Array.isArray(res?.accounts)) current.accounts = res.accounts;
  if (res?.proxies) current.proxies = res.proxies;
  proxyRendered = '';
  rendered = '';
  render();
}

async function assignProxy(user, proxyUrl) {
  closeProxyPicker();
  updatingProxy.add(user);
  rendered = '';
  render();
  try {
    const res = await api('account/proxy', { user, proxy: proxyUrl });
    updatingProxy.delete(user);
    applyInstantProxyPatch(res);
  } catch (e) {
    updatingProxy.delete(user);
    $('error').textContent = `指定代理失败：${e.message}`;
    rendered = '';
    proxyRendered = '';
    render();
  }
}

function openCustomProxyDialog(user, currentProxy) {
  closeProxyPicker();
  const dialog = $('account-custom-proxy-dialog');
  dialog.dataset.user = user;
  $('account-custom-proxy-user').textContent = user;
  $('account-custom-proxy-input').value = currentProxy || '';
  $('account-custom-proxy-error').textContent = '';
  dialog.showModal();
  $('account-custom-proxy-input').focus();
}

function openProxyPicker(user, currentProxy, anchorBtn) {
  if (pickingAccount && pickingAccount.user === user) {
    closeProxyPicker();
    return;
  }
  pickingAccount = { user, currentProxy, anchor: anchorBtn };
  const pop = $('proxy-popover');
  pop.replaceChildren();

  const head = el('div', null, 'proxy-pop-head');
  head.append(document.createTextNode('为 '), el('b', user), document.createTextNode(' 指定代理'));
  pop.append(head);

  const items = current?.proxies?.items || [];
  for (const item of items) {
    const selected = currentProxy.toLowerCase() === item.url.toLowerCase();
    const btn = el('button', null, `proxy-pop-item${selected ? ' is-selected' : ''}`);
    btn.type = 'button';
    btn.setAttribute('role', 'menuitemradio');
    btn.setAttribute('aria-checked', String(selected));
    const main = el('span', null, 'proxy-pop-main');
    const dotCls = !item.health ? 'idle' : item.health.ok ? (item.expiry?.expiringSoon ? 'warn' : 'ok') : 'bad';
    main.append(el('i', null, `dot ${dotCls}`), el('span', item.name, 'proxy-pop-name'));
    const maxPer = Number(current?.proxies?.maxPerProxy || 3);
    const metaParts = [shortPort(item.url), `${item.boundCount}/${maxPer}号`];
    if (selected) metaParts.push('✓');
    btn.append(main, el('span', metaParts.join(' · '), 'proxy-pop-meta'));
    btn.title = [
      item.url,
      item.frontLabel ? `前置：${item.frontLabel}` : '',
      item.clashNow ? `落地节点：${item.clashNow}` : '',
      item.health?.ok ? `${item.health.ip || ''} ${item.health.loc || ''} · ${item.health.ms}ms`.trim() : item.health?.error || '尚未手动测速',
      item.note,
    ].filter(Boolean).join('\n');
    btn.onclick = () => void assignProxy(user, item.url);
    pop.append(btn);
  }

  pop.append(el('div', null, 'proxy-pop-sep'));

  const defBtn = el('button', null, `proxy-pop-item${!currentProxy ? ' is-selected' : ''}`);
  defBtn.type = 'button';
  defBtn.append(el('span', '跟随默认代理', 'proxy-pop-name'), el('span', !currentProxy ? '当前 ✓' : (current?.proxies?.providerProxy ? shortPort(current.proxies.providerProxy) : '系统/全局'), 'proxy-pop-meta'));
  defBtn.onclick = () => void assignProxy(user, '');
  pop.append(defBtn);

  const dirBtn = el('button', null, `proxy-pop-item${currentProxy.toLowerCase() === 'direct' ? ' is-selected' : ''}`);
  dirBtn.type = 'button';
  dirBtn.append(el('span', '直连（direct）', 'proxy-pop-name'), el('span', currentProxy.toLowerCase() === 'direct' ? '当前 ✓' : '不走代理', 'proxy-pop-meta'));
  dirBtn.onclick = () => void assignProxy(user, 'direct');
  pop.append(dirBtn);

  const customBtn = el('button', null, 'proxy-pop-item');
  customBtn.type = 'button';
  customBtn.append(el('span', '自定义代理地址…', 'proxy-pop-name'), el('span', '手动填写', 'proxy-pop-meta'));
  customBtn.onclick = () => openCustomProxyDialog(user, currentProxy);
  pop.append(customBtn);

  pop.hidden = false;
  const rect = anchorBtn.getBoundingClientRect();
  const popRect = pop.getBoundingClientRect();
  let left = rect.left;
  let top = rect.bottom + 4;
  if (left + popRect.width > window.innerWidth - 10) left = Math.max(10, window.innerWidth - popRect.width - 10);
  if (top + popRect.height > window.innerHeight - 10) top = Math.max(10, rect.top - popRect.height - 4);
  pop.style.left = `${Math.round(left)}px`;
  pop.style.top = `${Math.round(top)}px`;

  proxyRendered = '';
  rendered = '';
  renderProxies();
  render();
}

function renderProxies() {
  const p = current?.proxies;
  if (!p || !$('proxy-grid')) return;
  const pickingKey = pickingAccount ? `${pickingAccount.user}|${pickingAccount.currentProxy}` : '';
  const sig = JSON.stringify([p, filterProxyUrl, pickingKey]);
  if (sig === proxyRendered) return;
  proxyRendered = sig;

  const panel = $('proxy-panel');
  panel.classList.toggle('picking', !!pickingAccount);
  const items = p.items || [];
  $('proxy-check').disabled = !!p.checking || !items.length;
  $('proxy-check').textContent = p.checking ? '测速中…' : '手动测速';
  $('proxy-add').disabled = false;

  const frontWrap = $('proxy-front-wrap');
  const frontSel = $('proxy-front-mode');
  const frontOpts = Array.isArray(p.frontOptions) ? p.frontOptions : [];
  if (frontWrap && frontSel) {
    if (frontOpts.length) {
      frontWrap.hidden = false;
      const optSig = JSON.stringify(frontOpts);
      if (frontSel.dataset.optSig !== optSig) {
        frontSel.dataset.optSig = optSig;
        frontSel.replaceChildren();
        for (const o of frontOpts) {
          const opt = el('option', o.label || o.value);
          opt.value = o.value;
          frontSel.append(opt);
        }
        const mix = el('option', '混合前置');
        mix.value = 'mixed';
        mix.hidden = true;
        frontSel.append(mix);
      }
      const validValues = new Set([...frontOpts.map(o => o.value), 'mixed']);
      const fm = validValues.has(p.frontMode) ? p.frontMode : frontOpts[0].value;
      frontSel.value = fm;
      frontSel.disabled = false;
      frontSel.className = `front-select${fm === 'hk' ? ' is-hk' : fm === 'auto' ? ' is-auto' : ''}`;
    } else {
      frontWrap.hidden = true;
    }
  }

  const subSync = p.subSync || {};
  const syncConfigured = !!subSync.configured;
  const syncAutoWrap = $('proxy-sync-auto-wrap');
  const syncAutoEl = $('proxy-sync-auto');
  const syncBtn = $('proxy-sync-tw');
  if (syncAutoWrap && syncAutoEl) {
    syncAutoWrap.hidden = !syncConfigured;
    if (syncConfigured) {
      syncAutoEl.checked = subSync.autoEnabled !== false;
      syncAutoEl.disabled = false;
      const intervalMin = Number(subSync.intervalMinutes || 30);
      const nextClock = subSync.nextAt ? new Date(subSync.nextAt).toLocaleTimeString('zh-CN', { timeZone: 'Asia/Shanghai', hourCycle: 'h23' }) : '';
      syncAutoWrap.title = `每 ${intervalMin} 分钟自动同步 ${subSync.summaryLabel || '订阅'}（仅节点变更时热重载 Clash，无变化零断流）${nextClock && subSync.autoEnabled !== false ? `\n下次定时同步：${nextClock}` : ''}`;
    }
  }
  if (syncBtn) {
    syncBtn.hidden = !syncConfigured;
    if (syncConfigured) {
      syncBtn.disabled = !!subSync.syncing;
      syncBtn.textContent = subSync.syncing ? '同步中…' : (subSync.buttonLabel || '同步订阅');
      const srcLines = (subSync.lastResult?.sources || []).map(s =>
        `${s.ok ? '✓' : '✕'} ${s.label}：${s.ok ? (s.endpoint || `已更新 ${s.count || 1} 节点`) : (s.error || '失败')}`
      );
      syncBtn.title = [
        `手动一键同步 ${subSync.summaryLabel || '订阅'} 并热重载 Clash`,
        subSync.lastAt ? `上次同步：${date(subSync.lastAt)}` : '尚未同步',
        ...srcLines,
      ].join('\n');
    }
  }

  const autoBtn = $('proxy-auto');
  const maxPer = Number(p.maxPerProxy || 3);
  if (autoBtn) {
    const unassigned = Number(p.unassignedCount || 0);
    const overflow = Number(p.overflowCount || 0);
    const todo = unassigned + overflow;
    autoBtn.disabled = todo <= 0 || !(p.items || []).length;
    autoBtn.textContent = unassigned > 0
      ? `自动分配 (${unassigned})`
      : overflow > 0
        ? `自动分流 (${overflow})`
        : '已全部分配';
    autoBtn.title = unassigned > 0
      ? `将当前 ${unassigned} 个「默认」账号自动分配${overflow > 0 ? `并分流 ${overflow} 个超限号` : ''}（优先台湾、其次美国，每个代理最多 ${maxPer} 个号；手动指定的保持不变）`
      : overflow > 0
        ? `当前有 ${overflow} 个账号超出每口 ${maxPer} 号上限，点击自动分流到空闲台湾/美国出口（手动指定的保持不变）`
        : `所有账号都已指定代理，且均在每口 ${maxPer} 号上限内`;
  }

  const onlineCount = items.filter(i => i.health?.ok).length;
  const checkedCount = items.filter(i => i.health).length;
  const summaryParts = [
    checkedCount
      ? `${items.length} 个出口 · 在线 ${onlineCount}/${items.length}${p.lastCheckedAt ? ` · ${new Date(p.lastCheckedAt).toLocaleTimeString('zh-CN', { timeZone: 'Asia/Shanghai', hourCycle: 'h23' })}` : ''}`
      : `${items.length} 个出口`,
  ];
  if (syncConfigured) {
    const label = subSync.summaryLabel || '订阅';
    if (subSync.syncing) {
      summaryParts.push(`${label} 同步中…`);
    } else if (subSync.lastAt) {
      const syncClock = new Date(subSync.lastAt).toLocaleTimeString('zh-CN', { timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
      const lr = subSync.lastResult;
      if (lr) {
        summaryParts.push(`${label} ${syncClock} (${lr.okCount}/${lr.totalCount}${lr.reloaded ? ' 已重载' : ''})`);
      } else if (subSync.lastError) {
        summaryParts.push(`${label} ${syncClock} 同步异常`);
      }
    } else {
      summaryParts.push(`${label} 待同步`);
    }
  }
  const summaryEl = $('proxy-summary');
  summaryEl.textContent = summaryParts.join(' · ');
  summaryEl.title = subSync.lastError ? `最近同步异常：${subSync.lastError}` : (syncBtn?.title || '');

  const chip = $('proxy-filter-chip');
  if (filterProxyUrl) {
    const matched = items.find(i => i.url.toLowerCase() === filterProxyUrl.toLowerCase());
    chip.textContent = `筛选：${matched ? matched.name : shortPort(filterProxyUrl)} ×`;
    chip.hidden = false;
  } else {
    chip.hidden = true;
  }

  const pickBanner = $('proxy-pick-banner');
  if (pickingAccount) {
    pickBanner.hidden = false;
    $('proxy-pick-text').replaceChildren(
      document.createTextNode('正在为 '),
      el('b', pickingAccount.user),
      document.createTextNode(' 指定代理：可直接点击下方卡片绑定，或在行内菜单选择')
    );
  } else {
    pickBanner.hidden = true;
    $('proxy-pick-text').textContent = '';
  }

  const grid = $('proxy-grid');
  grid.replaceChildren();
  for (const item of items) {
    const isCurrent = pickingAccount && pickingAccount.currentProxy.toLowerCase() === item.url.toLowerCase();
    const isFiltered = !pickingAccount && filterProxyUrl && filterProxyUrl.toLowerCase() === item.url.toLowerCase();
    const hasBad = item.health && !item.health.ok || item.expiry?.expired;
    const overCap = item.boundCount > maxPer;
    const hasWarn = !hasBad && (item.expiry?.expiringSoon || overCap);
    const card = el('div', null, `proxy-card${isFiltered ? ' is-filtered' : ''}${isCurrent ? ' is-current' : ''}${hasBad ? ' is-bad' : hasWarn ? ' is-warn' : ''}`);
    card.tabIndex = 0;
    card.setAttribute('role', 'button');
    card.title = pickingAccount
      ? `点击立即将 ${pickingAccount.user} 绑定到 ${item.name}（${item.url}）`
      : `点击按此代理筛选账号\n${item.url}${item.frontLabel ? `\n前置：${item.frontLabel}` : ''}${item.clashNow ? `\n落地节点：${item.clashNow}` : ''}${item.note ? `\n备注：${item.note}` : ''}`;

    const head = el('div', null, 'proxy-card-head');
    const title = el('span', null, 'proxy-card-title');
    const dotCls = !item.health ? 'idle' : item.health.ok ? (item.expiry?.expiringSoon ? 'warn' : 'ok') : 'bad';
    title.append(el('i', null, `dot ${dotCls}`), el('span', item.name, 'proxy-card-name'));
    if (item.frontShort || item.frontLabel) {
      const isFallback = Boolean(item.frontIsFallback);
      const pill = el('span', item.frontShort || item.frontLabel, `proxy-front-pill${isFallback ? ' is-fallback' : ''}`);
      pill.title = `${isFallback ? '备用前置' : '主前置'}：${item.frontLabel || item.frontShort}${item.clashNow ? ` → ${item.clashNow}` : ''}`;
      title.append(pill);
    }

    const right = el('span', null, 'proxy-card-right');
    right.append(el('span', shortPort(item.url), 'proxy-port'));
    if (item.id.startsWith('proxy-')) {
      const del = el('button', '×', 'proxy-del');
      del.type = 'button';
      del.title = '从代理池移除';
      del.onclick = e => {
        e.stopPropagation();
        void api('proxies/remove', { id: item.id })
          .then(applyInstantProxyPatch)
          .catch(err => { $('error').textContent = `移除代理失败：${err.message}`; });
      };
      right.append(del);
    }
    head.append(title, right);

    const sub = el('div', null, 'proxy-card-sub');
    const left = el('span', null, 'proxy-card-left');
    const countLabel = `${item.boundCount}/${maxPer}号`;
    left.append(el('span', countLabel, `proxy-count${overCap ? ' over' : ''}`));
    let metaText = item.clashNow || item.note || '';
    let metaCls = 'proxy-expiry';
    if (item.expiry) {
      const d = new Date(item.expiry.expireAt).toLocaleDateString('zh-CN', { timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit' });
      if (item.expiry.expired) { metaText = '已到期'; metaCls = 'proxy-expiry bad'; }
      else if (item.expiry.expiringSoon) { metaText = `${d}到期(${item.expiry.daysLeft}天)`; metaCls = 'proxy-expiry warn'; }
      else { metaText = `剩${item.expiry.daysLeft}天`; }
    }
    if (metaText) left.append(el('span', '·', 'proxy-sep'), el('span', metaText, metaCls));

    let rightMetric;
    if (item.health?.ok) {
      const ipShort = item.health.ip && item.health.ip.includes(':') ? `${item.health.loc || 'IPv6'}` : (item.health.ip || '在线');
      rightMetric = el('span', `${ipShort} · ${item.health.ms}ms`, 'proxy-mono');
      rightMetric.title = `${item.health.ip || ''} ${item.health.loc || ''} · ${item.health.ms}ms`.trim();
    } else if (item.health && !item.health.ok) {
      rightMetric = el('span', '离线', 'fail');
      rightMetric.title = item.health.error || '不可达';
    } else {
      rightMetric = el('span', '未测速', 'proxy-expiry');
    }
    sub.append(left, rightMetric);

    card.append(head, sub);
    const activate = () => {
      if (pickingAccount) {
        void assignProxy(pickingAccount.user, item.url);
      } else {
        filterProxyUrl = filterProxyUrl.toLowerCase() === item.url.toLowerCase() ? '' : item.url;
        proxyRendered = '';
        rendered = '';
        renderProxies();
        render();
      }
    };
    card.onclick = activate;
    card.onkeydown = e => { if (['Enter', ' '].includes(e.key)) { e.preventDefault(); activate(); } };
    grid.append(card);
  }
  if (!items.length) {
    const box = el('div', null, 'onboarding-box');
    const head = el('div', null, 'onboarding-head');
    head.append(el('span', '快速上手：3 步做好账号防降智隔离', 'onboarding-title'));
    const envBadge = el(
      'span',
      p.clashDetected ? '已检测到本机 Clash Verge，可直接点选节点' : '未检测到 Clash Verge，可手动填代理地址',
      `onboarding-env${p.clashDetected ? ' ok' : ''}`
    );
    head.append(envBadge);

    const steps = el('div', null, 'onboarding-steps');

    const s1 = el('div', null, 'onboarding-step');
    const s1h = el('div', null, 'onboarding-step-head');
    s1h.append(el('span', '1', 'onboarding-num'), el('span', '挑选纯净出口代理'));
    s1.append(s1h, el('p', '避免多号挤在默认代理同一 IP 互相连坐；优先选 0 风险台湾家宽或美国原生 ISP。'));
    const s1Btns = el('div', null, 'onboarding-btns');
    const btnClash = el('button', p.clashDetected ? '从 Clash 订阅点选' : '浏览 Clash 订阅', 'primary-btn');
    btnClash.type = 'button';
    btnClash.onclick = () => openProxyAddDialog('clash');
    const btnManual = el('button', '手动填地址');
    btnManual.type = 'button';
    btnManual.onclick = () => openProxyAddDialog('manual');
    s1Btns.append(btnClash, btnManual);
    s1.append(s1Btns);

    const s2 = el('div', null, 'onboarding-step');
    const s2h = el('div', null, 'onboarding-step-head');
    s2h.append(el('span', '2', 'onboarding-num'), el('span', `分散绑定账号（≤${maxPer}号/口）`));
    s2.append(s2h, el('p', '加好出口后点右上角「自动分配」一键打散，或在下方账号行点击「代理」逐个指定。'));

    const s3 = el('div', null, 'onboarding-step');
    const s3h = el('div', null, 'onboarding-step-head');
    s3h.append(el('span', '3', 'onboarding-num'), el('span', '探针验真与降智恢复'));
    s3.append(s3h, el('p', '有业务时自动验真，也可点 ↻ 手动测；已降智账号请点「退出静置」吊销冷却后再重登。'));
    const s3Btns = el('div', null, 'onboarding-btns');
    const btnHow = el('button', '看探针原理');
    btnHow.type = 'button';
    btnHow.onclick = openProbeHelpDialog;
    const btnCfg = el('button', '⚙ 插件设置');
    btnCfg.type = 'button';
    btnCfg.onclick = () => void openSettingsDialog();
    s3Btns.append(btnHow, btnCfg);
    s3.append(s3Btns);

    steps.append(s1, s2, s3);
    box.append(head, steps);
    grid.append(box);
  }

  const alertsEl = $('proxy-alerts');
  alertsEl.replaceChildren();
  for (const a of p.alerts || []) {
    alertsEl.append(el('div', `${a.level === 'bad' ? '✕' : '⚠'} ${a.text}`, `proxy-alert ${a.level}`));
  }
}

function renderRelay() {
  const r = current.relay;
  const panel = $('relay-panel');
  if (!r || !panel || !$('relay-enabled')) return;
  const signature = JSON.stringify(r); if (signature === relayRendered) return; relayRendered = signature;
  panel.hidden = !r.configured;
  if (!r.configured) return;
  if ($('relay-title')) $('relay-title').textContent = r.title || '中转探针';
  if ($('relay-model')) {
    const mins = Math.max(1, Math.round(Number(r.every || 180_000) / 60_000));
    $('relay-model').textContent = `${r.model || 'gpt-6.1-sol'} / ${r.effort === 'low' ? '轻度' : r.effort || '轻度'} / 每${mins}分钟`;
  }
  $('relay-bypass').checked = !!r.bypass; $('relay-bypass').disabled = false;
  $('relay-enabled').checked = r.enabled; $('relay-enabled').disabled = !!r.bypass;
  if ($('relay-turn-switch')) { $('relay-turn-switch').checked = r.turnLimitSwitch !== false; $('relay-turn-switch').disabled = false; }
  $('relay-check').disabled = r.bypass || !r.enabled || !r.active || r.running;
  const status = $('relay-status');
  status.textContent = !r.active ? '供应商未启用' : r.bypass ? '直接通过' : !r.enabled ? '未开启' : r.running ? '检查中' : r.ready ? '正常放行' : '等待通过';
  status.className = `relay-status ${!r.active ? '' : r.bypass ? 'pass' : !r.enabled ? '' : r.running ? 'pending' : r.ready ? 'pass' : 'fail'}`;
  const clock = at => new Date(at).toLocaleTimeString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false });
  const last = r.history[0];
  $('relay-last').textContent = last ? `上次 ${clock(last.at)}` : '尚未检查';
  $('relay-last').title = last ? `上次检查：${date(last.at)}，${last.passed ? '通过' : '未通过'}` : '';
  $('relay-next').textContent = !r.bypass && r.enabled && r.active && !r.running && r.nextAt ? `下次 ${clock(r.nextAt)}` : '';
  $('relay-next').title = $('relay-next').textContent ? date(r.nextAt) : '';
  const reason = $('relay-reason');
  reason.hidden = !r.enabled || !r.active || r.running || r.ready || !r.reason;
  reason.textContent = reason.hidden ? '' : relayReason(r.reason);
  reason.title = r.reason || '';
  $('relay-history-label').textContent = `历史记录（${r.history.length}）`;
  $('relay-history-label').title = '最近1天；悬停记录可查看完整回答和原因';
  const list = $('relay-history'), scroll = list.scrollTop;
  list.replaceChildren();
  for (const h of r.history) {
    const item = el('div', null, 'relay-record');
    const at = el('time', date(h.at)); at.dateTime = new Date(h.at).toISOString();
    item.title = `${h.model} / 轻度\n回答：${h.answer || '未取得回答'}${!h.passed && h.reason ? `\n原因：${h.reason}` : ''}`;
    item.append(at, el('span', h.passed ? '通过' : '未通过', h.passed ? 'pass' : 'fail'), el('span', h.answer || relayReason(h.reason) || '未取得回答', 'relay-answer'), el('span', `${(h.ms / 1000).toFixed(1)}秒`, 'relay-duration'));
    list.append(item);
  }
  if (!r.history.length) list.append(el('p', '暂无探针记录', 'empty'));
  list.scrollTop = scroll;
}

function render() {
  renderRelay();
  renderProxies();
  const s = current.state;
  $('enabled').checked = s.enabled; $('enabled').disabled = false; $('refresh').disabled = false;
  if ($('settings-btn')) $('settings-btn').disabled = false;
  $('routing-filter').checked = s.routingFilter === true;
  $('routing-filter').disabled = false;
  const allRows = sortedAccounts(current);
  const rows = filterProxyUrl
    ? allRows.filter(v => v.proxy.toLowerCase() === filterProxyUrl.toLowerCase())
    : allRows;
  const monitoredCount = allRows.filter(v => v.x && !v.x.paused && (v.x.on || v.x.active) && !v.x.lapsed && !v.x.error && v.a.enabled !== false).length;
  $('connection').textContent = `${s.enabled ? '已连接' : '自动检查已关闭'} · ${monitoredCount}/${allRows.length} 个账号监控中`;
  $('connection').title = `最近轮询：${date(current.lastPoll)}`;
  $('error').textContent = [current.error, current.usageError].filter(Boolean).join('\n');
  const signInUser = current.signIn?.expires > Date.now() ? current.signIn.user : '';
  const signature = JSON.stringify([s, current.accounts, current.usage, current.usageError, signInUser, current.proxies?.items, filterProxyUrl, pickingAccount?.user || '', [...updatingProxy]]);
  if (signature === rendered) return;
  rendered = signature;
  $('cards').replaceChildren();
  const groups = new Map();
  for (const v of rows) {
    if (!groups.has(v.rank)) {
      const group = el('section', null, 'account-group');
      const heading = el('h2', accountGroups[v.rank], 'account-group-heading');
      heading.id = `account-group-${v.rank}`;
      heading.dataset.rank = String(v.rank);
      heading.append(el('span', String(rows.filter(row => row.rank === v.rank).length), 'account-group-count'));
      group.setAttribute('aria-labelledby', heading.id);
      group.append(heading);
      $('cards').append(group);
      groups.set(v.rank, group);
    }
    const { x, user, key, expandKey, a, proxy } = v;
    const isPickingRow = pickingAccount?.user === user;
    const article = el('article', null, `account${isPickingRow ? ' picking-row' : ''}`), row = el('div', null, 'account-row');

    // Col 1: Account identity + meta
    const name = el('span', null, 'name'); name.title = accountTooltip(x);
    const team = user.match(/^(.*?) · (Team)$/i);
    const email = el('span', null, 'account-email'), address = team ? team[1] : user, at = address.lastIndexOf('@');
    if (at > 0) email.append(el('span', address.slice(0, at), 'account-local'), el('span', address.slice(at), 'account-domain'));
    else email.textContent = address;
    email.title = `点击复制账号：${address}\n${name.title}`;
    const identity = el('span', null, 'account-identity'); identity.append(email);
    email.addEventListener('click', async event => {
      if (event.button !== 0 || String(getSelection() || '').trim()) return;
      event.stopPropagation();
      const ok = await copyText(address);
      if (!ok) { $('error').textContent = `复制失败，请手动复制：${address}`; return; }
      email.classList.add('is-copied');
      let badge = identity.querySelector('.copy-badge');
      if (!badge) { badge = el('span', '已复制', 'copy-badge'); identity.append(badge); }
      clearTimeout(email._copyTimer);
      email._copyTimer = setTimeout(() => {
        email.classList.remove('is-copied');
        badge?.remove();
      }, 1400);
    });
    const meta = el('span', null, 'account-meta');
    if (team) meta.append(el('span', team[2], 'account-plan'));
    const editNote = el('button', '备注', 'account-note-edit');
    editNote.setAttribute('aria-label', `${user} · 编辑备注`);
    editNote.onclick = () => {
      const dialog = $('account-note-dialog');
      dialog.dataset.user = key;
      $('account-note-user').textContent = user;
      $('account-note-input').value = v.note || '';
      $('account-note-error').textContent = '';
      dialog.showModal();
    };
    meta.append(weeklyNote(user), editNote);
    name.append(identity, meta);
    if (v.note) {
      const noteEl = el('span', v.note, 'account-note');
      noteEl.title = v.note;
      name.append(noteEl);
    }

    // Col 2: Proxy cell
    const proxyCell = el('div', null, 'proxy-cell');
    const matched = findProxyItem(proxy);
    const savingProxy = updatingProxy.has(user);
    const isDirect = proxy.toLowerCase() === 'direct';
    const isBoundBad = Boolean(matched?.health && !matched.health.ok);
    const proxyBtnCls = [
      'proxy-btn',
      isPickingRow ? 'is-picking' : isBoundBad ? 'is-bound-bad' : isDirect ? 'is-direct' : proxy ? 'is-bound' : '',
    ].filter(Boolean).join(' ');
    const proxyBtn = el('button', null, proxyBtnCls);
    proxyBtn.type = 'button';
    proxyBtn.disabled = savingProxy;
    proxyBtn.setAttribute('aria-haspopup', 'menu');
    proxyBtn.setAttribute('aria-expanded', String(isPickingRow));
    proxyBtn.setAttribute('aria-label', `${user} · 指定代理`);
    const dotCls = isDirect ? 'idle' : matched ? (!matched.health ? 'idle' : matched.health.ok ? (matched.expiry?.expiringSoon ? 'warn' : 'ok') : 'bad') : proxy ? 'ok' : 'idle';
    const labelText = savingProxy ? '保存…' : isDirect ? '直连' : matched ? matched.name : proxy ? shortPort(proxy) : '默认';
    proxyBtn.append(el('i', null, `dot ${dotCls}`), el('span', labelText, 'proxy-btn-label'), el('span', '▾', 'proxy-btn-caret'));
    proxyBtn.title = [
      proxy ? `当前代理：${matched ? `${matched.name} (${proxy})` : proxy}` : `当前代理：跟随默认${current?.proxies?.providerProxy ? ` (${current.proxies.providerProxy})` : ''}`,
      matched?.health?.ok ? `出口 IP：${matched.health.ip} ${matched.health.loc} · ${matched.health.ms}ms` : matched?.health?.error ? `探活异常：${matched.health.error}` : '',
      '点击选择或从上方代理池指定',
    ].filter(Boolean).join('\n');
    proxyBtn.onclick = e => {
      e.stopPropagation();
      openProxyPicker(user, proxy, proxyBtn);
    };
    if (isPickingRow) pickingAccount.anchor = proxyBtn;
    proxyCell.append(proxyBtn);

    // Col 4: Probe status & actions
    const time = el('time', null, 'date check-time');
    if (v.at) {
      time.dateTime = v.at; time.title = date(v.at);
      time.append(el('span', new Date(v.at).toLocaleDateString('zh-CN', { timeZone: 'Asia/Shanghai' }), 'check-day'), el('span', new Date(v.at).toLocaleTimeString('zh-CN', { timeZone: 'Asia/Shanghai', hourCycle: 'h23' }), 'check-clock'));
    } else time.textContent = '—';

    const result = el('div', null, 'result'), status = el('div', null, 'status-copy'), actions = el('div', null, 'row-actions');
    result.title = a.guardPaused && a.pauseCategory === 'probe' ? probeTooltip(a) : v.reason || v.result;
    const [primary, detail] = v.result.split(' · ');
    status.append(el('span', primary, `status-main ${bad(primary) ? 'fail' : a.probeRunning ? 'pending' : /^探针通过/.test(primary) ? 'pass' : ''}`));
    if (detail) status.append(el('span', detail, 'status-detail'));
    if (a.probeResult) status.title = probeTooltip(a);

    const probe = el('button', '↻', 'probe-check');
    probe.title = '立即检查探针';
    probe.setAttribute('aria-label', `${user} · 立即检查探针`);
    const checking = !!(checkingProbes.has(key) || a.probeRunning);
    const isSigningOut = signingOut.has(key);
    probe.classList.toggle('checking', checking);
    probe.disabled = !!(checking || isSigningOut || a.guardPaused || a.pausePending || a.authRequired ||
      a.enabled === false || x.paused || !(x.on || x.active) || x.lapsed || x.error);
    probe.onclick = async () => {
      checkingProbes.add(key);
      probe.disabled = true;
      probe.classList.add('checking');
      let error = '';
      try { await api('probe/check', { user: key }); }
      catch (e) { error = e.message; }
      finally {
        checkingProbes.delete(key);
        rendered = '';
        await get();
        if (error) $('error').textContent = error;
      }
    };
    actions.append(probe);

    const { needsSignIn } = v;
    const downgradedPause = Boolean(a.guardPaused && a.pauseCategory === 'probe');
    if (needsSignIn || a.guardPaused || x.paused || !(x.on || x.active)) {
      const copyLink = needsSignIn && signInUser === key;
      const b = el('button', copyLink ? '复制链接' : needsSignIn ? '重新登录' : '恢复', needsSignIn ? 'resume sign-in' : downgradedPause ? 'resume is-muted' : 'resume');
      b.title = copyLink
        ? '复制刚打开的登录链接'
        : needsSignIn
          ? '在默认浏览器打开登录页面'
          : downgradedPause
            ? '注意：因降智异常暂停的账号直接恢复通常仍会降智，建议优先点右侧「退出静置」'
            : '重新启用此账号并恢复监控';
      b.disabled = isSigningOut;
      b.onclick = () => {
        b.disabled = true;
        if (copyLink) {
          api('account/signin/copy', { user: key }).then(() => {
            b.textContent = '已复制';
            setTimeout(() => { b.textContent = '复制链接'; }, 1600);
          }).catch(async error => {
            await get();
            $('error').textContent = error.message;
          }).finally(() => { b.disabled = false; });
        } else {
          action(() => needsSignIn ? api('account/signin', { user: key }) : api('account', { user: key, resume: true }))
            .finally(() => { if (b.isConnected) b.disabled = false; });
        }
      };
      actions.append(b);
    }

    if (v.canSignOut) {
      const out = el('button', isSigningOut ? '…' : downgradedPause ? '退出静置' : '退出', downgradedPause ? 'sign-out is-recommended' : 'sign-out');
      out.title = downgradedPause
        ? '推荐（终极秘籍）：先吊销 OAuth Token 全端退出登录，静置冷却后再挂干净出口重新登录才会真正恢复'
        : '退出登录：向 OpenAI 吊销该 Codex 账号的登录 Token';
      out.setAttribute('aria-label', `${user} · 退出登录`);
      out.disabled = !!(isSigningOut || checking);
      out.onclick = () => {
        const dialog = $('account-signout-dialog');
        dialog.dataset.user = key;
        $('account-signout-user').textContent = user;
        $('account-signout-error').textContent = '';
        $('account-signout-confirm').textContent = '确认退出';
        $('account-signout-confirm').disabled = false;
        $('account-signout-cancel').disabled = false;
        dialog.showModal();
        $('account-signout-cancel').focus();
      };
      actions.append(out);
    }

    result.append(status, actions);

    const list = el('div', null, 'probe-history');
    list.id = `probe-history-${encodeURIComponent(expandKey)}`;
    row.tabIndex = 0;
    row.setAttribute('role', 'button');
    row.setAttribute('aria-controls', list.id);
    row.setAttribute('aria-label', `${user} · 探针历史`);
    for (const record of a.probeHistory || []) {
      const item = el('div', null, 'probe-history-item');
      const timestamp = record.checkedAt || record.at;
      const title = el('time', date(timestamp));
      if (timestamp) title.dateTime = timestamp;
      const verdict = el('span', record.kind, bad(record.kind) ? 'fail' : record.kind === '探针通过' ? 'pass' : '');
      const detail = el('span', probeTooltip({ probeResult: record }), 'probe-history-detail');
      detail.title = [detail.textContent, record.reason].filter(Boolean).join('\n');
      item.append(title, verdict, detail);
      list.append(item);
    }
    if (!list.childElementCount) list.append(el('div', '暂无探针记录', 'empty'));
    const syncExpanded = () => {
      const open = expanded.has(expandKey);
      list.hidden = !open;
      article.classList.toggle('open', open);
      row.setAttribute('aria-expanded', String(open));
    };
    const toggle = () => {
      if (expanded.has(expandKey)) expanded.delete(expandKey);
      else expanded.add(expandKey);
      syncExpanded();
    };
    row.onclick = event => { if (!event.target.closest('button, .account-email') && !String(getSelection() || '').trim()) toggle(); };
    row.onkeydown = event => {
      if (event.target === row && ['Enter', ' '].includes(event.key)) {
        event.preventDefault();
        toggle();
      }
    };
    syncExpanded();
    row.append(name, proxyCell, usageMeters(user), result, time);
    article.append(row, list);
    groups.get(v.rank).append(article);
  }
  if (!rows.length) {
    $('cards').append(el('div', filterProxyUrl ? '当前筛选代理下暂无绑定账号，点击上方「筛选」标签清除筛选。' : '暂无 Codex 账号，新增账号后会自动显示。', 'empty'));
  }
}

let quickUsageTimer = null;
async function get() {
  if (loading) return;
  loading = true;
  const startedEpoch = mutationEpoch;
  try {
    const next = await api('state');
    if (startedEpoch !== mutationEpoch) return;
    current = next;
    render();
    if (next?.usage?.refreshing && !quickUsageTimer) {
      quickUsageTimer = setTimeout(() => {
        quickUsageTimer = null;
        if (!document.hidden) void get();
      }, 1200);
    }
  }
  catch (e) { $('connection').textContent = '连接失败'; $('enabled').disabled = true; $('error').textContent = e.message + '；请退出 NovaDesk 后重新打开。'; }
  finally { loading = false; }
}

function positionProxyPopover() {
  if (!pickingAccount?.anchor?.isConnected) return;
  const pop = $('proxy-popover');
  if (pop.hidden) return;
  const rect = pickingAccount.anchor.getBoundingClientRect();
  if (rect.bottom < 0 || rect.top > window.innerHeight) {
    pop.style.visibility = 'hidden';
    return;
  }
  pop.style.visibility = '';
  const popRect = pop.getBoundingClientRect();
  let left = rect.left;
  let top = rect.bottom + 4;
  if (left + popRect.width > window.innerWidth - 10) left = Math.max(10, window.innerWidth - popRect.width - 10);
  if (top + popRect.height > window.innerHeight - 10) top = Math.max(10, rect.top - popRect.height - 4);
  pop.style.left = `${Math.round(left)}px`;
  pop.style.top = `${Math.round(top)}px`;
}

document.addEventListener('click', e => {
  if (!pickingAccount) return;
  if (e.target.closest('#proxy-popover, #proxy-panel, .proxy-btn')) return;
  closeProxyPicker();
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && pickingAccount) closeProxyPicker();
});
window.addEventListener('resize', positionProxyPopover);
window.addEventListener('scroll', positionProxyPopover, true);

$('refresh').onclick = async () => {
  const btn = $('refresh');
  btn.disabled = true;
  btn.textContent = '刷新中…';
  try {
    const res = await api('tick', {});
    applyInstantProxyPatch(res);
    rendered = '';
    await get();
  } catch (e) {
    $('error').textContent = `刷新失败：${e.message}`;
  } finally {
    btn.disabled = false;
    btn.textContent = '刷新状态';
  }
};
$('enabled').onchange = () => action(() => api('enable', { enabled: $('enabled').checked }));
$('routing-filter').onchange = () => {
  const toggle = $('routing-filter');
  const enabled = toggle.checked;
  toggle.checked = current.state.routingFilter === true;
  toggle.disabled = true;
  void action(() => api('routing-filter', { enabled })).finally(() => { toggle.disabled = false; });
};

$('proxy-front-mode').onchange = async () => {
  const sel = $('proxy-front-mode');
  const mode = sel.value;
  if (!mode || mode === 'mixed') return;
  sel.disabled = true;
  try {
    const res = await api('proxies/front', { mode });
    applyInstantProxyPatch(res);
  } catch (err) {
    $('error').textContent = `切换前置失败：${err.message}`;
    proxyRendered = '';
    renderProxies();
  } finally {
    sel.disabled = false;
  }
};
$('proxy-sync-auto').onchange = async () => {
  const toggle = $('proxy-sync-auto');
  const enabled = toggle.checked;
  toggle.disabled = true;
  try {
    const res = await api('proxies/sync/auto', { enabled });
    applyInstantProxyPatch(res);
  } catch (err) {
    $('error').textContent = `切换定时同步失败：${err.message}`;
    proxyRendered = '';
    renderProxies();
  } finally {
    toggle.disabled = false;
  }
};
$('proxy-sync-tw').onclick = async () => {
  const btn = $('proxy-sync-tw');
  const prevLabel = current?.proxies?.subSync?.buttonLabel || '同步订阅';
  btn.disabled = true;
  btn.textContent = '同步中…';
  $('error').textContent = '';
  try {
    const res = await api('proxies/sync', {});
    applyInstantProxyPatch(res);
    const s = res?.sync;
    if (s?.reloadError) {
      $('error').textContent = `订阅已拉取（${s.okCount}/${s.totalCount}），但 Clash 热重载失败：${s.reloadError}`;
    } else if (s?.partial) {
      const failed = (s.sources || []).filter(x => !x.ok).map(x => `${x.label}(${x.error})`).join('；');
      $('error').textContent = `部分订阅同步成功（${s.okCount}/${s.totalCount}），失败项：${failed}`;
    }
  } catch (err) {
    $('error').textContent = `同步订阅失败：${err.message}`;
    proxyRendered = '';
    renderProxies();
  } finally {
    btn.disabled = false;
    btn.textContent = prevLabel;
  }
};
$('proxy-auto').onclick = async () => {
  const btn = $('proxy-auto');
  btn.disabled = true;
  btn.textContent = '分配中…';
  try {
    const res = await api('proxies/auto-assign', {});
    applyInstantProxyPatch(res);
    if (res.skippedOverflow > 0) {
      $('error').textContent = `已自动分配 ${res.assignedCount} 个账号；所有出口均已达到每口 3 个号上限，剩余 ${res.skippedOverflow} 个未分配，请先添加新代理。`;
    }
  } catch (err) {
    $('error').textContent = `自动分配失败：${err.message}`;
    proxyRendered = '';
    renderProxies();
  }
};
$('proxy-check').onclick = async () => {
  const btn = $('proxy-check');
  btn.disabled = true;
  btn.textContent = '测速中…';
  try {
    const res = await api('proxies/check', {});
    applyInstantProxyPatch(res);
  } catch (err) {
    $('error').textContent = `测速失败：${err.message}`;
  } finally {
    btn.disabled = false;
    btn.textContent = '手动测速';
  }
};
$('proxy-filter-chip').onclick = () => {
  filterProxyUrl = '';
  proxyRendered = '';
  rendered = '';
  renderProxies();
  render();
};
$('proxy-pick-cancel').onclick = closeProxyPicker;
let clashCatalog = null; // { profiles, nodes }
let clashRegionFilter = '';
const addingClashKeys = new Set();

function switchProxyAddTab(tab) {
  const isClash = tab !== 'manual';
  $('proxy-tab-clash').classList.toggle('is-active', isClash);
  $('proxy-tab-clash').setAttribute('aria-selected', String(isClash));
  $('proxy-tab-manual').classList.toggle('is-active', !isClash);
  $('proxy-tab-manual').setAttribute('aria-selected', String(!isClash));
  $('proxy-pane-clash').hidden = !isClash;
  $('proxy-pane-manual').hidden = isClash;
  if (!isClash) $('proxy-add-name').focus();
}

function renderClashNodePicker() {
  const listEl = $('clash-node-list');
  const pillsEl = $('clash-region-pills');
  const profSel = $('clash-profile-filter');
  if (!clashCatalog) {
    listEl.replaceChildren(el('div', '正在读取 Clash 订阅节点…', 'empty'));
    pillsEl.replaceChildren();
    return;
  }

  const prevProf = profSel.value;
  profSel.replaceChildren(el('option', `全部订阅 (${clashCatalog.nodes.length})`, ''));
  profSel.firstChild.value = '';
  for (const p of clashCatalog.profiles || []) {
    const opt = el('option', `${p.name} (${p.count}${p.daysLeft != null ? ` · 剩${p.daysLeft}天` : ''})`);
    opt.value = p.uid;
    profSel.append(opt);
  }
  if ([...profSel.options].some(o => o.value === prevProf)) profSel.value = prevProf;

  const selectedProf = profSel.value;
  const kw = String($('clash-node-search').value || '').trim().toLowerCase();
  const baseNodes = (clashCatalog.nodes || []).filter(n => !selectedProf || n.profileUid === selectedProf);

  const regionCounts = { '': baseNodes.length, TW: 0, US: 0, JP: 0, SG: 0, HK: 0, OTHER: 0 };
  for (const n of baseNodes) regionCounts[n.region] = (regionCounts[n.region] || 0) + 1;
  const regionDefs = [
    ['', '全部'],
    ['TW', '台湾'],
    ['US', '美国'],
    ['JP', '日本'],
    ['SG', '新加坡'],
    ['HK', '香港'],
    ['OTHER', '其他'],
  ];
  pillsEl.replaceChildren();
  for (const [code, label] of regionDefs) {
    if (code && !regionCounts[code]) continue;
    const pill = el('button', `${label} (${regionCounts[code] || 0})`, `region-pill${clashRegionFilter === code ? ' is-active' : ''}`);
    pill.type = 'button';
    pill.onclick = () => {
      clashRegionFilter = code;
      renderClashNodePicker();
    };
    pillsEl.append(pill);
  }

  const filtered = baseNodes.filter(n => {
    if (clashRegionFilter && n.region !== clashRegionFilter) return false;
    if (!kw) return true;
    return `${n.name} ${n.profileName} ${n.server} ${n.type}`.toLowerCase().includes(kw);
  });

  listEl.replaceChildren();
  if (!filtered.length) {
    listEl.append(el('div', '当前筛选条件下没有匹配节点，可清空搜索词或切换订阅。', 'empty'));
    return;
  }

  const limit = 120;
  const visible = filtered.slice(0, limit);
  for (const node of visible) {
    const row = el('div', null, 'clash-node-row');
    const info = el('div', null, 'clash-node-info');
    const top = el('div', null, 'clash-node-top');
    const regCls = node.region === 'TW' ? 'tw' : node.region === 'US' ? 'us' : '';
    top.append(
      el('span', node.region === 'OTHER' ? '其他' : node.region, `clash-node-badge ${regCls}`),
      el('span', node.name, 'clash-node-name')
    );
    const meta = [node.profileName, node.type.toUpperCase(), `${node.server}:${node.port}`].join(' · ');
    const metaEl = el('div', meta, 'clash-node-meta');
    metaEl.title = meta;
    info.append(top, metaEl);

    const isAdding = addingClashKeys.has(node.key);
    const addBtn = el(
      'button',
      isAdding ? '添加中…' : node.alreadyAdded ? (node.alreadyBuiltIn ? '已内置' : '已添加 ✓') : '+ 添加',
      `clash-node-add${node.alreadyAdded ? ' is-added' : ''}`
    );
    addBtn.type = 'button';
    addBtn.disabled = isAdding || node.alreadyAdded;
    addBtn.title = node.alreadyAdded
      ? '该节点已在代理池中'
      : `点击一键添加为「${node.suggestedName}」，自动分配空闲本地端口并热重载 Clash`;
    addBtn.onclick = async () => {
      addingClashKeys.add(node.key);
      $('proxy-clash-error').textContent = '';
      renderClashNodePicker();
      try {
        const res = await api('proxies/add-clash', {
          profileUid: node.profileUid,
          nodeName: node.name,
          displayName: node.suggestedName,
          useFront: Boolean(current?.proxies?.hasPoolDialer && $('clash-use-front').checked),
        });
        node.alreadyAdded = true;
        applyInstantProxyPatch(res);
      } catch (err) {
        $('proxy-clash-error').textContent = `添加失败：${err.message}`;
      } finally {
        addingClashKeys.delete(node.key);
        renderClashNodePicker();
      }
    };
    row.append(info, addBtn);
    listEl.append(row);
  }
  if (filtered.length > limit) {
    listEl.append(el('div', `仅展示前 ${limit} 个节点（共 ${filtered.length} 个），请输入关键词进一步筛选。`, 'empty'));
  }
}

async function loadClashCatalog() {
  clashCatalog = null;
  $('proxy-clash-error').textContent = '';
  renderClashNodePicker();
  try {
    const res = await api('proxies/clash-nodes');
    clashCatalog = { profiles: res.profiles || [], nodes: res.nodes || [] };
    renderClashNodePicker();
  } catch (err) {
    $('proxy-clash-error').textContent = `读取 Clash 订阅失败：${err.message}`;
    $('clash-node-list').replaceChildren(el('div', '读取失败，可点击「刷新节点列表」或切换「手动填地址」。', 'empty'));
  }
}

$('proxy-tab-clash').onclick = () => switchProxyAddTab('clash');
$('proxy-tab-manual').onclick = () => switchProxyAddTab('manual');
$('clash-profile-filter').onchange = renderClashNodePicker;
$('clash-node-search').oninput = renderClashNodePicker;
$('proxy-clash-refresh').onclick = () => void loadClashCatalog();
$('proxy-clash-close').onclick = () => $('proxy-add-dialog').close();

function openProbeHelpDialog() {
  const cfg = current?.probeConfig || {};
  const model = cfg.model || 'codex/gpt-6.1-sol';
  const answer = cfg.answer || '高市早苗';
  const intervalMin = Number(cfg.intervalMinutes || 5);
  const maxPer = Number(current?.proxies?.maxPerProxy || 3);
  const promptShort = String(cfg.prompt || '日本现任首相是谁？').replace(/不要联网[，,、\s]*不要调用工具[。.\s]*/g, '').replace(/只回答姓名[。.\s]*/g, '').replace(/\s+/g, ' ').trim() || '日本现任首相是谁？';

  const body = $('probe-help-body');
  body.replaceChildren();

  const addTextItem = (title, parts, highlight = false) => {
    const item = el('div', null, `help-item${highlight ? ' is-highlight' : ''}`);
    item.append(el('h3', title));
    const p = el('p');
    for (const part of parts) {
      if (typeof part === 'string') p.append(document.createTextNode(part));
      else p.append(el('b', part.b));
    }
    item.append(p);
    body.append(item);
  };

  addTextItem('1. 怎么查出账号有没有变傻（降智）？', [
    '办法很简单：关掉联网，给账号出一道近期时事小题（当前问：',
    { b: `「${promptShort}」` },
    `，用的模型是 ${model}）。正常的满血模型会答出 `,
    { b: `「${answer}」` },
    '；如果账号被偷偷降智换成老模型，就会答出以前的旧答案（比如「石破茂」），一眼抓出来。',
  ]);

  addTextItem(`2. 多久查一次？会不会偷跑额度？`, [
    { b: '不用的时候完全歇着，绝不在后台乱烧额度。' },
    '只有你真正发消息干活时才会先查一下；测通过之后 ',
    { b: `${intervalMin} 分钟内不用重复查` },
    '（时间可在「⚙ 设置」里改），一直干活就每 ',
    `${intervalMin} 分钟复查一次；平时也可以随时点每行右边的 ↻ 手动测一下。`,
  ]);

  addTextItem('3. 怎么帮你拦住降智号的？', [
    '每次提问发出去之前，网关会先问本插件「这个号现在聪明不聪明」。聪明就直接放行；如果查出变傻或已暂停，插件会',
    { b: '当场拦住这次提问，让网关自动换池子里下一个好号来回答' },
    '，不让傻模型把你的活干砸。',
  ]);

  addTextItem('4. 查出降智怎么处理？降智了怎么救？（终极秘籍）', [
    '只要答错一次，插件就会',
    { b: '立刻自动暂停这个号' },
    '。实测光点「恢复」、换代理或者折腾别的通道都不会好——',
    { b: '唯一靠谱的救法是点「退出静置」把所有端上的登录全退干净，彻底晾着静置冷却一段时间' },
    `，之后换一个干净人少的出口重新登录，点 ↻ 测通过后再用。`,
  ], true);

  addTextItem('5. 网络卡顿或代理掉线会误暂停账号吗？', [
    { b: '不会！' },
    '纯粹连不上或超时不会暂停账号：单个号连不上只会先歇 ',
    { b: '15 秒' },
    ' 并自动换别的号顶上；如果 1 分钟内有 2 个以上号都连不上（说明你本地网络或总代理断了），会暂停尝试 ',
    { b: '1 分钟' },
    '，网好了自动恢复，不用管它。',
  ]);

  const expItem = el('div', null, 'help-item is-highlight');
  expItem.append(el('h3', '6. 平时怎么养号才能一直不降智？（实测经验）'));
  const ul = el('ul');
  const tips = [
    [{ b: `一个出口最多绑 ${maxPer} 个号` }, '：千万别让十几个号全挤在「默认」同一个 IP 上，最容易互相连坐降智。'],
    [{ b: '优先选干净的真家宽 / 原生住宅' }, '：优先台湾家宽，其次美国原生住宅；尽量避开多人拼车、风控高的普通机房节点。'],
    [{ b: '点「+ 添加代理」就能从 Clash 订阅直接点选' }, '：自动开独立端口，和你平时上网挂梯子的规则互不打架。'],
    [{ b: '只用官方原生 Codex 就行' }, '：实测切其他第三方转译或共享通道一样会降智，反倒毛病更多。'],
  ];
  for (const parts of tips) {
    const li = el('li');
    for (const part of parts) {
      if (typeof part === 'string') li.append(document.createTextNode(part));
      else li.append(el('b', part.b));
    }
    ul.append(li);
  }
  expItem.append(ul);
  body.append(expItem);

  $('probe-help-dialog').showModal();
}

function openTimelineDialog() {
  const maxPer = Number(current?.proxies?.maxPerProxy || 3);
  const body = $('timeline-body');
  body.replaceChildren();

  const origin = el('div', null, 'help-item is-highlight');
  origin.append(el('h3', '缘起：为什么要自己做这个插件？'));
  const originP = el('p');
  originP.append(
    document.createTextNode('平时重度写代码跑长任务，单号额度根本不够烧，于是陆续配置了一批 '),
    el('b', '个人 / 团队 Codex 订阅账号'),
    document.createTextNode('，全部叠进 NovaDesk 网关轮流接力，凑成一个不断电的多号池。但号一叠多，干活时就明显感觉模型突然变敷衍、答非所问、越改越糊；装社区监测工具又难用老挂，一查才发现'),
    el('b', '明明好几天没用、额度刚恢复的号居然也已经降智了'),
    document.createTextNode('——与其在桌面多装一堆外挂，干脆直接给 NovaDesk 写了这个内置插件，边踩坑边打磨到了今天。')
  );
  origin.append(originP);
  body.append(origin);

  const tl = el('div', null, 'help-timeline');
  const milestones = [
    {
      tag: '11/09 ~ 11/11 · 缘起：多号叠加踩出降智',
      title: '多号叠进 NovaDesk 拼额度 → 干活变傻、第三方监测太难用',
      pit: '为了凑足长程任务额度，把多个 Codex 订阅号全叠进 NovaDesk 共用同一默认代理；结果很快感觉模型变傻，试装社区监测工作台不仅记录老挂，还发现连 7 天没用刚回额度的号都降智了。',
      fix: '放弃难用的外部监测工作台，决定直接在 NovaDesk 内部自己做一套轻量自动检测。',
    },
    {
      tag: '11/12 · 插件正式诞生',
      title: '写下第一版「额度恢复检查」插件，集成进 NovaDesk',
      pit: '不想桌面再多开一堆软件，且一开始设了账号用量上限后，撞上限的号还容易被误判成异常。',
      fix: '直接做成 NovaDesk 本地插件：最初按每 5 小时回额度自动查降智，明确「达到自定义用量上限直接跳过、绝不判降智、绝不乱改原设置」。',
    },
    {
      tag: '11/15 ~ 11/16 · 换省额探针 + 治卡死与不换号',
      title: '改用固定时效题提问前验真，修掉 81 秒卡死与 503 不换号',
      pit: '换上极省额度的固定时效题探针后，先撞上单条任务依次等 4 个号各超时 20 秒卡满 81 秒、断网被误当降智连环暂停、超时还残留旧“回答正确”；隔天又撞上首号达上限/探针慢直接 503 不切下一号。',
      fix: '开测先清旧答案；把网络卡顿、达上限和真降智彻底拆开（断网绝不暂停号，单号只歇 15 秒、≥2 号同断网停 1 分钟，达上限/单号超时自动换下一好号）；加上 25 秒总等待上限。',
    },
    {
      tag: '11/19 ~ 11/21 · 实战立功 + 防丢防串口',
      title: '晚间 25 分钟连拦 5 个降智号 + 修复插件误删与抢端口',
      pit: '晚间高频跑长任务时，25 分钟内连续 5 个号答出旧答案「石破茂」；没两天又遇到插件指向自身目录被依赖整理误删，以及临时命令行实例抢端口导致全池 503。',
      fix: '实锤固定时效题探针能第一时间拦住傻号不污染长任务；改为独立本地目录并固定复用默认端口，再也不丢不串口。',
    },
    {
      tag: '11/28 ~ 11/30 · 摸出唯一救号秘籍',
      title: '上线「路由前筛选」与「一键退出 + 重登自动勾回」',
      pit: '反复实测确认：已降智的号光靠「停用/暂停」晾着压根不会好，再开照样变傻或撞 401。',
      fix: '加上「路由前筛选」提前跳过掉线/暂停号，打通「一键退出」清掉服务端登录、重登同号自动勾回。确立唯一有效的救号秘籍：必须全端退出静置冷却后再重登。',
    },
    {
      tag: '12/01 ~ 12/03 · 试水换通道全部证伪',
      title: '折腾 BPS / SIWC 其他通道想绕开降智 → 全翻车',
      pit: '试了社区热门的 BPS（Excel 通道）和 SIWC（共享通道），结果同号切过去照样降智，还凭空多出历史截图 400、孤立项 400、多智能体压缩 400 和 ~10 天提前掉登 401。',
      fix: '12/04 果断做减法：把 BPS / SIWC 全部清理干净，只留官方原生 Codex 一条清爽主路。',
    },
    {
      tag: '12/04 · 核心转折：告别多号挤单口',
      title: '拆出多出口独立代理池，硬控每口 ≤ 3 号',
      pit: '抓到连坐根因：哪怕主出口是干净家宽，十几个号全挤在同一个「默认代理」IP 轮流跑照样隔几天降智；且不少标着“静态住宅”的便宜节点实测其实是高风控机房/VPN 段。',
      fix: `给每个出口开独立 Clash 监听端口（与日常分流规则零冲突），只留 0 风险真家宽 / 原生住宅，硬控每口最多 ${maxPer} 个号，并把保存与首屏刷新优化到毫秒级。`,
    },
    {
      tag: '12/11 ~ 12/14 · 稳住掉线 → 连续 0 降智定型',
      title: '治好拼车掉线 + 连续 10 天全池 0 降智 → 升级通用「防降智助手」',
      good: true,
      fix: `主力迁独享家宽并加上每 30 分钟无感定时同步（无变不重载零断流）；拆口隔离后实测连续 10 天全池零降智！正式更名「防降智助手」，把个人配置解耦成外部文件变成人人可用的通用插件，补齐 Clash 全订阅一键点选、可视化设置和 3 步新手引导。`,
    },
  ];
  for (const m of milestones) {
    const step = el('div', null, `help-tl-step${m.good ? ' is-good' : ''}`);
    const head = el('div', null, 'help-tl-head');
    head.append(el('span', m.tag, 'help-tl-tag'), el('span', m.title));
    step.append(head);
    if (m.pit) {
      const pPit = el('div', null, 'help-tl-line');
      pPit.append(el('span', '踩坑：', 'tl-bad'), document.createTextNode(m.pit));
      step.append(pPit);
    }
    const pFix = el('div', null, 'help-tl-line');
    pFix.append(el('span', m.good ? '成果：' : '处理：', 'tl-fix'), document.createTextNode(m.fix));
    step.append(pFix);
    tl.append(step);
  }
  body.append(tl);
  $('timeline-dialog').showModal();
}

async function openSettingsDialog() {
  const dialog = $('settings-dialog');
  $('settings-error').textContent = '';
  $('settings-save').disabled = true;
  dialog.showModal();
  try {
    const res = await api('settings');
    const s = res.settings || {};
    const opts = res.options || {};
    $('set-max-per-proxy').value = String(s.maxPerProxy || 3);
    $('set-probe-interval').value = String(s.probe?.intervalMinutes || 5);
    $('set-probe-model').value = s.probe?.model || 'codex/gpt-6.1-sol';
    $('set-probe-prompt').value = s.probe?.prompt || '';
    $('set-probe-answer').value = s.probe?.answer || '';

    const dialerSel = $('set-pool-dialer');
    dialerSel.replaceChildren(el('option', '无（节点直出）'));
    dialerSel.firstChild.value = '';
    const dialers = opts.dialers || [];
    if (s.poolDialer && !dialers.some(d => d.name === s.poolDialer)) {
      dialers.unshift({ name: s.poolDialer, type: '当前配置', isGroup: true });
    }
    for (const d of dialers) {
      const opt = el('option', `${d.name} (${d.type})`);
      opt.value = d.name;
      dialerSel.append(opt);
    }
    dialerSel.value = s.poolDialer || '';

    const relayEnabled = !!s.relay?.enabled;
    $('set-relay-enabled').checked = relayEnabled;
    $('set-relay-fields').hidden = !relayEnabled;
    const provSel = $('set-relay-provider');
    provSel.replaceChildren(el('option', '请选择供应商…'));
    provSel.firstChild.value = '';
    const providers = opts.providers || [];
    if (s.relay?.provider && !providers.some(p => p.id === s.relay.provider)) {
      providers.unshift({ id: s.relay.provider, name: s.relay.provider, active: false });
    }
    for (const p of providers) {
      const opt = el('option', `${p.name} (${p.id})${p.active ? '' : ' · 未启用'}`);
      opt.value = p.id;
      provSel.append(opt);
    }
    provSel.value = s.relay?.provider || '';
    $('set-relay-model').value = s.relay?.model || 'gpt-6.1-sol';
    $('set-relay-title').value = s.relay?.title || '';

    const syncSec = $('set-sync-section');
    if (s.subscriptionSync?.configured) {
      syncSec.hidden = false;
      $('set-sync-interval').value = String(s.subscriptionSync.intervalMinutes || 30);
      $('set-sync-note').textContent = `当前已配置「${s.subscriptionSync.summaryLabel}」共 ${s.subscriptionSync.sourceCount} 个同步源，仅节点参数变化时热重载 Clash。`;
    } else {
      syncSec.hidden = true;
    }
    $('settings-save').disabled = false;
  } catch (err) {
    $('settings-error').textContent = `读取设置失败：${err.message}`;
  }
}

function openProxyAddDialog(initialTab = 'clash') {
  closeProxyPicker();
  $('proxy-add-name').value = '';
  $('proxy-add-url').value = '';
  $('proxy-add-note').value = '';
  $('proxy-add-error').textContent = '';
  $('clash-node-search').value = '';
  clashRegionFilter = '';
  const frontCheckWrap = $('clash-front-check-wrap');
  if (frontCheckWrap) frontCheckWrap.hidden = !current?.proxies?.hasPoolDialer;
  switchProxyAddTab(initialTab);
  $('proxy-add-dialog').showModal();
  if (initialTab === 'clash') void loadClashCatalog();
}

$('probe-help-btn').onclick = openProbeHelpDialog;
$('probe-help-close').onclick = () => $('probe-help-dialog').close();
$('probe-help-timeline').onclick = () => {
  $('probe-help-dialog').close();
  openTimelineDialog();
};
$('probe-help-settings').onclick = () => {
  $('probe-help-dialog').close();
  void openSettingsDialog();
};

$('timeline-btn').onclick = openTimelineDialog;
$('timeline-close').onclick = () => $('timeline-dialog').close();
$('timeline-to-help').onclick = () => {
  $('timeline-dialog').close();
  openProbeHelpDialog();
};

$('settings-btn').onclick = () => void openSettingsDialog();
$('settings-cancel').onclick = () => $('settings-dialog').close();
$('set-relay-enabled').onchange = () => {
  $('set-relay-fields').hidden = !$('set-relay-enabled').checked;
};
$('settings-save').onclick = async () => {
  const save = $('settings-save');
  save.disabled = true;
  $('settings-error').textContent = '';
  try {
    const relayEnabled = $('set-relay-enabled').checked;
    const relayProvider = $('set-relay-provider').value;
    if (relayEnabled && !relayProvider) throw Error('启用中转探针时请选择一个 NovaDesk 供应商');
    const payload = {
      maxPerProxy: Number($('set-max-per-proxy').value || 3),
      probe: {
        intervalMinutes: Number($('set-probe-interval').value || 5),
        model: $('set-probe-model').value,
        prompt: $('set-probe-prompt').value,
        answer: $('set-probe-answer').value,
      },
      poolDialer: $('set-pool-dialer').value,
      relay: {
        enabled: relayEnabled,
        provider: relayProvider,
        model: $('set-relay-model').value,
        title: $('set-relay-title').value,
      },
    };
    if (!$('set-sync-section').hidden) {
      payload.subscriptionSync = { intervalMinutes: Number($('set-sync-interval').value || 30) };
    }
    const res = await api('settings', payload);
    if (current) {
      if (res.relay) current.relay = res.relay;
      if (res.proxies) current.proxies = res.proxies;
      if (res.probeConfig) current.probeConfig = res.probeConfig;
    }
    $('settings-dialog').close();
    mutationEpoch++;
    relayRendered = '';
    proxyRendered = '';
    rendered = '';
    render();
  } catch (err) {
    $('settings-error').textContent = err.message;
  } finally {
    save.disabled = false;
  }
};

$('proxy-add').onclick = () => openProxyAddDialog('clash');
$('proxy-add-cancel').onclick = () => $('proxy-add-dialog').close();
$('proxy-add-save').onclick = async () => {
  const save = $('proxy-add-save');
  save.disabled = true;
  $('proxy-add-error').textContent = '';
  try {
    const res = await api('proxies/add', {
      name: $('proxy-add-name').value,
      url: $('proxy-add-url').value,
      note: $('proxy-add-note').value,
    });
    $('proxy-add-dialog').close();
    applyInstantProxyPatch(res);
  } catch (err) {
    $('proxy-add-error').textContent = err.message;
  } finally {
    save.disabled = false;
  }
};

$('account-custom-proxy-cancel').onclick = () => $('account-custom-proxy-dialog').close();
$('account-custom-proxy-save').onclick = async () => {
  const dialog = $('account-custom-proxy-dialog'), save = $('account-custom-proxy-save');
  save.disabled = true;
  $('account-custom-proxy-error').textContent = '';
  try {
    const res = await api('account/proxy', {
      user: dialog.dataset.user,
      proxy: $('account-custom-proxy-input').value,
    });
    dialog.close();
    applyInstantProxyPatch(res);
  } catch (err) {
    $('account-custom-proxy-error').textContent = err.message;
  } finally {
    save.disabled = false;
  }
};

$('account-note-cancel').onclick = () => $('account-note-dialog').close();
$('account-signout-cancel').onclick = () => {
  if (!$('account-signout-cancel').disabled) $('account-signout-dialog').close();
};
$('account-signout-dialog').addEventListener('cancel', event => {
  if ($('account-signout-confirm').disabled) event.preventDefault();
});
$('account-signout-confirm').onclick = async () => {
  const dialog = $('account-signout-dialog'), confirm = $('account-signout-confirm'), cancel = $('account-signout-cancel');
  const user = dialog.dataset.user;
  if (!user || signingOut.has(user)) return;
  signingOut.add(user);
  confirm.disabled = true;
  cancel.disabled = true;
  confirm.textContent = '退出中…';
  $('account-signout-error').textContent = '';
  try {
    await api('account/signout', { user });
    signingOut.delete(user);
    dialog.close();
    rendered = '';
    await get();
  } catch (error) {
    signingOut.delete(user);
    $('account-signout-error').textContent = error.message;
    rendered = '';
    await get();
  } finally {
    signingOut.delete(user);
    confirm.disabled = false;
    cancel.disabled = false;
    confirm.textContent = '确认退出';
  }
};
$('account-note-save').onclick = async () => {
  const dialog = $('account-note-dialog'), save = $('account-note-save');
  save.disabled = true;
  $('account-note-error').textContent = '';
  try {
    await api('account', { user: dialog.dataset.user, note: $('account-note-input').value });
    dialog.close();
    rendered = '';
    await get();
  } catch (error) {
    $('account-note-error').textContent = error.message;
  } finally {
    save.disabled = false;
  }
};

get();
setInterval(() => { if (!document.hidden) get(); }, 5000);
setInterval(updateCountdowns, 30_000);

if ($('relay-bypass')) $('relay-bypass').onchange = () => action(() => api('relay/bypass', { bypass: $('relay-bypass').checked }));
if ($('relay-enabled')) $('relay-enabled').onchange = () => action(() => api('relay/enable', { enabled: $('relay-enabled').checked }));
if ($('relay-turn-switch')) $('relay-turn-switch').onchange = () => action(() => api('relay/turn-switch', { enabled: $('relay-turn-switch').checked }));
if ($('relay-check')) $('relay-check').onclick = () => action(() => api('relay/check', {}));
