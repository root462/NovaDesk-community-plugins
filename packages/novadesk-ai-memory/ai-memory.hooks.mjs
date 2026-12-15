import {
  bytes,
  clampInt,
  detectProtocol,
  hasNativeMarker,
  resolveScope,
  retrieveMemory,
  sha256,
  stripBlocks,
  systemHasMarker,
  turnSignature,
  turnsOf,
  wrapMemory,
} from './ai-memory.lib.mjs';

const sticky = new Map();
const scopeCache = new Map();

function report(ctx, status, byteCount) {
  try {
    if (byteCount === undefined) ctx.report?.(status);
    else ctx.report?.(status, byteCount);
  } catch {
    // Diagnostics must never break the request.
  }
}

function optionsOf(ctx) {
  return ctx.options && typeof ctx.options === 'object' ? ctx.options : {};
}

function skippedAgent(ctx, options) {
  const agent = String(ctx.agent || '').trim().toLowerCase();
  const skipped = Array.isArray(options.skipAgents) ? options.skipAgents : [];
  return agent && skipped.some((value) => String(value).trim().toLowerCase() === agent);
}

async function cachedScope(cwd, options) {
  const key = sha256(JSON.stringify({
    cwd,
    workspace: options.workspace || '',
    project: options.project || '',
    dataDir: options.dataDir || '',
    ignoreMarker: process.env.AI_MEMORY_IGNORE_MARKER === '1',
    allowUnscoped: options.allowUnscoped === true,
  }));
  const existing = scopeCache.get(key);
  const now = Date.now();
  if (existing && now - existing.ts < 60_000) {
    scopeCache.delete(key);
    scopeCache.set(key, { ...existing, ts: now });
    return existing.scope;
  }
  const scope = await resolveScope(cwd, options);
  scopeCache.set(key, { scope, ts: now });
  while (scopeCache.size > 128) scopeCache.delete(scopeCache.keys().next().value);
  return scope;
}

function stickyKey(ctx, protocol, scope) {
  const session = typeof ctx.session === 'string' ? ctx.session.trim() : '';
  if (!session) return null;
  return sha256(JSON.stringify({
    session,
    cwd: String(ctx.cwd || ''),
    workspace: scope.workspace || '',
    project: scope.project || '',
    agent: String(ctx.agent || 'novadesk'),
    protocol,
  }));
}

function getEntry(key, options) {
  if (!key) return { entries: new Map(), ts: Date.now() };
  const now = Date.now();
  const ttlMs = clampInt(options.ttlMs, 600_000, 1_000, 86_400_000);
  const cap = clampInt(options.maxSessions, 64, 1, 256);
  const existing = sticky.get(key);
  if (existing && now - existing.ts <= ttlMs) {
    sticky.delete(key);
    existing.ts = now;
    sticky.set(key, existing);
    return existing;
  }
  sticky.delete(key);
  const entry = { entries: new Map(), ts: now };
  sticky.set(key, entry);
  while (sticky.size > cap) sticky.delete(sticky.keys().next().value);
  return entry;
}

function trimTurns(entry, options) {
  const cap = clampInt(options.maxTurns, 64, 1, 128);
  while (entry.entries.size > cap) entry.entries.delete(entry.entries.keys().next().value);
}

function targetForQuery(userTurns, query) {
  for (let i = userTurns.length - 1; i >= 0; i -= 1) {
    if (stripBlocks(userTurns[i].turn.text()).includes(query)) return userTurns[i];
  }
  return null;
}

export async function onRequest(rawBody, ctx = {}) {
  if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
    report(ctx, 'skipped');
    return undefined;
  }
  const options = optionsOf(ctx);
  if (skippedAgent(ctx, options)) {
    report(ctx, 'skipped');
    return undefined;
  }
  const origin = String(ctx.origin || 'local');
  if (!['local', 'novadesk-key'].includes(origin) && options.recallRemote !== true) {
    report(ctx, 'skipped');
    return undefined;
  }
  const cwd = String(options.cwd || ctx.cwd || '').trim();
  if (!cwd && options.allowUnscoped !== true) {
    report(ctx, 'unbound');
    return undefined;
  }

  let body;
  try {
    body = structuredClone(rawBody);
  } catch {
    report(ctx, 'invalid');
    return undefined;
  }
  const protocol = detectProtocol(body, ctx);
  if (systemHasMarker(body, protocol)) {
    report(ctx, 'skipped');
    return undefined;
  }
  const turns = turnsOf(body, protocol);
  const userTurns = turns.map((turn, index) => ({ turn, index })).filter(({ turn }) => turn.role === 'user');
  if (!userTurns.length) {
    report(ctx, 'skipped');
    return undefined;
  }
  const lastUser = userTurns[userTurns.length - 1].turn;
  if (hasNativeMarker(lastUser.text())) {
    report(ctx, 'skipped');
    return undefined;
  }

  const query = typeof ctx.query === 'string' ? ctx.query.trim() : '';
  const target = query ? targetForQuery(userTurns, query) : null;
  if (query && (!target || hasNativeMarker(target.turn.text()))) {
    report(ctx, 'skipped');
    return undefined;
  }

  let scope;
  try {
    scope = await cachedScope(cwd, options);
  } catch {
    scope = null;
  }
  if (!scope) {
    report(ctx, 'unbound');
    return undefined;
  }
  if (ctx.signal?.aborted) {
    report(ctx, 'skipped');
    return undefined;
  }

  const key = stickyKey({ ...ctx, cwd }, protocol, scope);
  const entry = getEntry(key, options);
  const maxBytes = clampInt(options.maxBytes, 4000, 512, 32_768);
  const ttlMs = clampInt(options.ttlMs, 600_000, 1_000, 86_400_000);
  let outcome = query ? 'empty' : 'skipped';

  if (query && target) {
    const signature = turnSignature(turns, target.index);
    try {
      const text = await retrieveMemory({ query, scope, options, signal: ctx.signal });
      if (text.trim()) {
        entry.entries.set(signature, { block: wrapMemory(text, maxBytes), ts: Date.now() });
        entry.ts = Date.now();
        trimTurns(entry, options);
        outcome = 'ready';
      }
    } catch (error) {
      outcome = ['unauthorized', 'unavailable', 'invalid', 'skipped'].includes(error?.code)
        ? error.code
        : 'unavailable';
    }
  }

  if (ctx.signal?.aborted) {
    report(ctx, 'skipped');
    return undefined;
  }

  let attached = 0;
  let attachedBytes = 0;
  const now = Date.now();
  for (const item of userTurns) {
    const signature = turnSignature(turns, item.index);
    const remembered = entry.entries.get(signature);
    if (!remembered) continue;
    if (now - remembered.ts > ttlMs) {
      entry.entries.delete(signature);
      continue;
    }
    if (item.turn.has(remembered.block)) continue;
    item.turn.append(remembered.block);
    attached += 1;
    attachedBytes += bytes(remembered.block);
  }

  if (!attached) {
    report(ctx, outcome);
    return undefined;
  }
  report(ctx, attachedBytes ? 'ready' : outcome, attachedBytes || undefined);
  return body;
}

export default { onRequest };
