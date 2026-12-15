import { isAbsolute } from 'node:path';
import { RuntimeClient, containsSecret } from './respire-runtime-client.mjs';
export { containsSecret, containsSecret as hasSecret } from './respire-runtime-client.mjs';

export const STORE_PREFIX = /^(?:记|存|记录|记住|remember)\s*[:：]\s*/i;
export const SKIP_PREFIX = /^(?:\/nomem|#nomem)(?=\s|$)/i;
export const bytes = text => Buffer.byteLength(text, 'utf8');
export const validId = id => typeof id === 'string' && /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(id);

export class Failure extends Error {
  constructor(code) { super(`Respire ${code}`); this.code = code; }
}

export function options(raw = {}) {
  const url = raw.runtimeUrl === undefined || raw.runtimeUrl === '' ? null : new URL(raw.runtimeUrl);
  // Explicit targets other than legacy defaults use only their explicit credential.
  if (url && (!['http:', 'https:'].includes(url.protocol) || !['127.0.0.1', '[::1]'].includes(url.hostname) ||
      url.href.includes('@') || url.search || url.hash || url.pathname !== '/')) throw new Failure('invalid');
  const o = { url: ['http://127.0.0.1:15169', 'http://[::1]:15169'].includes(url?.origin) ? '' : url?.href ?? '',
    project: raw.project ?? '', timeout: raw.requestTimeoutMs ?? 1500,
    maxBytes: raw.maxBytes ?? 8000, limit: raw.limit ?? 3, remember: raw.remember ?? true, capture: raw.capture ?? false,
    readOnly: raw.readOnly ?? false, archive: raw.archive ?? true, showMemoryStatus: raw.showMemoryStatus ?? false,
    stateDir: raw.stateDir ?? '', generationBaseUrl: raw.generationBaseUrl ?? '',
    generationModel: raw.generationModel ?? '', authorizationEnv: raw.authorizationEnv ?? 'RESPIRE_NOVADESK_AUTHORIZATION' };
  if (typeof o.project !== 'string' || o.project.length > 256 || /[\x00-\x1f\x7f]/.test(o.project) ||
      typeof o.remember !== 'boolean' || typeof o.capture !== 'boolean' ||
      !Number.isInteger(o.timeout) || o.timeout < 100 || o.timeout > 5000 ||
      !Number.isInteger(o.maxBytes) || o.maxBytes < 1024 || o.maxBytes > 32768 ||
      !Number.isInteger(o.limit) || o.limit < 1 || o.limit > 5) throw new Failure('invalid');
  for (const key of ['readOnly', 'archive', 'showMemoryStatus']) if (typeof o[key] !== 'boolean') throw new Failure('invalid');
  for (const key of ['stateDir', 'generationBaseUrl', 'generationModel', 'authorizationEnv']) if (typeof o[key] !== 'string' || o[key].length > 2048 || /[\x00-\x1f\x7f]/.test(o[key])) throw new Failure('invalid');
  if (o.stateDir && !isAbsolute(o.stateDir)) throw new Failure('invalid');
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(o.authorizationEnv)) throw new Failure('invalid');
  if (o.generationBaseUrl) {
    const generation = new URL(o.generationBaseUrl);
    if (generation.href.includes('@') || generation.search || generation.hash || !(generation.protocol === 'https:' ||
        generation.protocol === 'http:' && ['127.0.0.1', '[::1]'].includes(generation.hostname))) throw new Failure('invalid');
  }
  return o;
}

// Restricted operation arguments map to JSON routes; nothing executes a command.
export function runtimeCall(o, signal) {
  const runtime = new RuntimeClient({ ...(o.url ? { url: o.url, token: process.env.RESPIRE_NOVADESK_RUNTIME_TOKEN } : {}),
    signal, timeouts: { health: o.timeout, recall: o.timeout, write: o.timeout } });
  return async ([command, ...args]) => {
    signal?.throwIfAborted();
    if (['remember', 'update'].includes(command) && containsSecret(args)) throw new Failure('secret-content');
    const positional = [], fields = {};
    const allowed = {
      status: [], recall: ['titles', 'limit', 'project'], show: [], chain: ['depth'], prompt: [],
      tree: ['from', 'depth'], taxonomy: ['list'], 'agent-config': [], 'query-log': ['limit'],
      'diary-search': ['limit', 'max-chars', 'mode'], 'diary-fragment': ['neighbors', 'max-chars'],
      remember: ['title', 'importance', 'parent', 'project'], update: ['title', 'content', 'parent']
    }[command];
    if (!allowed) throw new Failure('invalid');
    for (let i = 0; i < args.length; i++) {
      if (!args[i].startsWith('--')) { positional.push(args[i]); continue; }
      const [key, inline] = args[i].slice(2).split(/=(.*)/s);
      if (!allowed.includes(key) || Object.hasOwn(fields, key)) throw new Failure('invalid');
      fields[key] = ['titles', 'list'].includes(key) ? true : inline ?? args[++i];
      if (fields[key] === undefined) throw new Failure('invalid');
    }
    const count = command === 'diary-fragment' ? 2 : ['recall', 'show', 'chain', 'remember', 'update', 'diary-search'].includes(command) ? 1 : 0;
    if (positional.length !== count || positional.some(value => !value.trim())) throw new Failure('invalid');
    if (['show', 'chain', 'update', 'diary-fragment'].includes(command) && !validId(positional[0])) throw new Failure('invalid');
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(fields)) if (!['titles', 'list'].includes(key)) query.set(key.replaceAll('-', '_'), value);
    const suffix = query.size ? '?' + query : '';
    await runtime.connect();
    if (!runtime.expectedScope && runtime.healthInfo.active_space_id) runtime.expectedScope = {
      account_id: runtime.healthInfo.account_id, instance_id: runtime.healthInfo.instance_id, generation: runtime.healthInfo.generation,
      data_dir: runtime.healthInfo.data_dir, space_id: runtime.healthInfo.active_space_id };
    let summary = {}, details;
    switch (command) {
      case 'status':
        summary = await runtime.health();
        break;
      case 'recall': {
        const result = await runtime.recall({ query: positional[0], top_k: Number(fields.limit ?? o.limit),
          ...(fields.project ? { project: fields.project } : {}) });
        if (!Array.isArray(result.hits)) throw new Failure('invalid');
        details = result.hits.map(hit => ({ ...hit.memory, score: hit.score }));
        break;
      }
      case 'show':
      case 'remember':
      case 'update': {
        const payload = Object.fromEntries(Object.entries(fields).map(([key, value]) => [key === 'parent' ? 'parent_id' : key, value]));
        if (command === 'remember') payload.content = positional[0];
        const entry = command === 'show' ? await runtime.request('GET', `/v1/memories/${positional[0]}`)
          : command === 'remember' ? await runtime.write(payload)
          : await runtime.request('PATCH', `/v1/memories/${positional[0]}`, payload);
        if (!validId(entry?.id) || typeof entry.content !== 'string') throw new Failure('invalid');
        summary = { id: entry.id }; details = { entry: { ...entry, kind: entry.category } };
        break;
      }
      case 'chain': details = await runtime.request('GET', `/v1/memories/${positional[0]}/chain${suffix}`); break;
      case 'prompt':
      case 'agent-config': summary = await runtime.request('GET', `/v1/${command}`); break;
      case 'diary-search':
      case 'diary-fragment':
        query.set(command === 'diary-search' ? 'query' : 'source_id', positional[0]);
        if (command === 'diary-fragment') query.set('fragment_id', positional[1]);
        details = await runtime.request('GET', `/v1/diary/${command === 'diary-search' ? 'search' : 'fragment'}?${query}`);
        break;
      default: details = await runtime.request('GET', `/v1/${command}${suffix}`);
    }
    signal?.throwIfAborted();
    return { status: 'ok', summary, details };
  };
}

export function receipt(doc) {
  if (doc.status === 'ok' && validId(doc.summary?.id)) return { status: 'stored', id: doc.summary.id };
  return { status: 'uncertain', message: 'The result is unconfirmed and it may already have been written; check the store first — automatic retries are forbidden.' };
}
