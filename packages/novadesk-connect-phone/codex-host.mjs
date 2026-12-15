import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { AppServerError, lockdownArgs, resolveCodexBin, restrictedFeatures, startAppServer } from './codex-app-server.mjs';

export const codexProtocol = 1;

// The phone accepts one 8192-character base64 frame, which leaves 6120 bytes of JSON.
const MAX_MESSAGE_BYTES = 6000;
const PIECE_BYTES = 2400;
export const MAX_PROMPT_BYTES = 4000;
const LEDGER_VERSION = 1;
const terminalStates = new Set(['completed', 'failed', 'interrupted']);
// These item kinds cannot appear once plugins, apps, MCP servers and search are off.
const blockedItems = new Set(['mcpToolCall', 'dynamicToolCall', 'collabAgentToolCall', 'imageGeneration', 'webSearch']);
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const safeServerName = /^[A-Za-z0-9_-]{1,64}$/;

const defaults = {
  maxActiveTurns: 2,
  maxOperations: 500,
  operationRetentionMs: 30 * 24 * 60 * 60 * 1000,
  eventRetentionMs: 10 * 60 * 1000,
  maxEventBytes: 1024 * 1024,
  deltaFlushMs: 60,
  turnTimeoutMs: 15 * 60 * 1000,
  startTimeoutMs: 30000,
  interruptGraceMs: 10000,
  idleStopMs: 10 * 60 * 1000,
  snapshotTtlMs: 10 * 60 * 1000,
  maxSnapshots: 24,
  maxSnapshotBytes: 4 * 1024 * 1024,
  maxSnapshotTotalBytes: 16 * 1024 * 1024,
};

const jsonBytes = (value) => Buffer.byteLength(JSON.stringify(value));

function clip(value, limit) {
  const text = String(value ?? '').replace(/[\p{Cc}\p{Cf}]+/gu, ' ').replace(/\s+/g, ' ').trim();
  const points = Array.from(text);
  return points.length > limit ? `${points.slice(0, limit - 1).join('')}…` : text;
}

function displayPath(path, limit) {
  const home = homedir();
  const short = typeof path === 'string' && path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : String(path ?? '');
  const points = Array.from(short.replace(/[\p{Cc}\p{Cf}]/gu, ''));
  return points.length > limit ? `…${points.slice(1 - limit).join('')}` : points.join('');
}

/** Splits on code points so that each JSON-encoded piece fits one frame. */
export function splitText(text, limit = PIECE_BYTES) {
  const points = Array.from(text);
  const pieces = [];
  let start = 0;
  while (start < points.length) {
    let size = Math.min(points.length - start, limit);
    let piece = points.slice(start, start + size).join('');
    while (jsonBytes(piece) > limit && size > 1) {
      size = Math.max(1, Math.floor(size / 2));
      piece = points.slice(start, start + size).join('');
    }
    pieces.push(piece);
    start += size;
  }
  return pieces.length ? pieces : [''];
}

function userText(content) {
  if (!Array.isArray(content)) return '';
  return content.map((input) => (input?.type === 'text' ? String(input.text ?? '') : `[${clip(input?.type ?? 'input', 24)}]`)).join('\n');
}

/** One Codex thread item becomes at most one displayable entry. Reasoning is not forwarded. */
function entryFor(item, turnId) {
  const base = { id: clip(item?.id, 80), turn: turnId };
  switch (item?.type) {
    case 'userMessage':
      return { ...base, kind: 'user', text: userText(item.content), ...(typeof item.clientId === 'string' ? { op: clip(item.clientId, 64) } : {}) };
    case 'agentMessage':
      return item.text ? { ...base, kind: 'assistant', text: String(item.text) } : null;
    case 'commandExecution':
      return { ...base, kind: 'activity', activity: 'command', text: clip(item.command, 240) };
    case 'fileChange':
      return { ...base, kind: 'activity', activity: 'fileChange', text: '' };
    case 'mcpToolCall':
      return { ...base, kind: 'activity', activity: 'tool', text: clip(`${item.server ?? ''} ${item.tool ?? ''}`, 120) };
    case 'webSearch':
    case 'dynamicToolCall':
    case 'collabAgentToolCall':
    case 'imageGeneration':
      return { ...base, kind: 'activity', activity: 'tool', text: clip(item.type, 40) };
    default:
      return null;
  }
}

/** Newest piece first. The phone prepends pages, so a long message arrives tail first. */
export function historyPieces(turns) {
  const pieces = [];
  for (const turn of turns) {
    const turnId = clip(turn?.id, 80);
    const entries = (Array.isArray(turn?.items) ? turn.items : []).map((item) => entryFor(item, turnId)).filter(Boolean);
    if (turn?.status && turn.status !== 'completed') {
      entries.push({ id: `${turnId}:status`, turn: turnId, kind: 'status', status: clip(turn.status, 24), text: clip(turn.error?.message, 300) });
    }
    for (const entry of entries.reverse()) {
      const parts = splitText(entry.text);
      for (let part = parts.length - 1; part >= 0; part -= 1) {
        pieces.push({ ...entry, text: parts[part], part, parts: parts.length });
      }
    }
  }
  return pieces;
}

function encodeCursor(position) {
  return Buffer.from(JSON.stringify(position)).toString('base64url');
}

function decodeCursor(cursor) {
  if (typeof cursor !== 'string' || cursor.length > 2000) throw new AppServerError('invalid_request');
  let position;
  try { position = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')); } catch { throw new AppServerError('invalid_request'); }
  if (!position || typeof position.s !== 'string' || !Number.isSafeInteger(position.i) || position.i < 0) {
    throw new AppServerError('invalid_request');
  }
  return position;
}

// Codex 0.170.0 answers an unknown thread id with `thread not loaded: <id>`.
function failureCode(error) {
  if (!(error instanceof AppServerError)) return 'operation_failed';
  return error.code === 'agent_error' && /thread not (loaded|found)|no rollout/i.test(error.message ?? '') ? 'thread_not_found' : error.code;
}

function declineServerRequest(method) {
  switch (method) {
    case 'item/commandExecution/requestApproval':
    case 'item/fileChange/requestApproval':
      return { result: { decision: 'decline' } };
    case 'execCommandApproval':
    case 'applyPatchApproval':
      return { result: { decision: { denied: { rejection: 'NovaDesk phone sessions are read-only' } } } };
    case 'item/permissions/requestApproval':
      return { result: { permissions: {}, scope: 'turn' } };
    case 'item/tool/requestUserInput':
      return { result: { answers: {} } };
    case 'mcpServer/elicitation/request':
      return { result: { action: 'decline', content: null, _meta: null } };
    case 'item/tool/call':
      return { result: { contentItems: [], success: false } };
    default:
      return { error: { code: -32601, message: 'Not supported by NovaDesk phone sessions' } };
  }
}

/**
 * Serves authorized phones from one private `codex app-server` child. A phone
 * never chooses the sandbox, approval policy, working directory or tools.
 */
export function createCodexService({
  directory, writeJson, env = process.env, spawnAppServer = startAppServer, limits = {}, now = Date.now,
  enabled: initiallyEnabled = false, configuredBin,
}) {
  const settings = { ...defaults, ...limits };
  if (env.NOVADESK_CODEX_TURN_TIMEOUT_MS) {
    const configured = Number(env.NOVADESK_CODEX_TURN_TIMEOUT_MS);
    if (Number.isSafeInteger(configured) && configured >= 1000) settings.turnTimeoutMs = configured;
  }
  const ledgerPath = join(directory, 'codex-operations.json');
  const operations = new Map();
  const activeByThread = new Map();
  const disabledMcpServers = new Set();
  const snapshots = new Map();
  // Event sequence numbers are only comparable within one run of this service.
  const epoch = randomBytes(9).toString('base64url');
  let enabled = initiallyEnabled;
  let bin = configuredBin;
  let server = null;
  let starting = null;
  let idleTimer = null;
  let lastProblem = null;
  let agent = null;

  loadLedger();

  function loadLedger() {
    let stored;
    try {
      stored = JSON.parse(readFileSync(ledgerPath, 'utf8'));
    } catch (error) {
      if (error.code === 'ENOENT') return;
      throw error;
    }
    if (stored?.version !== LEDGER_VERSION || !Array.isArray(stored.operations)) throw new Error('Invalid Codex operation ledger');
    for (const saved of stored.operations) {
      // A restart ends every turn this host started. History decides what was delivered,
      // and the stream of the earlier run is gone, so replay is reported unavailable.
      const state = terminalStates.has(saved.state) ? saved.state : 'unknown';
      operations.set(saved.id, {
        ...saved, state, events: [], nextSeq: 1, eventBytes: 0, subscribers: new Set(), streamed: new Map(), evicted: true,
      });
    }
  }

  /** Only records past the idempotency window leave the ledger. */
  function pruneExpired() {
    const cutoff = now() - settings.operationRetentionMs;
    for (const [id, op] of operations) {
      // `unknown` is a record from an earlier run that no phone has asked about since.
      if ((terminalStates.has(op.state) || op.state === 'unknown') && op.updatedAt < cutoff) {
        clearTimeout(op.evict);
        operations.delete(id);
      }
    }
  }

  function saveLedger() {
    pruneExpired();
    writeJson(ledgerPath, {
      version: LEDGER_VERSION,
      operations: [...operations.values()].map(({ id, deviceId, threadId, digest, state, turnId, error, createdAt, updatedAt }) => (
        { id, deviceId, threadId, digest, state, turnId, error, createdAt, updatedAt }
      )),
    });
  }

  function describe(op, extra = {}) {
    return {
      operationId: op.id, threadId: op.threadId, state: op.state, epoch, lastSeq: op.nextSeq - 1,
      ...(op.turnId ? { turnId: op.turnId } : {}), ...(op.error ? { error: op.error } : {}), ...extra,
    };
  }

  function push(op, session, event) {
    if (!session.authorized() || session.deviceId() !== op.deviceId) {
      op.subscribers.delete(session);
      return;
    }
    session.push({ type: 'event', event: 'codex.turn', operationId: op.id, epoch, ...event });
  }

  function record(op, event) {
    const entry = { seq: op.nextSeq, ...event };
    op.nextSeq += 1;
    op.eventBytes += jsonBytes(entry);
    op.events.push(entry);
    for (const session of [...op.subscribers]) push(op, session, entry);
  }

  function flushDelta(op) {
    clearTimeout(op.deltaTimer);
    op.deltaTimer = null;
    const pending = op.pendingDelta;
    if (!pending) return;
    op.pendingDelta = null;
    for (const text of splitText(pending.text)) record(op, { kind: 'delta', itemId: pending.itemId, text });
  }

  function addDelta(op, itemId, text) {
    if (!text) return;
    if (op.eventBytes > settings.maxEventBytes) {
      if (!op.truncated) {
        op.truncated = true;
        emit(op, { kind: 'notice', notice: 'output_truncated' });
      }
      return;
    }
    op.streamed.set(itemId, (op.streamed.get(itemId) ?? 0) + text.length);
    if (op.pendingDelta && op.pendingDelta.itemId !== itemId) flushDelta(op);
    op.pendingDelta = { itemId, text: (op.pendingDelta?.text ?? '') + text };
    if (Buffer.byteLength(op.pendingDelta.text) >= PIECE_BYTES) {
      flushDelta(op);
    } else if (!op.deltaTimer) {
      op.deltaTimer = setTimeout(() => flushDelta(op), settings.deltaFlushMs);
    }
  }

  function emit(op, event) {
    flushDelta(op);
    record(op, event);
  }

  function activeCount() {
    return activeByThread.size;
  }

  function finish(op, state, error) {
    if (terminalStates.has(op.state)) return;
    clearTimeout(op.timeout);
    clearTimeout(op.interruptTimer);
    op.state = state;
    op.error = error;
    op.updatedAt = now();
    if (activeByThread.get(op.threadId) === op) activeByThread.delete(op.threadId);
    try { saveLedger(); } catch { /* the in-memory state still answers this process */ }
    emit(op, { kind: 'state', state, ...(error ? { error } : {}) });
    op.evict = setTimeout(() => {
      op.events = [];
      op.eventBytes = 0;
      op.subscribers.clear();
      op.evicted = true;
    }, settings.eventRetentionMs);
    op.evict.unref?.();
    if (op.interruptReason === 'tool_blocked' && activeCount() === 0) {
      // Nothing a blocked tool started, such as a sub-agent, outlives this process.
      stopServer();
    } else if (server?.isRunning()) {
      server.request('thread/unsubscribe', { threadId: op.threadId }).catch(() => {});
    }
    touch();
  }

  function touch() {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      if (activeCount() === 0) stopServer();
    }, settings.idleStopMs);
    idleTimer.unref?.();
  }

  /** Every turn lives in this one process, so stopping it ends all of them. */
  function stopServer(reason = 'agent_exited') {
    const current = server;
    server = null;
    agent = null;
    const closed = current?.stop();
    settleRunning(reason);
    return closed ?? Promise.resolve();
  }

  function settleRunning(reason) {
    for (const op of [...activeByThread.values()]) {
      if (op.state === 'running') finish(op, 'interrupted', op.interruptReason ?? reason);
    }
  }

  function onNotification(method, params) {
    const op = activeByThread.get(params.threadId);
    if (!op || op.state === 'unknown') return;
    const turnId = params.turnId ?? params.turn?.id;
    if (method === 'turn/started' && !op.turnId && op.starting) op.turnId = turnId;
    if (!op.turnId || turnId !== op.turnId) return;
    switch (method) {
      case 'turn/started':
        markRunning(op);
        break;
      case 'item/agentMessage/delta':
        addDelta(op, clip(params.itemId, 80), String(params.delta ?? ''));
        break;
      case 'item/started': {
        const item = params.item ?? {};
        if (blockedItems.has(item.type)) {
          emit(op, { kind: 'notice', notice: 'tool_blocked', text: clip(item.type, 40) });
          interrupt(op, 'tool_blocked');
        } else if (item.type === 'commandExecution') {
          emit(op, { kind: 'notice', notice: 'command', text: clip(item.command, 200) });
        }
        break;
      }
      case 'item/completed': {
        const item = params.item ?? {};
        const itemId = clip(item.id, 80);
        // Some providers deliver a message without deltas.
        if (item.type === 'agentMessage' && item.text && !op.streamed.get(itemId)) addDelta(op, itemId, String(item.text));
        break;
      }
      case 'error':
        if (params.willRetry) emit(op, { kind: 'notice', notice: 'retrying', text: clip(params.error?.message, 200) });
        break;
      case 'turn/completed': {
        const status = params.turn?.status;
        if (status === 'completed') finish(op, 'completed');
        else if (status === 'interrupted') finish(op, 'interrupted', op.interruptReason ?? 'interrupted');
        else {
          emit(op, { kind: 'notice', notice: 'turn_error', text: clip(params.turn?.error?.message, 300) });
          finish(op, 'failed', 'turn_failed');
        }
        break;
      }
      default:
    }
  }

  function onServerRequest(method, params) {
    const op = activeByThread.get(params.threadId);
    if (op && !terminalStates.has(op.state)) {
      emit(op, { kind: 'notice', notice: 'approval_declined', text: clip(params.command ?? params.reason ?? params.message ?? method, 200) });
    }
    return declineServerRequest(method);
  }

  function onExit(owner) {
    if (server !== owner.handle) return;
    server = null;
    agent = null;
    settleRunning('agent_exited');
  }

  async function restricted(handle, cwd) {
    const { config } = await handle.request('config/read', { includeLayers: false, ...(cwd ? { cwd } : {}) });
    // The flags are only trusted once Codex reports them as its effective configuration.
    const notifyOff = config?.notify == null || (Array.isArray(config.notify) && config.notify.length === 0);
    if (config?.web_search !== 'disabled' || !notifyOff ||
        !restrictedFeatures.every((feature) => config?.features?.[feature] === false)) {
      throw new AppServerError('codex_tools_not_restricted');
    }
    return Object.entries(config?.mcp_servers ?? {}).filter(([, value]) => value?.enabled !== false).map(([name]) => name);
  }

  function launch() {
    const path = resolveCodexBin({ env, configuredBin: bin });
    if (!path) throw new AppServerError('codex_unavailable');
    const owner = {};
    owner.handle = spawnAppServer({
      bin: path, args: lockdownArgs([...disabledMcpServers]), env, onNotification, onServerRequest, onExit: () => onExit(owner),
    });
    return owner.handle;
  }

  async function startRestricted(cwd) {
    let handle = launch();
    try {
      agent = await handle.ready;
      const names = await restricted(handle, cwd);
      if (names.length) {
        if (!names.every((name) => safeServerName.test(name))) throw new AppServerError('codex_tools_not_restricted');
        for (const name of names) disabledMcpServers.add(name);
        handle.stop();
        handle = launch();
        agent = await handle.ready;
        if ((await restricted(handle, cwd)).length) throw new AppServerError('codex_tools_not_restricted');
      }
      return handle;
    } catch (error) {
      handle.stop();
      throw error;
    }
  }

  function ensureServer() {
    if (!enabled) return Promise.reject(new AppServerError('codex_disabled'));
    touch();
    if (server?.isRunning()) return Promise.resolve(server);
    starting ??= startRestricted().then((handle) => {
      if (!enabled) {
        handle.stop();
        throw new AppServerError('codex_disabled');
      }
      server = handle;
      lastProblem = null;
      return handle;
    }, (error) => {
      agent = null;
      lastProblem = error.code ?? 'agent_error';
      throw error;
    }).finally(() => { starting = null; });
    return starting;
  }

  /** Project config layers can add MCP servers for one working directory. */
  async function ensureRestrictedFor(cwd, op) {
    let handle = await ensureServer();
    const names = await restricted(handle, cwd);
    if (!names.length) return handle;
    if (!names.every((name) => safeServerName.test(name))) throw new AppServerError('codex_tools_not_restricted');
    if ([...activeByThread.values()].some((other) => other !== op)) throw new AppServerError('host_busy');
    for (const name of names) disabledMcpServers.add(name);
    stopServer();
    handle = await ensureServer();
    if ((await restricted(handle, cwd)).length) throw new AppServerError('codex_tools_not_restricted');
    return handle;
  }

  function markRunning(op) {
    if (op.state !== 'accepted') return;
    op.state = 'running';
    op.updatedAt = now();
    try { saveLedger(); } catch { /* reconciliation uses the thread history */ }
    emit(op, { kind: 'state', state: 'running', turnId: op.turnId });
    op.timeout = setTimeout(() => interrupt(op, 'timeout'), settings.turnTimeoutMs);
    op.timeout.unref?.();
  }

  function interrupt(op, reason) {
    if (terminalStates.has(op.state) || op.interruptReason) return;
    op.interruptReason = reason;
    if (server?.isRunning() && op.turnId) {
      server.request('turn/interrupt', { threadId: op.threadId, turnId: op.turnId }).catch(() => {});
    }
    // A turn that ignores the interrupt ends with its process.
    op.interruptTimer = setTimeout(() => {
      if (terminalStates.has(op.state)) return;
      finish(op, 'interrupted', reason);
      stopServer();
    }, settings.interruptGraceMs);
    op.interruptTimer.unref?.();
  }

  async function execute(op, text) {
    let issued = false;
    try {
      const first = await ensureServer();
      const { thread } = await first.request('thread/read', { threadId: op.threadId, includeTurns: false });
      // A turn someone else started in this process must not get a second writer.
      if (thread?.status?.type === 'active') throw new AppServerError('thread_busy');
      const handle = await ensureRestrictedFor(thread?.cwd, op);
      const resumed = await handle.request('thread/resume', {
        threadId: op.threadId, approvalPolicy: 'never', approvalsReviewer: 'user', sandbox: 'read-only', excludeTurns: true,
      }, { timeoutMs: 60000 });
      if (resumed?.thread?.status?.type === 'active') throw new AppServerError('thread_busy');
      if (resumed?.approvalPolicy !== 'never' || resumed.approvalsReviewer !== 'user' ||
          resumed.sandbox?.type !== 'readOnly' || resumed.sandbox.networkAccess !== false) {
        handle.request('thread/unsubscribe', { threadId: op.threadId }).catch(() => {});
        throw new AppServerError('policy_not_applied');
      }
      if (!enabled) throw new AppServerError('codex_disabled');
      op.starting = true;
      issued = true;
      const started = await handle.request('turn/start', {
        threadId: op.threadId,
        clientUserMessageId: op.id,
        input: [{ type: 'text', text, text_elements: [] }],
        approvalPolicy: 'never',
        approvalsReviewer: 'user',
        sandboxPolicy: { type: 'readOnly', networkAccess: false },
      }, { timeoutMs: settings.startTimeoutMs });
      op.turnId ??= started?.turn?.id;
      if (!op.turnId) throw new AppServerError('agent_error');
      markRunning(op);
    } catch (error) {
      if (terminalStates.has(op.state)) return;
      if (!issued) {
        // Nothing reached Codex, so this operation can never run a turn.
        finish(op, 'failed', enabled ? failureCode(error) : 'codex_disabled');
        return;
      }
      // Codex may or may not have taken the turn. End that process, which also ends
      // every other turn in it, then ask the history.
      stopServer();
      // If the turn had already been seen running, stopping the process settled it.
      if (terminalStates.has(op.state)) return;
      op.state = 'unknown';
      await reconcile(op).catch(() => {});
      if (op.state === 'unknown') finish(op, 'unknown', 'delivery_unknown');
    }
  }

  /** A bounded history search never proves absence until the actual end. */
  function reconcile(op) {
    op.reconciling ??= (async () => {
      const handle = await ensureServer();
      let cursor = op.reconcileCursor ?? null;
      for (let page = 0; page < 10; page += 1) {
        const result = await handle.request('thread/turns/list', {
          threadId: op.threadId, limit: 10, sortDirection: 'desc', itemsView: 'full', ...(cursor ? { cursor } : {}),
        }, { timeoutMs: 30000 });
        if (!Array.isArray(result?.data)) throw new AppServerError('agent_error');
        for (const turn of result.data) {
          if ((turn.items ?? []).some((item) => item.type === 'userMessage' && item.clientId === op.id)) {
            op.turnId = turn.id;
            op.reconcileCursor = null;
            if (turn.status === 'completed') finish(op, 'completed');
            else if (turn.status === 'failed') finish(op, 'failed', 'turn_failed');
            else finish(op, 'interrupted', 'host_restarted');
            return;
          }
        }
        cursor = result.nextCursor ?? null;
        if (cursor !== null && typeof cursor !== 'string') throw new AppServerError('agent_error');
        op.reconcileCursor = cursor;
        if (!cursor) {
          finish(op, 'failed', 'not_delivered');
          return;
        }
      }
      // Release the active slot, but keep delivery checkable. The next explicit
      // check resumes at this cursor; a process restart safely searches again.
      finish(op, 'unknown', 'delivery_unknown');
    })().finally(() => { op.reconciling = null; });
    return op.reconciling;
  }

  /**
   * Replays what this connection missed, then streams. Both happen in `seq` order
   * on one connection, and the replay precedes the reply that reports `lastSeq`.
   */
  function attach(op, session, request) {
    // A position from an earlier run of this service says nothing about this one.
    const from = request.epoch === epoch && Number.isSafeInteger(request.afterSeq) && request.afterSeq >= 0 ? request.afterSeq : 0;
    flushDelta(op);
    op.subscribers.add(session);
    for (const event of op.events) {
      if (event.seq > from) push(op, session, event);
    }
    // `unavailable` tells the phone to rebuild this turn from the session history.
    return describe(op, { replay: op.evicted ? 'unavailable' : 'complete' });
  }

  function send(session, request) {
    const { operationId, threadId, text } = request;
    if (typeof operationId !== 'string' || !/^[A-Za-z0-9_-]{16,64}$/.test(operationId) ||
        typeof threadId !== 'string' || !uuid.test(threadId) || typeof text !== 'string' ||
        !text.trim() || Buffer.byteLength(text) > MAX_PROMPT_BYTES || text.includes('\u0000')) {
      return { error: 'invalid_request' };
    }
    const deviceId = session.deviceId();
    const digest = createHash('sha256').update(`${threadId}\n${text}`).digest('base64url');
    const existing = operations.get(operationId);
    if (existing) {
      if (existing.deviceId !== deviceId || existing.digest !== digest) return { error: 'operation_conflict' };
      const known = { ...attach(existing, session, request), duplicate: true };
      // A record left open by an earlier run is settled from history; the result is pushed.
      if (existing.state === 'unknown' && enabled) void reconcile(existing).catch(() => {});
      return known;
    }
    // Everything from the lookup above to the reservation below runs without yielding.
    if (!enabled) return { error: 'codex_disabled' };
    if (activeByThread.has(threadId)) return { error: 'thread_busy' };
    if (activeCount() >= settings.maxActiveTurns) return { error: 'host_busy' };
    pruneExpired();
    // A record inside its idempotency window is never dropped to make room: a retry
    // of that operation would run a second turn. New work waits instead.
    if (operations.size >= settings.maxOperations) return { error: 'operation_limit' };
    const op = {
      id: operationId, deviceId, threadId, digest, state: 'accepted', turnId: null, error: null,
      createdAt: now(), updatedAt: now(), events: [], nextSeq: 1, eventBytes: 0, subscribers: new Set(), streamed: new Map(),
    };
    operations.set(operationId, op);
    activeByThread.set(threadId, op);
    try {
      // The record is durable before Codex is asked to do anything.
      saveLedger();
    } catch {
      operations.delete(operationId);
      activeByThread.delete(threadId);
      return { error: 'storage_failed' };
    }
    const result = { ...attach(op, session, {}), duplicate: false };
    void execute(op, text);
    return result;
  }

  async function get(session, request) {
    const op = operations.get(request.operationId);
    if (!op || op.deviceId !== session.deviceId()) return { error: 'unknown_operation' };
    if (op.state === 'unknown' && enabled) await reconcile(op).catch(() => {});
    return attach(op, session, request);
  }

  async function listSessions(request) {
    if (request.cursor !== undefined && (typeof request.cursor !== 'string' || request.cursor.length > 2000)) return { error: 'invalid_request' };
    const handle = await ensureServer();
    const page = await handle.request('thread/list', {
      limit: 10, sortKey: 'updated_at', sortDirection: 'desc', archived: false, ...(request.cursor ? { cursor: request.cursor } : {}),
    }, { timeoutMs: 30000 });
    const threads = (page?.data ?? []).filter((thread) => uuid.test(thread?.id));
    const next = typeof page?.nextCursor === 'string' && page.nextCursor.length <= 1200 ? page.nextCursor : undefined;
    // The page is Codex's, so long titles shrink until the whole page fits one frame.
    for (const [titleLimit, pathLimit] of [[80, 60], [40, 32], [16, 12]]) {
      const result = {
        sessions: threads.map((thread) => ({
          id: thread.id,
          title: clip(thread.name || thread.preview, titleLimit),
          cwd: displayPath(thread.cwd, pathLimit),
          updatedAt: Number(thread.updatedAt) || 0,
          busy: activeByThread.has(thread.id) || thread.status?.type === 'active',
        })),
        ...(next ? { nextCursor: next } : {}),
      };
      if (jsonBytes(result) <= MAX_MESSAGE_BYTES - 200) return result;
    }
    return { error: 'response_too_large' };
  }

  /**
   * History is paged from a snapshot taken on the first request, so a turn that
   * arrives while a phone is paging cannot shift, repeat or drop pieces. Older
   * segments continue from the cursor Codex returned with that snapshot.
   */
  async function takeSnapshot(session, threadId, older) {
    const handle = await ensureServer();
    const page = await handle.request('thread/turns/list', {
      threadId, limit: 2, sortDirection: 'desc', itemsView: 'full', ...(older ? { cursor: older } : {}),
    }, { timeoutMs: 30000 });
    const pieces = historyPieces(page?.data ?? []);
    const bytes = pieces.reduce((total, piece) => total + jsonBytes(piece), 0);
    if (bytes > settings.maxSnapshotBytes) throw new AppServerError('history_too_large');
    const snapshot = {
      id: randomBytes(12).toString('base64url'), deviceId: session.deviceId(), threadId, pieces, bytes, createdAt: now(),
      older: typeof page?.nextCursor === 'string' ? page.nextCursor : null, nextId: null,
    };
    const expiry = now() - settings.snapshotTtlMs;
    for (const [id, existing] of snapshots) {
      if (existing.createdAt < expiry) snapshots.delete(id);
    }
    let total = bytes;
    for (const existing of snapshots.values()) total += existing.bytes;
    // Oldest first. A phone whose snapshot is dropped restarts its history from the top.
    while (snapshots.size && (snapshots.size >= settings.maxSnapshots || total > settings.maxSnapshotTotalBytes)) {
      const [oldestId, oldest] = snapshots.entries().next().value;
      total -= oldest.bytes;
      snapshots.delete(oldestId);
    }
    snapshots.set(snapshot.id, snapshot);
    return snapshot;
  }

  function liveSnapshot(session, threadId, id) {
    const snapshot = snapshots.get(id);
    if (!snapshot || snapshot.deviceId !== session.deviceId() || snapshot.threadId !== threadId ||
        snapshot.createdAt < now() - settings.snapshotTtlMs) return null;
    return snapshot;
  }

  async function readSession(session, request) {
    if (typeof request.threadId !== 'string' || !uuid.test(request.threadId)) return { error: 'invalid_request' };
    let snapshot;
    let index = 0;
    if (request.cursor === undefined) {
      snapshot = await takeSnapshot(session, request.threadId, null);
    } else {
      const position = decodeCursor(request.cursor);
      snapshot = liveSnapshot(session, request.threadId, position.s);
      if (!snapshot || position.i > snapshot.pieces.length) return { error: 'cursor_expired' };
      index = position.i;
      if (index === snapshot.pieces.length) {
        if (!snapshot.older) return { threadId: request.threadId, entries: [] };
        // A repeated request for the same older segment gets the segment it got before.
        const following = snapshot.nextId && liveSnapshot(session, request.threadId, snapshot.nextId);
        const previous = snapshot;
        snapshot = following || await takeSnapshot(session, request.threadId, previous.older);
        previous.nextId = snapshot.id;
        index = 0;
      }
    }
    const entries = [];
    let used = 0;
    while (index < snapshot.pieces.length) {
      const size = jsonBytes(snapshot.pieces[index]) + 1;
      if (entries.length && used + size > MAX_MESSAGE_BYTES - 500) break;
      entries.push(snapshot.pieces[index]);
      used += size;
      index += 1;
    }
    const more = index < snapshot.pieces.length || snapshot.older;
    return { threadId: request.threadId, entries, ...(more ? { nextCursor: encodeCursor({ s: snapshot.id, i: index }) } : {}) };
  }

  function publicStatus() {
    return {
      protocol: codexProtocol, enabled, readOnly: true, approvals: 'declined', maxPromptBytes: MAX_PROMPT_BYTES,
    };
  }

  async function handle(request, session) {
    try {
      let result;
      switch (request.type) {
        case 'codex.status':
          result = publicStatus();
          break;
        case 'codex.turn.send':
          result = send(session, request);
          break;
        case 'codex.turn.get':
          result = await get(session, request);
          break;
        case 'codex.sessions.list':
          result = await listSessions(request);
          break;
        case 'codex.session.read':
          result = await readSession(session, request);
          break;
        default:
          result = { error: 'unsupported_request' };
      }
      return jsonBytes(result) > MAX_MESSAGE_BYTES - 100 ? { error: 'response_too_large' } : result;
    } catch (error) {
      return { error: failureCode(error) };
    }
  }

  return {
    handle,
    epoch,
    detach(session) {
      for (const op of operations.values()) op.subscribers.delete(session);
    },
    /** Local management only: the control socket, never a phone, reaches this. */
    configure({ enabled: nextEnabled, bin: nextBin }) {
      if (nextBin !== undefined) bin = nextBin || undefined;
      enabled = Boolean(nextEnabled);
      if (!enabled) {
        for (const op of [...activeByThread.values()]) {
          op.interruptReason ??= 'codex_disabled';
          if (op.state === 'running') finish(op, 'interrupted', 'codex_disabled');
        }
        stopServer('codex_disabled');
        snapshots.clear();
      }
      lastProblem = null;
    },
    localStatus() {
      const path = resolveCodexBin({ env, configuredBin: bin });
      return {
        enabled, bin: path, running: Boolean(server?.isRunning()), userAgent: agent?.userAgent ?? null,
        problem: path ? lastProblem : 'codex_unavailable', activeTurns: activeCount(),
        disabledMcpServers: [...disabledMcpServers],
      };
    },
    stop() {
      clearTimeout(idleTimer);
      for (const op of operations.values()) {
        clearTimeout(op.timeout);
        clearTimeout(op.interruptTimer);
        clearTimeout(op.deltaTimer);
        clearTimeout(op.evict);
      }
      enabled = false;
      // Resolves once the Codex process has exited.
      return stopServer();
    },
  };
}
