import { createHash } from 'node:crypto';

const count = v => Number.isSafeInteger(v) && v > 0 ? v : 0;
const text = v => typeof v === 'string' ? v.slice(0, 240) : '';
const time = v => Number.isFinite(Date.parse(v)) ? Date.parse(v) : null;
export const supportedWindow = /^(?:all|today|yesterday|last:(?:1h|6h|24h)|7d|30d|\d{4}-\d{2}-\d{2}\.\.\d{4}-\d{2}-\d{2})$/;

const routeId = v => Number.isSafeInteger(v) && v > 0 ? v.toString(36) : '';
// NovaDesk also uses 499 for its own timeout. Older ledger rows and trace
// attempts carry the cancellation reason instead of the normalized flag.
function canceled(r) {
  if (r.canceled === true) return true;
  const reason = r.err || r.error;
  return r.status === 499 && (r.err_type === 'agent_canceled' || reason === 'the agent canceled the request');
}
const failed = r => !canceled(r) && (r.status >= 400 || Boolean(r.err || r.error));
export const usage = r => ({ input: count(r.in), output: count(r.out), read: count(r.cache_read), write: count(r.cache_write), cacheUnknown: r.cache_unknown === true });
const measured = u => u.input + u.output + u.read + u.write;

// NovaDesk persists its provider switch separately from account and key switches.
// Project only the catalogue fields. The local profile can also contain credentials.
export function providerCatalog(configuration, accounts) {
  const configured = Array.isArray(configuration?.providers);
  const seats = Array.isArray(accounts?.data) ? accounts.data : Array.isArray(accounts) ? accounts : null;
  const saved = new Map(), rows = new Map();
  const idOf = id => text(id).trim().toLowerCase();
  for (const row of configured ? configuration.providers : []) {
    const id = idOf(row?.id);
    if (!id) continue;
    const enabled = row.off == null || typeof row.off === 'boolean' ? row.off !== true : null;
    const entry = { id, name: text(row.name).trim(), enabled };
    saved.set(id, entry);
    // Rows without an endpoint are saved preferences for subscription providers.
    if (['chat', 'responses', 'anthropic', 'gemini', 'decide'].some(key => Boolean(text(row[key]).trim())) || row.preset === 'google-vertex') {
      rows.set(id, { ...entry, name: entry.name || id });
    }
  }
  for (const seat of seats || []) {
    const id = idOf(seat?.provider);
    if (!id || rows.has(id)) continue;
    // A discovered provider's switch defaults to on when NovaDesk has no saved override.
    const entry = saved.get(id);
    rows.set(id, { id, name: text(seat.providerName).trim() || entry?.name || id,
      enabled: entry ? entry.enabled : configured ? true : null });
  }
  return { complete: configured && seats !== null, providers: [...rows.values()] };
}

export function activity(r) {
  return {
    id: /^[a-z0-9]+$/.test(r.id) ? r.id : '', at: time(r.time), agent: text(r.agent), provider: text(r.provider),
    model: text(r.model), phase: ['started', 'attempt', 'responding', 'attempt_done', 'done', 'dropped'].includes(r.phase) ? r.phase : '',
    attempt: count(r.attempt), failed: r.failed === true, status: count(r.status), ms: count(r.ms), ttft: count(r.ttft_ms),
  };
}

export function summary(p, advisorTimes = []) {
  const points = (p.series || []).slice(-120);
  const series = points.map(point => ({
    count: count(point.calls), tokens: count(point.input) + count(point.output), fail: count(point.errors), canceled: count(point.canceled),
  }));
  if (advisorTimes.length && points.length) {
    const starts = points.map(point => time(point.time));
    let i = starts.length - 1;
    // The ledger arrives newest first. Each attached advisor is billed at
    // its executor's instant, in the same host-supplied timeline bucket.
    for (const at of advisorTimes) {
      while (i >= 0 && (starts[i] === null || at < starts[i])) i--;
      if (i < 0) break;
      series[i].count = Math.max(0, series[i].count - 1);
    }
  }
  return { calls: Math.max(0, count(p.calls) - advisorTimes.length), errors: count(p.errors), canceled: count(p.canceled),
    input: count(p.input), output: count(p.output), earliest: time(p.series?.[0]?.time ?? p.rows?.[0]?.t), series,
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone };
}

function median(samples) {
  if (!samples.length) return null;
  samples.sort((a, b) => a - b);
  const mid = Math.floor(samples.length / 2);
  return samples.length % 2 ? samples[mid] : (samples[mid - 1] + samples[mid]) / 2;
}

const ownershipFields = ['callerKeyId', 'callerIssuerId', 'providerKeyId', 'providerAccount', 'session', 'native_session',
  'subagent', 'parent_agent', 'session_provider', 'session_account', 'host', 'via', 'computer', 'client_ip', 'client_fwd'];
const recordedAgent = row => row.client || row.agent;
// Raw record fields only: catalogue labels and current pricing can change
// between listing and opening a request. Private identifiers enter the hash
// but never the projected row or the URL.
const identityFields = ['t', 'route_id', 'provider', 'kind', 'archive', 'rid', 'response_id', 'ep', 'operation',
  ...ownershipFields, 'req', 'model', 'wire', 'served', 'upstream', 'status', 'canceled', 'err_type', 'err',
  'ms', 'ttft_ms', 'first_text_ms', 'first_reasoning_ms', 'flow_ms', 'reasoning_hidden', 'reasoning',
  'in', 'out', 'cache_read', 'cache_write', 'cache_write_1h', 'cache_unknown', 'own_cost', 'effort', 'tier_asked', 'tier_sent', 'tier_served'];

export function ledgerFingerprint(row, legacy = false) {
  const fields = legacy ? [row.t, text(row.agent), text(row.provider), row.model, row.served, row.ms, row.status, usage(row)] :
    [recordedAgent(row), ...identityFields.map(key => row[key])];
  return createHash('sha256').update(JSON.stringify(fields)).digest('hex').slice(0, legacy ? 20 : 32);
}

// A vendor advisor inherits its executor's owner. Missing identifiers in
// older records are compatible, two explicitly different owners are not.
export function advisorRelations(rows, candidates = rows) {
  const parents = new Map(), charges = new Map(), separate = new Set();
  const keyOf = row => `${row.route_id}@${row.t}`;
  for (const row of rows) {
    if (row.kind === 'advisor' || row.handed_on || !routeId(row.route_id)) continue;
    const key = keyOf(row);
    parents.set(key, parents.has(key) ? null : row);
  }
  for (const row of candidates) {
    if (row.kind !== 'advisor' || row.handed_on || !parents.has(keyOf(row))) continue;
    const parent = parents.get(keyOf(row));
    if (parent?.agent && parent.provider && parent.agent === row.agent && recordedAgent(parent) === recordedAgent(row) && parent.provider === row.provider &&
        !ownershipFields.some(key => parent[key] && row[key] && parent[key] !== row[key]) &&
        row.status === 200 && !failed(row) && !canceled(row) && !row.ms && !row.ttft_ms && measured(usage(row))) {
      charges.set(row, parent);
    } else separate.add(row);
  }
  return { charges, separate };
}

export function archive(pages, pageAdvisors, occurrences = new Map()) {
  const pairs = new Map(), records = [], seen = new Set(), times = [], buckets = new Map();
  const recordIds = new Set(), simultaneous = [], advisorTimes = [];
  let earliest = null;
  function addRow(row, advisorCharge = false, advisorUsage = [], separate = false) {
    const at = time(row.t);
    if (at === null) return;
    const id = routeId(row.route_id), u = usage(row), agent = text(row.agent), provider = text(row.provider);
    earliest = earliest === null ? at : Math.min(at, earliest);
    const terminal = !row.handed_on && !advisorCharge && (row.kind === 'advisor' || !id || !seen.has(id));
    if (terminal && id && row.kind !== 'advisor') seen.add(id);
    const key = JSON.stringify([agent, provider]);
    if (!pairs.has(key)) pairs.set(key, { agent, provider, providerName: text(row.providerName), at, count: 0, fail: 0, canceled: 0, tokens: 0, hasMetering: false, known: 0, missing: 0 });
    const pair = pairs.get(key);
    pair.tokens += u.input + u.output;
    if (measured(u)) pair.hasMetering = true;
    if (advisorCharge) advisorTimes.push(at);
    if (!terminal) return;
    const status = canceled(row) ? 'cancel' : failed(row) ? 'failure' : 'ok';
    pair.count++;
    pair.fail += Number(status === 'failure');
    pair.canceled += Number(status === 'cancel');
    const hasUsage = measured(u) > 0;
    pair.known += Number(hasUsage);
    pair.missing += Number(!hasUsage);
    if (status === 'ok' && count(row.ttft_ms)) {
      times.push(row.ttft_ms);
      const hour = Math.floor(at / 3600000) * 3600000;
      if (!buckets.has(hour)) buckets.set(hour, []);
      buckets.get(hour).push(row.ttft_ms);
    }
    if (records.length >= 60) return;
    let recordId = separate || recordIds.has(id) ? '' : id;
    if (!recordId) {
      const digest = ledgerFingerprint(row), occurrence = (occurrences.get(digest) || 0) + 1;
      occurrences.set(digest, occurrence);
      recordId = `archive-v2-${digest}-${occurrence}`;
    }
    recordIds.add(recordId);
    records.push({ id: recordId, at, agent, provider, providerName: text(row.providerName),
      model: text(row.req || row.model), requested: text(row.req), selected: text(row.model), wire: text(row.wire), served: text(row.served),
      upstream: text(row.upstream), swapped: row.swapped === true, routed: row.routed === true,
      ms: count(row.ms), ttft: count(row.ttft_ms), firstText: count(row.first_text_ms), status, source: 'ledger',
      speed: status === 'ok' ? recordedSpeed({ out: row.out, reasoning: row.reasoning, ms: row.ms, ttft: row.ttft_ms,
        firstText: row.first_text_ms, firstReasoning: row.first_reasoning_ms, reasoningHidden: row.reasoning_hidden, flow: row.flow_ms }) : null,
      cost: row.priced === true && Number.isFinite(row.cost) && row.cost >= 0 ? row.cost : null,
      usage: measured(u) ? [...advisorUsage, u] : advisorUsage, tries: [] });
  }
  function flush() {
    if ((simultaneous.length > 1 || pageAdvisors) && simultaneous.some(row => row.kind === 'advisor')) {
      const { charges, separate } = pageAdvisors || advisorRelations(simultaneous), extra = new Map();
      for (const row of simultaneous) {
        const parent = charges.get(row);
        if (!parent) continue;
        if (!extra.has(parent)) extra.set(parent, []);
        extra.get(parent).push(usage(row));
      }
      for (const row of simultaneous) addRow(row, charges.has(row), extra.get(row), separate.has(row));
    } else {
      for (const row of simultaneous) addRow(row);
    }
    simultaneous.length = 0;
  }
  function add(row) {
    // The ledger is newest first. Keep equal timestamps together even when
    // an executor and its advisor straddle two offset pages.
    if (simultaneous.length && simultaneous[0].t !== row.t) flush();
    simultaneous.push(row);
  }
  return { add, finish(totals) {
    flush();
    const history = new Array(12).fill(null).map(() => []);
    if (buckets.size) {
      const latest = Math.max(...buckets.keys());
      const span = Math.max(3600000, latest + 3600000 - earliest);
      for (const [at, values] of buckets) {
        const index = Math.max(0, Math.min(11, Math.floor(12 * (at - earliest) / span)));
        for (const ms of values) history[index].push(ms);
      }
    }
    return { pairs: [...pairs.values()], records, earliest, timed: times.length, p50: median(times), p50Series: history.map(median), pages,
      ...(totals && { summary: summary(totals, advisorTimes) }) };
  } };
}

const kinds = { system: ['系统提示词', 'purple'], tools: ['工具', 'teal'], skills: ['技能', 'blue'], memory: ['记忆', 'gold'], files: ['文件', 'teal'], results: ['工具结果', 'coral'], chat: ['会话内容', 'blue'] };
function context(prompt) {
  if (!prompt || !count(prompt.tokens)) return null;
  const kindsOf = p => Object.hasOwn(kinds, p.kind) ? kinds[p.kind] : ['其他内容', 'neutral'];
  const groups = Array.isArray(prompt.parts) ? prompt.parts : [];
  const parts = groups.map(p => {
    const [label, color] = kindsOf(p);
    return [label, count(p.tokens), color];
  });
  // Item names can contain private filenames or tool arguments. Keep category
  // and size, with an ordinal scoped to this snapshot.
  const items = groups.flatMap(p => (p.items || []).map((item, index) => ({
    kind: kindsOf(p)[0], label: `第 ${index + 1} 项${count(item.n) > 1 ? ` · ${count(item.n)} 条` : ''}`, tokens: count(item.tokens),
  }))).filter(item => item.tokens).sort((a, b) => b.tokens - a.tokens).slice(0, 12);
  return { tokens: count(prompt.tokens), window: count(prompt.window), counted: prompt.counted === true,
    turns: count(prompt.turns), parts, items };
}

const positive = value => Number.isFinite(value) && value > 0 ? value : 0;
function network(net) {
  if (!net || typeof net !== 'object') return null;
  return { gateway: positive(net.own), before: positive(net.before),
    request: ['pool', 'dns', 'connect', 'tls', 'send'].reduce((sum, key) => sum + positive(net[key]), 0),
    wait: positive(net.wait), head: positive(net.head) || null };
}
function exclusion(seat) {
  const reasons = [];
  if (count(seat.window)) reasons.push('上下文窗口不足');
  if (seat.rest) reasons.push('席位暂在冷却');
  if (seat.barred === true) reasons.push('席位配置排除了此模型');
  if (seat.standIn === true) reasons.push('渠道限制接替其他模型');
  if (seat.held === true) reasons.push('受路由组或席位权限限制');
  if (positive(seat.capped) || seat.pastCap === true || seat.budget === true) reasons.push('已达用量或预算上限');
  if (seat.noCredits === true) reasons.push('额度不足');
  if (seat.unlisted === true) reasons.push('模型未列入渠道目录');
  return reasons;
}
function recordedSpeed(r) {
  const output = count(r.out), ms = count(r.ms), ttft = count(r.ttft), firstText = count(r.firstText);
  const reasoning = count(r.reasoning ?? r.usage?.at(-1)?.reasoning), firstReasoning = count(r.firstReasoning);
  let tokens = output, starts = ttft;
  if (reasoning && !firstReasoning) { tokens -= reasoning; starts = firstText; }
  else if (firstReasoning && firstReasoning < starts) starts = firstReasoning;
  const interval = ms - starts;
  const burst = r.flow > 0 && r.flow * 4 < ms - (reasoning && firstText ? firstText : ttft);
  const ambiguousText = reasoning && firstText && (output - reasoning) * (firstText - ttft) > 20 * reasoning * (ms - firstText);
  if (ttft && starts && reasoning <= output && tokens > 0 && interval >= 100 && tokens <= 10 * interval &&
      !burst && !ambiguousText && !(interval < 1000 && starts > 4 * interval) &&
      !(r.reasoningHidden && !firstText && !firstReasoning)) {
    return { value: Math.round(tokens * 1000 / interval), lowerBound: false };
  }
  // With unobserved reasoning and no first text, NovaDesk can still bound the
  // visible answer's speed using the entire interval after first content.
  const answer = output - reasoning, tail = ms - ttft;
  if (ttft && reasoning && !firstText && answer >= 100 && tail >= 1000 && answer <= 10 * tail && !burst) {
    return { value: Math.round(answer * 1000 / tail), lowerBound: true };
  }
  return output >= 1000 && ms >= 1000 && output <= 10 * ms ? { value: Math.round(output * 1000 / ms), lowerBound: true } : null;
}

export function trace(r) {
  const id = routeId(r.id), at = time(r.time), order = r.order || [], left = r.left || [], rawTries = r.tries || [];
  const seats = [...order, ...left];
  const aliases = new Map();
  function label(seat) {
    if (!seat?.id || !['key', 'account'].includes(seat.kind)) return '';
    const key = JSON.stringify([seat.provider, seat.kind, seat.id]);
    if (!aliases.has(key)) {
      const group = seats.filter(s => s.provider === seat.provider && s.kind === seat.kind);
      const index = [...new Set(group.map(s => s.id))].indexOf(seat.id);
      aliases.set(key, `${seat.kind === 'key' ? 'Key' : '账号'} ${index + 1}`);
    }
    return aliases.get(key);
  }
  function matchedSeat(attempt) {
    const same = seats.filter(seat => seat.id && seat.id === attempt.id);
    const exact = same.filter(seat => seat.model === attempt.model);
    const candidates = exact.length ? exact : same;
    const first = candidates[0];
    return first && candidates.every(seat => seat.provider === first.provider && seat.kind === first.kind) ? first : null;
  }
  const tries = rawTries.map(t => {
    const seat = matchedSeat(t), start = time(t.start);
    const offset = start !== null && at !== null && start >= at ? start - at : null;
    return { provider: text(seat?.provider || (rawTries.length === 1 ? r.provider : '')), seat: label(seat),
      providerName: text(seat?.name), selected: text(t.model), wire: text(t.wire), served: text(t.served),
      swapped: t.swapped === true, routed: t.routed === true, upstream: text(t.upstream),
      effort: text(t.effort), tier: text(t.tier), tierServed: text(t.tierServed),
      offset, ms: count(t.ms), first: count(t.ttft), firstText: count(t.firstText),
      httpStatus: count(t.status), state: !t.done ? 'active' : canceled(t) ? 'cancel' : failed(t) ? 'failure' : 'ok',
      net: network(t.net), queued: count(t.queued), again: count(t.again) };
  });
  const changed = tries.some((t, i) => i && t.provider && tries[i - 1].provider && t.provider !== tries[i - 1].provider);
  const reseated = tries.some((t, i) => i && t.provider && t.provider === tries[i - 1].provider && t.seat && tries[i - 1].seat && t.seat !== tries[i - 1].seat);
  const rule = ruleHit => ruleHit ? { index: count(ruleHit.n), use: text(ruleHit.instead || ruleHit.use), unready: ruleHit.unready === true } : null;
  const projectSeat = s => ({ provider: text(s.provider), providerName: text(s.name), seat: label(s), model: text(s.model), routing: text(s.routing) });
  return { id, at, agent: text(r.agent), provider: tries.at(-1)?.provider || text(r.provider), providerName: tries.at(-1)?.providerName || '',
    model: text(r.model), served: text(r.served || tries.at(-1)?.served), swapped: r.swapped === true, routed: r.routed === true, source: 'trace',
    status: !r.done ? 'active' : canceled(r) ? 'cancel' : failed(r) ? 'failure' : changed ? 'fallback' : reseated ? 'retry' : 'ok',
    httpStatus: count(r.status), ms: count(r.ms), ttft: count(r.ttft), firstText: count(r.firstText), masking: count(r.masking), tries,
    group: r.group ? { name: text(r.group.name || r.group.ref), routing: text(r.group.routing) } : null,
    rule: rule(r.rule), nested: (r.nested || []).map(entry => ({ name: text(entry.name), rule: rule(entry.rule) })),
    pinned: Boolean(r.pinned), affinity: r.affinity ? { mode: text(r.affinity.mode), kept: r.affinity.kept === true } : null,
    order: order.map(projectSeat), excluded: left.map(s => ({ ...projectSeat(s), reasons: exclusion(s) })),
    effort: text(r.effort), tier: text(r.tier), speed: r.done && !failed(r) && !canceled(r) ? recordedSpeed(r) : null,
    usage: (r.usage || []).map(usage), prompt: context(r.prompt), contentAt: count(r.contentAt), estTok: count(r.estTok) };
}
