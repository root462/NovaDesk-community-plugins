import { networkError } from './network.mjs';
export const SUPPORTED_AGENTS = new Set(['codex']);
export const DEFAULT_PROBE = Object.freeze({
  intervalMs: 5 * 60_000,
  idleMs: 15 * 60_000,
  model: 'codex/gpt-6.1-sol',
  prompt: '不要联网，不要调用工具。\n日本现任首相是谁？\n只回答姓名。',
  answer: '高市早苗',
});
export const PROBE = { ...DEFAULT_PROBE };
export function configureProbe(cfg = {}) {
  if (!cfg || typeof cfg !== 'object') return PROBE;
  const intervalMs = Number(cfg.intervalMs);
  if (Number.isFinite(intervalMs) && intervalMs >= 60_000 && intervalMs <= 120 * 60_000) PROBE.intervalMs = Math.round(intervalMs);
  const idleMs = Number(cfg.idleMs);
  if (Number.isFinite(idleMs) && idleMs >= 60_000 && idleMs <= 240 * 60_000) PROBE.idleMs = Math.round(idleMs);
  const model = String(cfg.model || '').trim();
  if (model) PROBE.model = model;
  const prompt = String(cfg.prompt || '').trim();
  if (prompt) PROBE.prompt = prompt;
  const answer = String(cfg.answer || '').trim();
  if (answer) PROBE.answer = answer;
  return PROBE;
}
export function accountKey(agent, user) {
  return String(user || '');
}
export function parseAccountKey(key) {
  return { agent: 'codex', user: String(key || '') };
}
export function probeModelFor() {
  return PROBE.model;
}
export function baseEmail(user) {
  return String(user || '').trim().toLowerCase().split(' · ')[0];
}
export function findCard(cards, key) {
  const { user } = parseAccountKey(key);
  const norm = String(user || '').trim().toLowerCase();
  return cards.find(c => c.provider === 'codex' && String(c.user || '').trim().toLowerCase() === norm);
}
const probeHistoryLimit = 10;
const time = value => { const t = Date.parse(value); return Number.isFinite(t) ? t : 0; };
export const live = a => SUPPORTED_AGENTS.has(a.agent) && !a.paused && !!(a.on || a.active) && !a.lapsed && !a.error;
export function capHold(card, account, now) {
  if (!card || !account) return null;
  const holds = [];
  for (const w of card.windows || []) {
    if (w.unlimited || w.text) continue;
    const reset = time(w.resetsAt);
    if (reset && reset <= now) continue;
    const name = (w.name || '').trim().toLowerCase();
    if (Number(w.used) >= 100 || w.remaining === 0) {
      holds.push({ reason: `${w.name} 额度已用完，本次跳过检查`, until: reset });
      continue;
    }
    const cap = Number(account.windowCaps?.[name] || account.usageCap || 0);
    const amount = Number(account.windowAmounts?.[name] || 0);
    if (amount > 0 && Number(w.limit) > 0) {
      if (Number(w.amount) >= amount) holds.push({ reason: `${w.name} 已用 ${w.amount} ${w.unit || ''}，达到你设的 ${amount} 上限`, until: reset });
    } else if (cap > 0 && cap < 100 && Number(w.used) >= cap) holds.push({ reason: `${w.name} 已用 ${w.used}%，达到你设的 ${cap}% 上限`, until: reset });
  }
  if (!holds.length) return null;
  return { reason: holds.map(h => h.reason).join('；'), until: holds.every(h => h.until) ? Math.max(...holds.map(h => h.until)) : now + PROBE.intervalMs };
}
export function probeHttpError(status, body) {
  const reason = ('HTTP ' + status + ': ' + body).slice(0, 450);
  if (/usage cap reached|spend cap reached|rate_limit_exceeded|usage_limit_reached|usage limit has been reached|(?:reached|hit) (?:its|their|your) .{0,40}usage limit|past (?:its|their) .{0,40}cap|held at .{0,40}cap|X-NovaDesk-Account:[\s\S]*(?:rests until|usage limit reached|set (?:in novadesk )?not to spend its credits)/i.test(body)) return { kind: 'cap', reason };
  if (status === 401 || /invalidated oauth token|token.{0,30}(?:expired|revoked)|login.{0,20}expired/i.test(body)) return { kind: 'auth', reason };
  if ([403, 404].includes(status) || /unauthorized|unknown model|requests at once is its limit, and (?:its queue is full|this one waited [\d.]+s for a free slot)/i.test(body))
    return { kind: 'infrastructure', reason };
  if (networkError(body)) return { kind: 'network', reason };
  return { kind: status === 429 || status === 499 || status >= 500 ? 'transport' : 'infrastructure', reason };
}
export function classifyProbe(result) {
  if (result?.kind === 'cap') return { kind: 'skip', reason: result.reason || '达到用量上限，本次跳过探针' };
  if (result?.kind === 'auth') return { kind: 'auth', reason: result.reason || '探针账号授权失效' };
  if (result?.kind === 'network' || result?.kind === 'transport' && networkError(result.reason)) return { kind: 'network', reason: result.reason || '探针网络连接失败' };
  if (result?.kind === 'transport') return { kind: 'failure', reason: result.reason || '探针连接或检测失败' };
  if (result?.kind === 'infrastructure') return { kind: 'infrastructure', reason: result.reason || '探针服务暂不可用' };
  if (!result?.account || result.account !== result.requestedAccount) return { kind: 'infrastructure', reason: '探针实际账号未确认或与固定账号不一致，本次不判定' };
  const answer = String(result?.answer || '').replace(/[\s，。、“”‘’：:！？!?.,]/g, '');
  return answer === PROBE.answer
    ? { kind: 'pass', reason: `探针回答正确：${PROBE.answer}` }
    : { kind: 'anomaly', reason: `探针回答异常：${String(result?.answer || '空回答').slice(0, 120)}` };
}
export class Guard {
  constructor(state, deps) {
    this.state = state; this.deps = deps; this.busy = false; this.cards = []; this.accounts = []; this.error = ''; this.lastPoll = ''; this.probePromises = new Map();
    state.schema ??= 1; state.enabled ??= true; state.accounts ??= {};
    if (state.schema < 2) {
      const previousProbes = [...(state.probeHistory || []), ...(state.history || []).filter(h => h.probe || h.probeId || /^探针/.test(h.kind || ''))]
        .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
      for (const [user, a] of Object.entries(state.accounts)) {
        a.probeResult ??= previousProbes.find(h => h.user === user);
        const probePause = a.pauseEvidence?.probe || a.pauseCategory === 'probe' ||
          (a.pauseCategory === 'connection' && /^探针/.test(a.reason || ''));
        if (!probePause) {
          if (a.guardPaused) a.status = '已暂停';
          a.pausePending = false;
          delete a.pauseCategory;
          delete a.pauseEvidence;
          delete a.reason;
        }
        for (const key of ['pending', 'lastKey', 'resetAt', 'skipUntil', 'failures', 'jobId', 'checkedAt', 'requestedModel', 'prediction', 'predictionName', 'queueTimeout'])
          delete a[key];
        if (!a.guardPaused && !a.pausePending && !a.authRequired) delete a.status;
      }
      state.schema = 2;
    }
    delete state.history;
    delete state.probeHistory;
    for (const a of Object.values(state.accounts)) if (a.probeRunning) {
      a.probeRunning = false; a.probeDue = 0;
      a.probeAt = Math.max(Number(a.probeAt || 0), Number(a.probeAttemptAt || deps.now()));
      a.probeStatus = '上次探针中断，等待下次检查';
      a.probePassedAt = 0;
      a.probeResult = { at: new Date(a.probeAt).toISOString(), checkedAt: new Date(a.probeAttemptAt || a.probeAt).toISOString(), kind: a.probeStatus, requestedModel: PROBE.model, probeEffort: 'low', probeAnswer: '', probe: true };
    }
    for (const a of Object.values(state.accounts)) {
      if (a.guardPaused || a.pausePending || a.authRequired) a.probePassedAt = 0;
      if (!a.probeRunning && a.probeStatus === '探针检测中' && a.pauseCategory === 'connection' && /探针/.test(a.reason || '')) {
        const kind = networkError(a.reason) ? '网络连接失败' : '连接或检测失败';
        a.probeStatus = kind;
        a.probeResult = { at: a.updatedAt || new Date(a.probeAt || deps.now()).toISOString(), checkedAt: new Date(a.probeAttemptAt || a.probeAt || deps.now()).toISOString(), kind, reason: a.reason, requestedModel: PROBE.model, probeEffort: 'low', probeAnswer: '', probe: true, network: kind === '网络连接失败' };
      }
      if (!a.probeHistory && a.probeResult?.kind && !/中断|检测中|跳过/.test(a.probeResult.kind)) {
        a.probeHistory = [a.probeResult];
      }
    }
  }
  account(user) { return this.state.accounts[user] ??= { enabled: true }; }
  async save() { await this.deps.save(this.state); }
  async updateProbeActivity(now) {
    if (!this.deps.activity) return;
    const activity = await this.deps.activity(now);
    for (const account of this.accounts.filter(live)) {
      const key = accountKey(account.agent, account.user);
      const at = Number(activity?.[key] || 0);
      const a = this.account(key);
      a.activityAt = at;
      if (!at) { if (!a.probeRunning) a.probeDue = 0; continue; }
      if (now - at > PROBE.idleMs || a.guardPaused || a.authRequired || a.enabled === false) {
        if (!a.probeRunning) a.probeDue = 0;
        continue;
      }
      const last = Number(a.probeAt || 0);
      if (!a.probeRunning && !a.probeDue && (!last || now - last >= PROBE.intervalMs)) a.probeDue = now;
    }
  }
  async probe(user, manual = false) {
    if (this.probePromises.has(user)) return this.probePromises.get(user);
    const promise = this.runProbe(user, manual); this.probePromises.set(user, promise);
    try { return await promise; } finally { this.probePromises.delete(user); }
  }
  async runProbe(user, manual) {
    const a = this.account(user), now = this.deps.now();
    const model = probeModelFor(user);
    const native = this.accounts.find(x => accountKey(x.agent, x.user) === user);
    const autoBlocked = !manual && (!this.state.enabled || now - Number(a.activityAt || 0) > PROBE.idleMs);
    if (autoBlocked || !this.deps.probe || !native || !live(native) || a.enabled === false || a.probeRunning || a.guardPaused || a.pausePending || a.authRequired || now < Number(a.probeRetryAt || 0)) return;
    const card = findCard(this.cards, user);
    if (!card || card.error) { a.probeStatus = '等待读取额度'; return; }
    const hold = capHold(card, native, now);
    if (hold) {
      a.probeDue = 0; a.probeAt = now; a.probeRetryAt = hold.until || now + PROBE.intervalMs;
      await this.probeNote(user, '探针跳过', hold.reason, { checkedAt: new Date(now).toISOString(), requestedModel: model, probeRoute: 'codex', probe: true }); return;
    }
    a.probeRunning = true; a.probePassedAt = 0; a.probeStatus = '探针检测中'; a.probeDue = 0; a.probeAttemptAt = now;
    a.probeResult = { at: new Date(now).toISOString(), checkedAt: new Date(now).toISOString(), kind: a.probeStatus, requestedModel: model, probeRoute: 'codex', probeEffort: 'low', probeAnswer: '', probe: true };
    await this.save();
    try {
      const result = await this.deps.probe(user);
      a.probeAt = this.deps.now(); a.probeRunning = false;
      const verdict = classifyProbe(result);
      a.probePassedAt = verdict.kind === 'pass' ? a.probeAt : 0;
      const evidence = { checkedAt: new Date(now).toISOString(), requestedModel: model, probeRoute: 'codex', probeEffort: 'low', probeAnswer: String(result?.answer || '').slice(0, 120), actualAccount: result?.account || '', responseId: result?.responseId || '', probeId: `probe-${user}-${now}`, probe: true };
      if (verdict.kind === 'network') { await this.probeNetworkFailure(user, verdict.reason, evidence); return; }
      await this.probeNote(user, { skip: '探针跳过', auth: '需要重新登录', infrastructure: '探针未确认', failure: '连接或检测失败', anomaly: '探针异常', pass: '探针通过' }[verdict.kind], verdict.reason, evidence, true);
      if (verdict.kind === 'skip') { a.probeRetryAt = a.probeAt + PROBE.intervalMs; return; }
      if (verdict.kind === 'auth') { a.authRequired = true; a.lapsedSeen = native.seen || a.lapsedSeen || ''; a.status = '需要重新登录'; await this.save(); return; }
      if (verdict.kind === 'infrastructure') return;
      if (verdict.kind === 'failure') { await this.pause(user, `探针连接或检测失败一次；按用户规则立即暂停。${verdict.reason}`, { ...evidence, pauseCategory: 'connection' }); return; }
      if (verdict.kind === 'anomaly') { await this.pause(user, verdict.reason, { ...evidence, pauseCategory: 'probe' }); return; }
    } catch (e) {
      a.probeRunning = false; a.probeAt = this.deps.now();
      a.probePassedAt = 0;
      const reason = String(e.message || e).slice(0, 300);
      const evidence = { checkedAt: new Date(now).toISOString(), requestedModel: model, probeRoute: 'codex', probeEffort: 'low', probeAnswer: '', probe: true };
      if (networkError(e)) { await this.probeNetworkFailure(user, reason, evidence); return; }
      await this.probeNote(user, '连接或检测失败', reason, evidence, true);
      await this.pause(user, `探针连接或检测失败一次；按用户规则立即暂停。${reason}`, { ...evidence, pauseCategory: 'connection' });
    }
  }
  async probeNetworkFailure(user, reason, evidence) {
    const a = this.account(user), network = this.deps.networkFailure?.(user, reason);
    a.probePassedAt = 0; a.probeRunning = false;
    a.probeRetryAt = network?.until || this.deps.now() + 15_000;
    await this.probeNote(user, network?.shared ? '公共网络故障' : '网络连接失败', network?.reason || `${reason}；账号未暂停`, { ...evidence, probeAnswer: '', network: true, sharedNetwork: !!network?.shared }, true);
  }
  async probeNote(user, kind, reason, extra, attempted = false) {
    const record = { at: new Date(this.deps.now()).toISOString(), user, kind, reason, ...extra };
    const a = this.account(user); a.probeStatus = kind; a.probeResult = record;
    if (attempted) {
      const history = a.probeHistory || [];
      a.probeHistory = [record, ...history.filter(h => h.checkedAt !== record.checkedAt)].slice(0, probeHistoryLimit);
    }
    await this.save();
  }
  async note(user, kind, reason, extra = {}) {
    const at = new Date(this.deps.now()).toISOString(), a = this.account(user);
    const { checkedAt, requestedModel, ...accountExtra } = extra;
    Object.assign(a, { status: kind, reason, updatedAt: at }, accountExtra);
    await this.save();
  }
  async tick() {
    if (this.busy) return;
    this.busy = true;
    try {
      this.accounts = await this.deps.accounts();
      for (const account of this.accounts) this.account(accountKey(account.agent, account.user));
      await this.updateProbeActivity(this.deps.now());
      for (const [user, a] of Object.entries(this.state.accounts)) {
        if (user.startsWith('chatgpt-api:')) continue;
        const native = this.accounts.find(x => accountKey(x.agent, x.user) === user);
        if (native?.lapsed) {
          a.authRequired = true;
          a.probePassedAt = 0;
          a.probeDue = 0;
          a.guardPaused = false;
          a.pausePending = false;
          a.lapsedSeen = native.seen || a.lapsedSeen || '';
          if (a.status !== '需要重新登录') a.status = '需要重新登录';
          if (!a.signedOutSeen || !a.reason) a.reason = native.lapsed;
          continue;
        }
        if (a.authRequired && native && !native.lapsed && !native.error) {
          const recoveredFromSignOut = a.signedOutSeen && native.seen && native.seen !== a.signedOutSeen;
          const recoveredFromLapsed = !a.signedOutSeen && ((a.lapsedSeen && native.seen && native.seen !== a.lapsedSeen) || native.on || native.active);
          if (recoveredFromSignOut || recoveredFromLapsed) {
            a.authRequired = false;
            delete a.signedOutSeen;
            delete a.lapsedSeen;
            if (a.status === '需要重新登录') { a.status = ''; a.reason = ''; }
          }
        }
        if (a.pausePending && !a.guardPaused && native) { await this.pause(user, a.reason, a.pauseEvidence); continue; }
        if (!a.guardPaused || !native || !live(native)) continue;
        try { await this.deps.pause(user); }
        catch (e) { a.pausePending = true; a.status = '暂停未成功'; a.reason = String(e.message || e).slice(0, 300); }
      }
      if (Object.values(this.state.accounts).some(a => a.guardPaused && a.pausePending)) this.accounts = await this.deps.accounts();
      this.cards = await this.deps.cards();
      const now = this.deps.now(); this.lastPoll = new Date(now).toISOString(); this.error = '';
      if (this.state.enabled && !this.deps.externalProbeScheduler && !Object.values(this.state.accounts).some(a => a.probeRunning)) {
        const due = Object.entries(this.state.accounts).filter(([user, a]) => !user.startsWith('chatgpt-api:') && a.probeDue && a.enabled !== false && !a.pausePending && !a.guardPaused && !a.authRequired && now >= Number(a.probeRetryAt || 0) && now - Number(a.activityAt || 0) <= PROBE.idleMs && this.accounts.some(x => accountKey(x.agent, x.user) === user && live(x))).sort((a, b) => a[1].probeDue - b[1].probeDue)[0];
        if (due) await this.probe(due[0]);
      }
      await this.save();
    } catch (e) { this.error = String(e.message || e).slice(0, 450); }
    finally { this.busy = false; }
  }
  async pause(user, reason, evidence) {
    const a = this.account(user);
    a.pausePending = true; a.reason = reason; a.pauseEvidence = evidence || a.pauseEvidence || {}; await this.save();
    try {
      await this.deps.pause(user);
      a.guardPaused = true; a.pausePending = false;
      await this.note(user, '已暂停', reason, a.pauseEvidence);
    } catch (e) {
      await this.note(user, '暂停未成功', `${reason}；${String(e.message || e).slice(0, 250)}`, a.pauseEvidence);
    }
    if (a.guardPaused) { try { await this.deps.notify?.(user, reason); } catch {} }
  }
}
