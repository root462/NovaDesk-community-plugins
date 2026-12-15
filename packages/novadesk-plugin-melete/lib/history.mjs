import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { zstdDecompressSync } from 'node:zlib';

export const roots = () => ({
  dsh: path.join(process.env.DSH_HOME || path.join(os.homedir(), '.dsh'), 'sessions'),
  codex: process.env.CODEX_HOME || path.join(os.homedir(), '.codex'),
});

export function redact(s) {
  return String(s || '')
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[邮箱]')
    .replace(/\b(?:sk|pk|ghp|gho|xox[abp])[-_][A-Za-z0-9_-]{10,}/g, '[密钥]')
    .replace(/(?<!\d)(?:\+?86[- ]?)?1[3-9]\d{9}(?!\d)/g, '[电话]')
    .replace(/((?:api[_-]?key|authorization|access[_-]?token|password)["'\s:=]+)[^\s,}\]]{8,}/gi, '$1[密钥]');
}

const textOf = v => typeof v === 'string'
  ? v
  : Array.isArray(v)
    ? v.map(x => x?.text || x?.output || '').join('\n')
    : '';
const stamp = v => typeof v === 'number' ? v : Date.parse(v);

function identityLabel(value) {
  const label = typeof value === 'string' ? value.trim() : ''
  return /^[\p{L}\p{N}][\p{L}\p{N} ._/:+()@-]{0,99}$/u.test(label) && redact(label) === label ? label : ''
}

function identityKey(o, d) {
  const request = d.requestId ?? d.request_id ?? o.requestId
  const turn = d.turnId ?? d.turn_id ?? o.turnId
  return request ? 'request:' + request : turn ? 'turn:' + turn : ''
}

function decode(buf, compressed) {
  if (!compressed) return buf.toString('utf8');
  // DSH writes concatenated zstd frames. Do not silently accept partial frames.
  let pos = 0, total = 0, frames = 0;
  const chunks = [];
  const need = count => { if (count < 0 || pos + count > buf.length) throw new Error('history-unreadable'); };
  while (pos < buf.length) {
    const start = pos;
    need(5);
    if (buf.readUInt32LE(pos) !== 0xfd2fb528) throw new Error('history-unreadable');
    pos += 4;
    const descriptor = buf[pos++];
    if (descriptor & 0x18) throw new Error('history-unreadable');
    const single = !!(descriptor & 0x20), checksum = !!(descriptor & 0x04);
    const dictBytes = [0, 1, 2, 4][descriptor & 3];
    const sizeFlag = descriptor >>> 6;
    const sizeBytes = sizeFlag === 0 ? (single ? 1 : 0) : [0, 2, 4, 8][sizeFlag];
    const headerBytes = (single ? 0 : 1) + dictBytes + sizeBytes;
    need(headerBytes);
    pos += headerBytes;
    let last = false;
    while (!last) {
      need(3);
      const block = buf.readUIntLE(pos, 3);
      pos += 3;
      last = !!(block & 1);
      const kind = (block >>> 1) & 3, size = block >>> 3;
      if (kind === 3 || size > 131072) throw new Error('history-unreadable');
      const bytes = kind === 1 ? 1 : size;
      need(bytes);
      pos += bytes;
    }
    if (checksum) { need(4); pos += 4; }
    const remaining = 128 * 1024 * 1024 - total;
    if (remaining <= 0) throw new Error('history-too-large');
    const decoded = zstdDecompressSync(buf.subarray(start, pos), { maxOutputLength: remaining });
    if (decoded.length > remaining) throw new Error('history-too-large');
    chunks.push(decoded);
    total += decoded.length;
    frames++;
  }
  if (!frames) throw new Error('history-unreadable');
  return Buffer.concat(chunks, total).toString('utf8');
}

function readLines(file, limit = null) {
  const st = fs.lstatSync(file);
  if (!st.isFile() || st.isSymbolicLink() || st.size > 64 * 1024 * 1024) throw new Error('history-too-large');
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    const b = Buffer.alloc(Math.min(st.size, limit ?? st.size));
    fs.readSync(fd, b, 0, b.length, 0);
    return decode(b, file.endsWith('.zstd')).split('\n');
  } finally {
    fs.closeSync(fd);
  }
}

const CAPABILITIES = {
  look: [
    'read', 'read_file', 'Read', 'view_file', 'view_file_outline', 'view_code_item',
    'grep', 'grep_search', 'Grep', 'glob', 'find_by_name', 'Glob', 'list_dir', 'LS',
    'read_image', 'read_browser', 'job_output', 'job_list', 'list_agents', 'list_bots',
    'list_models', 'team_task_list', 'team_task_get', 'list_resources', 'read_resource', 'search_files',
  ],
  change: [
    'write', 'write_file', 'write_to_file', 'Write', 'edit', 'edit_file',
    'replace_file_content', 'multi_replace_file_content', 'Edit', 'MultiEdit',
    'apply_patch', 'NotebookEdit',
  ],
  run: [
    'bash', 'Bash', 'run_command', 'shell', 'exec_command', 'write_stdin',
    'shell_command', 'command_status', 'send_command_input', 'job_kill',
    'manage_task', 'load_workspace_dependencies',
  ],
  verify: [
    'web_search', 'search_web', 'WebSearch', 'web_fetch', 'read_url_content',
    'WebFetch', 'browser_subagent',
  ],
  delegate: [
    'subagent', 'invoke_subagent', 'define_subagent', 'manage_subagents',
    'Task', 'Agent', 'spawn_teammate', 'spawn_agent', 'wait_agent', 'send_message',
    'message_bot', 'create_bot', 'team_task_create', 'team_task_update', 'swarm', 'run_workflow',
  ],
  ask: ['ask_user', 'ask_user_question', 'AskUserQuestion', 'ask_question', 'request_user_input'],
  plan: [
    'todo_write', 'TodoWrite', 'update_plan', 'update_steps', 'update_focus',
    'exit_plan_mode', 'create_goal', 'update_goal', 'get_goal', 'schedule',
  ],
  memory: ['remember', 'recall', 'session_search'],
  deliver: ['present', 'notify_user'],
  extend: ['skill', 'Skill', 'plugin_manager', 'call_mcp_tool', 'search_marketplace', 'list_plugin_accounts'],
};
const CAPABILITY_ORDER = ['look', 'change', 'run', 'verify', 'delegate', 'ask', 'plan', 'memory', 'deliver', 'extend'];
const CAPABILITY_LABELS = {
  look: '查看', change: '改动', run: '执行', verify: '求证', delegate: '分派',
  ask: '询问', plan: '计划', memory: '记忆', deliver: '交付', extend: '扩展', unknown: '未归类',
};
const CAP_OF = new Map(Object.entries(CAPABILITIES).flatMap(([cap, names]) => names.map(name => [name, cap])));
export const capabilityOf = name => CAP_OF.get(name) ?? 'unknown';

const pad2 = n => String(n).padStart(2, '0');
const dayOf = ms => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
};
const fmtDateTime = ms => {
  const d = new Date(ms);
  return `${dayOf(ms)} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
};

export function parseHistory(file, source, range) {
  const lines = readLines(file);
  const events = [];
  const tools = Object.create(null);
  const toolErrorsBy = Object.create(null);
  const callNames = new Map();
  const models = new Set();
  const userTimestamps = [];
  let turns = 0;
  let aborts = 0;
  let header = null, partial = false;
  const contexts = new Map();
  const modelTimeline = [];
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].trim()) continue;
    let o;
    try { o = JSON.parse(lines[i]); } catch { partial = true; continue; }
    if (i === 0) {
      header = source === 'dsh' ? o : o.payload;
      if (source === 'dsh' && (o.type !== 'session' || ![0, 4].includes(o.version))) throw new Error('unsupported-history-version');
      if (source === 'codex' && o.type !== 'session_meta') throw new Error('unsupported-history-version');
    }
    const time = stamp(source === 'dsh' ? o.time : o.timestamp);
    if (!Number.isFinite(time) || time < range.since || time > range.until) continue;
    const d = o.data || o.payload || {};
    const seq = source === 'dsh' ? Number(o.seq) || i : i + 1;
    const key = identityKey(o, d);
    if (source === 'dsh' && o.type === 'request/context' || source === 'codex' && o.type === 'turn_context') {
      const model = identityLabel(d.model);
      const agent = identityLabel(d.agentName ?? d.agent_name);
      if (model) {
        models.add(d.provider ? `${d.provider}/${model}` : model);
        if (modelTimeline.at(-1)?.model !== model) modelTimeline.push({ model, time, seq });
      }
      if (key && (model || agent)) {
          const prior = contexts.get(key);
          if (!contexts.has(key)) contexts.set(key, { model, agent });
          else if (prior?.model !== model || prior?.agent !== agent) contexts.set(key, null);
        }
    }
    let who, text, isFailure = false;
    if (source === 'dsh') {
      if (o.type === 'user/message' && (d.source?.kind === 'user' || (!d.source && d.role === 'user'))) {
        who = 'user';
        text = textOf(d.content);
      } else if (o.type === 'assistant/message') {
        who = 'assistant';
        text = textOf(d.message?.content);
      } else if (o.type === 'tool/call') {
        who = 'tool';
        const tName = d.name || '?';
        tools[tName] = (tools[tName] || 0) + 1;
        if (d.callId) callNames.set(String(d.callId), tName);
        text = `工具调用：${tName} ${typeof d.arguments === 'string' ? d.arguments : JSON.stringify(d.arguments || {})}`;
      } else if (o.type === 'tool/result') {
        who = 'tool';
        if (d.error) {
          isFailure = true;
          const callId = d.callId ?? d.message?.toolCallId ?? d.message?.content?.[0]?.toolCallId;
          const tName = callNames.get(String(callId)) || '?';
          toolErrorsBy[tName] = (toolErrorsBy[tName] || 0) + 1;
          text = `工具报错：${typeof d.error === 'string' ? d.error : JSON.stringify(d.error)}`;
        } else {
          text = textOf(d.message?.content) || '';
        }
      } else if (o.type === 'turn/end' && d.reason?.kind === 'aborted') {
        who = 'tool';
        isFailure = true;
        aborts++;
        text = '任务中止';
      }
    } else if (o.type === 'response_item') {
      if (d.type === 'message' && ['user', 'assistant'].includes(d.role)) {
        who = d.role;
        text = textOf(d.content);
      } else if (['function_call', 'custom_tool_call'].includes(d.type)) {
        who = 'tool';
        const tName = d.name || '?';
        tools[tName] = (tools[tName] || 0) + 1;
        if (d.call_id) callNames.set(String(d.call_id), tName);
        text = `工具调用：${tName} ${d.arguments || d.input || ''}`;
      } else if (['function_call_output', 'custom_tool_call_output'].includes(d.type)) {
        who = 'tool';
        text = textOf(d.output);
        if (/(?:error|failed|exit code [1-9]\d*|traceback|exception)/i.test(text)) {
          isFailure = true;
          const tName = callNames.get(String(d.call_id)) || '?';
          toolErrorsBy[tName] = (toolErrorsBy[tName] || 0) + 1;
        }
      }
    } else if (source === 'codex' && o.type === 'event_msg' && d.type === 'user_message') {
      who = 'user';
      text = d.message;
    } else if (source === 'codex' && o.type === 'event_msg' && d.type === 'turn_aborted') {
      who = 'tool';
      isFailure = true;
      aborts++;
      text = '任务中止';
    }
    if (!text || !who) continue;
    // Runtime instructions and review tasks are not the user's daily collaboration.
    if (who === 'user' && /^(<environment_context>|<user_instructions>|# AGENTS\.md|\[MELETE_REVIEW_TASK\])/.test(text.trim())) continue;
    const clean = redact(text);
    if (!clean.trim()) continue;
    const prev = events.at(-1);
    if (who === 'user' && prev?.who === who && prev.text === clean) continue;
    if (who === 'user') {
      turns++;
      userTimestamps.push(time);
    }
    const explicitModel = identityLabel(d.message?.model ?? d.model);
    const context = contexts.get(key);
    const actor = who === 'assistant' || who === 'tool';
    const model = actor ? explicitModel || context?.model || '' : '';
    const explicitAgent = identityLabel(d.message?.agentName ?? d.agentName ?? d.agent_name);
    const agent = actor ? explicitAgent || context?.agent || '' : '';
    const basis = (model && !explicitModel) || (agent && !explicitAgent) ? 'request' : 'event';
    if (who === 'assistant' && explicitModel) {
      models.add(explicitModel);
      if (modelTimeline.at(-1)?.model !== explicitModel) modelTimeline.push({ model: explicitModel, time, seq });
    }
    events.push({
      seq,
      ...(actor && (model || agent) ? { identity: { model, agent, basis } } : {}),
      time,
      who,
      text: clean.slice(0, 6000),
      clipped: clean.length > 6000,
      ...(isFailure ? { isFailure: true } : {}),
    });
  }
  if (!header?.id) throw new Error('missing-session-id');
  if (String(header.cwd || '').includes(`${path.sep}.melete${path.sep}`) || String(header.cwd || '').includes('melete-novadesk-private')) return null;
  return {
    id: String(header.id),
    project: path.basename(header.cwd || '') || '未命名项目',
    file,
    partial,
    events,
    meta: { models: [...models], modelTimeline, tools, toolErrorsBy, userTimestamps, turns, aborts },
  };
}

function walk(dir, depth, out) {
  if (depth < 0 || out.length >= 6000) return;
  let entries;
  try {
    if (!fs.lstatSync(dir).isDirectory() || /(?:^|[\/])private(?:[\/]|$)/i.test(fs.realpathSync(dir).replace(/^\/private\/(?=(?:var|tmp|etc)\/)/, '/'))) return;
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const f of entries) {
    if (out.length >= 6000) break;
    if (f.name.toLowerCase() === 'private') continue;
    const p = path.join(dir, f.name);
    if (f.isDirectory()) walk(p, depth - 1, out);
    else if (f.isFile() && /^(?:session(?:\.v\d+)?\.jsonl(?:\.zstd)?|rollout-.*\.jsonl)$/.test(f.name)) out.push(p);
  }
}

const CORRECTION_RE = /(?:先停|停一下|别再|撤回|改回来|我说的是|我没让|不对|弄错|理解错|先别|别动|别改|不用免责|别说教|\b(?:stop|undo|hold on|that's wrong|i said|i meant|don't do|no disclaimer)\b)/i;
const PIVOT_RE = /(?:但(?:是)?|不过|然而|改用|换成|\b(?:however|instead|but|although|rather)\b)/i;
const clipText = (v, n) => String(v || '').replace(/\s+/g, ' ').trim().slice(0, n);

export class HistoryScope {
  constructor({ source, root = roots()[source], since = 0, until = Date.now(), maxSessions = 24, onAccess = () => {} }) {
    if (!['dsh', 'codex'].includes(source) || !Number.isFinite(since) || !Number.isFinite(until) || since > until || !Number.isInteger(maxSessions) || maxSessions < 1) {
      throw new Error('invalid-history-scope');
    }
    this.source = source;
    this.root = root;
    this.range = { since, until };
    this.maxSessions = maxSessions;
    this.onAccess = onAccess;
    this.sessions = null;
    this.fullStats = null;
    this.accessed = new Set();
    this.readSeqs = new Map();
    this.skipped = 0;
  }

  *scan() {
    const files = [];
    if (this.source === 'dsh') walk(this.root, 2, files);
    else for (const d of ['sessions', 'archived_sessions']) walk(path.join(this.root, d), 4, files);
    this.onAccess({ kind: 'scan', done: 0, total: files.length });
    // Keep the richest parsed version per sessionId, then compute zero-token stats over ALL sessions
    // and select up to maxSessions (uniformly across time for long ranges > 90 days, newest otherwise).
    const allById = new Map();
    let scanned = 0;
    for (const file of files) {
      try {
        const s = parseHistory(file, this.source, this.range);
        const prev = s ? allById.get(s.id) : null;
        if (s?.events.some(e => e.who === 'user') && (!prev || prev.events.length < s.events.length)) allById.set(s.id, s);
      } catch {
        this.skipped++;
      }
      this.onAccess({ kind: 'scan', done: ++scanned, total: files.length });
      yield;
    }

    const allSessions = [...allById.values()].sort((a, b) => a.events.at(-1).time - b.events.at(-1).time);
    this.total = allSessions.length;
    this.fullStats = summarizeScopeStats(allSessions, this.range, this.source);

    let chosen = allSessions;
    if (allSessions.length > this.maxSessions) {
      const span = allSessions.at(-1).events.at(-1).time - allSessions[0].events[0].time;
      const longRange = (this.range.since > 0 && (this.range.until - this.range.since) > 90 * 86400_000) ||
        (this.range.since === 0 && span > 90 * 86400_000);
      if (longRange && this.maxSessions > 1) {
        chosen = Array.from({ length: this.maxSessions }, (_, idx) => {
          const pos = Math.round((idx * (allSessions.length - 1)) / (this.maxSessions - 1));
          return allSessions[pos];
        });
      } else {
        chosen = allSessions.slice(-this.maxSessions);
      }
    }

    this.sessions = chosen.slice().sort((a, b) => b.events.at(-1).time - a.events.at(-1).time);
    this.manifest = this.sessions.map(s => ({
      id: s.id,
      project: s.project,
      first: s.events[0].time,
      last: s.events.at(-1).time,
      messages: s.events.length,
      partial: s.partial,
    }));
  }

  stats() {
    this.load();
    return this.fullStats;
  }

  load() { if (!this.sessions) for (const _ of this.scan()) {} }

  async prepare(signal) {
    if (this.sessions) return;
    for (const _ of this.scan()) {
      if (signal?.aborted) throw new Error('cancelled');
      await new Promise(resolve => setImmediate(resolve));
    }
    if (signal?.aborted) throw new Error('cancelled');
  }

  list() {
    this.load();
    this.onAccess({ kind: 'list', total: this.total, selected: this.sessions.length, skipped: this.skipped });
    return {
      source: this.source,
      range: this.range,
      total: this.total,
      included: this.sessions.length,
      capped: this.total > this.sessions.length,
      unreadable: this.skipped,
      messages: this.sessions.reduce((n, s) => n + s.events.length, 0),
      readMessages: [...this.readSeqs.values()].reduce((n, s) => n + s.size, 0),
      clippedMessages: this.sessions.reduce((n, s) => n + s.events.filter(e => e.clipped).length, 0),
      sessions: this.manifest,
    };
  }

  recordRead(sessionId, seqs) {
    this.accessed.add(sessionId);
    if (!this.readSeqs.has(sessionId)) this.readSeqs.set(sessionId, new Set());
    for (const seq of seqs) this.readSeqs.get(sessionId).add(seq);
  }

  read({ sessionId, offset = 0, limit = 24 }) {
    this.load();
    const s = this.sessions.find(x => x.id === sessionId);
    if (!s) throw new Error('session-outside-scope');
    if (!Number.isInteger(offset) || offset < 0 || !Number.isInteger(limit) || limit < 1 || limit > 40) {
      throw new Error('invalid-history-page');
    }
    let size = 0;
    const items = [];
    for (const e of s.events.slice(offset, offset + limit)) {
      if (size + e.text.length > 24000 && items.length) break;
      items.push(e);
      size += e.text.length;
    }
    this.recordRead(s.id, items.map(e => e.seq));
    this.onAccess({ kind: 'read', sessionId: s.id, count: items.length, seqs: items.map(e => e.seq) });
    return {
      sessionId: s.id,
      project: s.project,
      items,
      nextOffset: offset + items.length < s.events.length ? offset + items.length : null,
      total: s.events.length,
      partial: s.partial,
    };
  }

  signals({ maxChars = 7000 } = {}) {
    this.load();
    const cap = Math.max(1000, Math.min(18000, Number(maxChars) || 7000));
    const buckets = [[], [], []];
    for (const s of this.sessions) {
      const chat = s.events.filter(e => e.who === 'user' || e.who === 'assistant');
      const aiOnly = chat.filter(e => e.who === 'assistant');
      const nearby = (event, kind, includeEvent) => {
        let next = 0;
        while (next < aiOnly.length && aiOnly[next].seq <= event.seq) next++;
        const before = aiOnly[next - 1];
        const after = aiOnly[next];
        const turns = [];
        if (before) turns.push({ role: 'ai_before', seq: before.seq, who: 'assistant', time: before.time, identity: before.identity, quote: clipText(before.text, 140) });
        if (includeEvent) turns.push({ role: kind, seq: event.seq, who: event.who, time: event.time, quote: clipText(event.text, 140) });
        if (after) turns.push({ role: 'ai_after', seq: after.seq, who: 'assistant', time: after.time, identity: after.identity, quote: clipText(after.text, 160) });
        return { kind, sessionId: s.id, project: s.project, source: this.source, turns };
      };
      for (const e of s.events) {
        if (e.who === 'user' && CORRECTION_RE.test(e.text)) {
          const item = nearby(e, 'correction', true);
          if (item.turns.some(t => t.role === 'ai_before') && item.turns.some(t => t.role === 'ai_after')) buckets[0].push(item);
        }
        if (e.isFailure) {
          const item = nearby(e, 'tool_failure', true);
          if (item.turns.some(t => t.role === 'ai_before' || t.role === 'ai_after')) buckets[1].push(item);
        }
        if (e.who === 'assistant' && e.text.length > 360) {
          const sentences = e.text.match(/[^。！？.!?\n]+[。！？.!?]?/g) || [e.text];
          const pivot = sentences.slice(1).find(line => PIVOT_RE.test(line));
          buckets[2].push({
            kind: 'ai_long_turn',
            sessionId: s.id,
            project: s.project,
            source: this.source,
            turns: [
              { role: 'ai_open', seq: e.seq, who: 'assistant', time: e.time, identity: e.identity, quote: clipText(sentences[0], 140) },
              ...(pivot ? [{ role: 'ai_pivot', seq: e.seq, who: 'assistant', time: e.time, identity: e.identity, quote: clipText(pivot, 140) }] : []),
            ],
          });
        }
      }
    }
    for (const bucket of buckets) {
      const reps = [...new Set([0, Math.floor(bucket.length / 2), bucket.length - 1])].filter(i => i >= 0 && i < bucket.length);
      bucket.splice(0, bucket.length, ...reps.map(i => bucket[i]), ...bucket.filter((_, i) => !reps.includes(i)));
    }
    const items = [];
    const readBySession = new Map();
    let used = 2;
    const maxLen = Math.max(...buckets.map(b => b.length), 0);
    for (let i = 0; i < maxLen; i++) {
      for (const bucket of buckets) {
        const entry = bucket[i];
        if (!entry) continue;
        const size = JSON.stringify(entry).length + 2;
        if (used + size > cap) continue;
        items.push(entry);
        used += size;
        if (!readBySession.has(entry.sessionId)) readBySession.set(entry.sessionId, []);
        readBySession.get(entry.sessionId).push(...entry.turns.map(t => t.seq));
      }
    }
    for (const [sessionId, seqs] of readBySession) {
      const uniq = [...new Set(seqs)];
      this.recordRead(sessionId, uniq);
      this.onAccess({ kind: 'read', sessionId, count: uniq.length, seqs: uniq });
    }
    return { source: this.source, count: items.length, budgetChars: cap, items };
  }

  evidence({ sessionId, seq, quote }) {
    this.load();
    const s = this.sessions.find(x => x.id === sessionId);
    const matches = s?.events.filter(x => x.seq === seq) || [];
    const e = matches.length === 1 ? matches[0] : null;
    const norm = t => String(t || '').replace(/\s+/g, '').replace(/[“”「」]/g, '');
    const q = redact(quote).slice(0, 1200);
    const verified = !!e && q.length >= 2 && norm(e.text).includes(norm(q));
    return {
      source: this.source,
      sessionId: String(sessionId || ''),
      seq: Number(seq),
      quote: q,
      verified,
      ...(verified ? { who: e.who, time: e.time, project: s.project, identity: { ...e.identity, ...(e.who !== 'user' ? { timeline: s.meta.modelTimeline.slice(0, 30) } : {}) } } : {}),
    };
  }

  context(sessionId, seq) {
    this.load();
    const s = this.sessions.find(x => x.id === sessionId);
    const i = s?.events.findIndex(x => x.seq === seq) ?? -1;
    return i < 0 ? null : s.events.slice(Math.max(0, i - 2), i + 3);
  }
}

export const historyTools = [
  {
    name: 'melete_history_list',
    description: '列出本次复盘允许读取的本 Agent 历史范围。必须先调用，再读取信号切片或按会话分页读取；不要猜测未返回的内容。',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'melete_history_signals',
    description: '提取本 Agent 范围内的 AI 行为高信噪比切片（用户纠偏打断三元组、工具报错/中止前后、AI 长回复转折），保留精确 sessionId 与 seq 坐标。',
    inputSchema: { type: 'object', properties: { maxChars: { type: 'integer' } }, additionalProperties: false },
  },
  {
    name: 'melete_history_read',
    description: '只读一段本次范围内的源历史，保留 sessionId、seq 和时间作为出处。nextOffset 非空表示还有下一页。',
    inputSchema: { type: 'object', properties: { sessionId: { type: 'string' }, offset: { type: 'integer' }, limit: { type: 'integer' } }, required: ['sessionId'], additionalProperties: false },
  },
];

export function callHistory(scope, name, args) {
  if (name === 'melete_history_list') return scope.list();
  if (name === 'melete_history_signals') return scope.signals(args || {});
  if (name === 'melete_history_read') return scope.read(args || {});
  throw new Error('tool-not-allowed');
}

export { CAPABILITY_ORDER, CAPABILITY_LABELS };

export function longestConsecutiveDays(dateStrings) {
  const sorted = [...new Set(dateStrings)].filter(Boolean).sort();
  if (!sorted.length) return 0;
  let best = 1;
  let cur = 1;
  for (let i = 1; i < sorted.length; i++) {
    const prev = Date.parse(sorted[i - 1] + 'T00:00:00Z');
    const next = Date.parse(sorted[i] + 'T00:00:00Z');
    if (Math.round((next - prev) / 86400_000) === 1) {
      cur++;
      if (cur > best) best = cur;
    } else {
      cur = 1;
    }
  }
  return best;
}

export function peakHourWindow(hours24) {
  if (!Array.isArray(hours24) || hours24.length !== 24 || !hours24.some(v => v > 0)) return '';
  let bestStart = 0;
  let bestSum = -1;
  for (let h = 0; h < 24; h++) {
    const sum = (hours24[h] || 0) + (hours24[(h + 1) % 24] || 0);
    if (sum > bestSum) {
      bestSum = sum;
      bestStart = h;
    }
  }
  return `${pad2(bestStart)}:00 – ${pad2((bestStart + 2) % 24)}:00`;
}

export function summarizeScopeStats(sessions, range = {}, provider = 'unknown') {
  const hours_24 = new Array(24).fill(0);
  const monthly_intensity = new Array(12).fill(0);
  const shichen_12 = new Array(12).fill(0);
  const activeDatesSet = new Set();
  const allTools = Object.create(null);
  const toolErrors = Object.create(null);
  const caps = {};
  const models = new Set();
  const projectsSet = new Set();
  const ignoredProjects = new Set(['', '?', '未知项目', '未命名项目', 'unknown']);

  let totalToolCalls = 0;
  let userMessages = 0;
  let maxTurns = 0;
  let totalAborts = 0;
  let earliestMs = 0;
  let latestMs = 0;
  let lateAnchor = null;
  let maxTurnAnchor = null;

  for (const s of sessions) {
    const m = s.meta || {};
    const pts = Array.isArray(m.userTimestamps) && m.userTimestamps.length
      ? m.userTimestamps
      : (s.events || []).filter(e => e.who === 'user').map(e => e.time);
    userMessages += pts.length;
    const turns = Number(m.turns) || pts.length;
    if (turns > maxTurns) maxTurns = turns;
    totalAborts += Number(m.aborts) || 0;
    for (const model of (m.models || [])) if (model) models.add(model);
    const proj = String(s.project || '').trim();
    if (proj && !ignoredProjects.has(proj)) projectsSet.add(proj);

    for (const ts of pts) {
      if (!Number.isFinite(ts) || ts <= 0) continue;
      const d = new Date(ts);
      const hr = d.getHours();
      hours_24[hr]++;
      monthly_intensity[d.getMonth()]++;
      shichen_12[Math.floor(((hr + 1) % 24) / 2)]++;
      activeDatesSet.add(dayOf(ts));
      if (!earliestMs || ts < earliestMs) earliestMs = ts;
      if (!latestMs || ts > latestMs) latestMs = ts;
    }

    const seenCaps = new Set();
    for (const [tool, cnt] of Object.entries(m.tools || {})) {
      allTools[tool] = (allTools[tool] || 0) + cnt;
      totalToolCalls += cnt;
      const cap = capabilityOf(tool);
      const entry = (caps[cap] ??= { calls: 0, sessions: 0, errors: 0, tools: Object.create(null) });
      entry.calls += cnt;
      entry.tools[tool] = (entry.tools[tool] || 0) + cnt;
      if (!seenCaps.has(cap)) { entry.sessions++; seenCaps.add(cap); }
    }
    for (const [tool, errCnt] of Object.entries(m.toolErrorsBy || {})) {
      toolErrors[tool] = (toolErrors[tool] || 0) + errCnt;
      const entry = caps[capabilityOf(tool)];
      if (entry) entry.errors += errCnt;
    }

    if (pts.length) {
      const anchorTs = s.events?.at(-1)?.time || Math.max(...pts);
      if (anchorTs > 0) {
        const ah = new Date(anchorTs).getHours();
        if (ah >= 0 && ah < 5 && (!lateAnchor || anchorTs > lateAnchor.ts)) {
          lateAnchor = { ts: anchorTs, time: fmtDateTime(anchorTs), turns, sessionId: s.id };
        }
        if (!maxTurnAnchor || turns > maxTurnAnchor.turns || (turns === maxTurnAnchor.turns && anchorTs > maxTurnAnchor.ts)) {
          maxTurnAnchor = { ts: anchorTs, time: fmtDateTime(anchorTs), turns, sessionId: s.id };
        }
      }
    }
  }

  const activeDates = [...activeDatesSet].sort();
  const activeDays = activeDates.length;
  const longestStreak = longestConsecutiveDays(activeDates);
  const startBound = (range.since || 0) > 0 ? range.since : earliestMs;
  const endBound = (range.until || 0) > 0 ? range.until : latestMs;
  const daysSpan = startBound > 0 && endBound >= startBound
    ? Math.max(1, Math.round((Date.parse(dayOf(endBound) + 'T00:00:00Z') - Date.parse(dayOf(startBound) + 'T00:00:00Z')) / 86400_000) + 1)
    : activeDays;

  const totalCapCalls = [...CAPABILITY_ORDER, 'unknown'].reduce((sum, cap) => sum + (caps[cap]?.calls || 0), 0);
  const topCapabilities = [...CAPABILITY_ORDER, 'unknown']
    .map(cap => {
      const calls = caps[cap]?.calls || 0;
      return { id: cap, label: CAPABILITY_LABELS[cap] || cap, calls, share_pct: totalCapCalls > 0 ? Math.round((calls / totalCapCalls) * 100) : 0 };
    })
    .filter(x => x.calls > 0)
    .sort((a, b) => b.calls - a.calls)
    .slice(0, 3);

  const topTools = Object.entries(allTools).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k]) => k);
  const chosenAnchor = lateAnchor || maxTurnAnchor;
  const anchor_moment = chosenAnchor ? { time: chosenAnchor.time, turns: chosenAnchor.turns, sessionId: chosenAnchor.sessionId } : null;

  return {
    rhythm: shichen_12,
    rhythmDetail: {
      hours_24,
      monthly_intensity,
      shichen_12,
      peak_window: peakHourWindow(hours_24),
      anchor_moment,
    },
    shareStats: {
      sessions: sessions.length,
      withUserInput: sessions.length,
      userMessages,
      toolCalls: totalToolCalls,
      activeDays,
      longestStreak,
      daysSpan,
      topTools,
      topCapabilities,
      modelsCount: models.size || null,
      models: [...models],
      maxTurns,
      aborts: totalAborts,
      projects: [...projectsSet].sort(),
    },
    toolbox: {
      v: 1,
      caps,
      unknown: Object.keys(caps.unknown?.tools || {}).sort().map(name => ({ name, calls: caps.unknown.tools[name], desc: '' })),
      errors: toolErrors,
      appeared: [],
      gone: [],
      idle: [],
      availableCount: Object.keys(allTools).length,
      plugins: [],
      skills: [],
      provider,
    },
    activeDates,
    earliest: earliestMs ? dayOf(earliestMs) : '',
    latest: latestMs ? dayOf(latestMs) : '',
  };
}
