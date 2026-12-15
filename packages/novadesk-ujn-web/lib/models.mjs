import { CATEGORY } from './errors.mjs';
import { fetchModels } from './upstream.mjs';

const NPM = '@ai-sdk/openai-compatible';

export function mapModel(item, { baseURL, contextLimit, outputLimit }) {
  const id = String(item?.id ?? '');
  const reported = item?.max_model_len;
  const context = Number.isInteger(reported) && reported > 0 ? reported : contextLimit;
  return {
    id,
    name: id,
    api: { id, url: baseURL, npm: NPM },
    limit: { context, output: outputLimit },
    capabilities: {
      toolcall: true,
      reasoning: true,
      attachment: false,
      input: { text: true },
      output: { text: true },
    },
    cost: { input: 0, output: 0, cache: { read: 0, write: 0 } },
    status: 'active',
  };
}

export function modelsMap(items, options) {
  const entries = {};
  for (const item of items) {
    const model = mapModel(item, options);
    if (model.id) entries[model.id] = model;
  }
  return entries;
}

export function createModelCache(ttlMs) {
  const store = new Map();
  return {
    get(key, now = Date.now()) {
      const hit = store.get(key);
      if (!hit) return null;
      if (now - hit.at >= ttlMs) {
        store.delete(key);
        return null;
      }
      return hit.value;
    },
    set(key, value, now = Date.now()) {
      store.set(key, { at: now, value });
      return value;
    },
    clear() {
      store.clear();
    },
  };
}

const defaultCache = createModelCache(600000);

/**
 * The campus model list, fetched at runtime and never hard-coded: the campus
 * side renames and disables models without notice.
 */
export async function listModels(session, options = {}) {
  const {
    contextLimit = 262144,
    outputLimit = 8192,
    ttlMs = 600000,
    refresh = false,
    signal,
    fetchFn = globalThis.fetch,
    cache = ttlMs === 600000 ? defaultCache : createModelCache(ttlMs),
    now = Date.now(),
  } = options;

  const key = `${session.id}|${session.baseURL}`;
  if (!refresh) {
    const cached = cache.get(key, now);
    if (cached) return { ok: true, category: null, status: 200, entries: cached, cached: true };
  }

  const result = await fetchModels(session, { signal, fetchFn });
  if (!result.ok) return { ok: false, category: result.category, status: result.status, entries: null };

  const entries = modelsMap(result.models, { baseURL: session.baseURL, contextLimit, outputLimit });
  cache.set(key, entries, now);
  return { ok: true, category: null, status: result.status, entries, cached: false };
}

export { CATEGORY };
