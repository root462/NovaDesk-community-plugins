// Shared core: options, model entries and the request rewrite. Used by both entry points:
// index.mjs (a provider plugin) and hooks.mjs (a gateway request hook that filters an
// already-configured provider without signing in through the plugin).

import { sanitizeResponsesRequest, ShimError } from './sanitize.mjs';
import { createImageCompressor } from './images.mjs';

export { sanitizeResponsesRequest, ShimError, createImageCompressor };

export const PROVIDER = 'agentrouter';
export const PROVIDER_NAME = 'AgentRouter';
export const DEFAULT_SERVER_URL = 'https://agentrouter.org/v1';
export const RESPONSES_PATH = /\/responses$|\/responses\/(input_tokens|compact)$/;
export const DEFAULT_LIMIT = { context: 200000, output: 32000 };
export const CHAT_NPM = '@ai-sdk/openai-compatible';
export const RESPONSES_NPM = '@ai-sdk/openai';

export const DEFAULTS = {
  serverUrl: DEFAULT_SERVER_URL,
  apiStyle: 'responses', // 'responses' -> @ai-sdk/openai (POST /responses), 'chat' -> chat completions
  imageMode: 'lossy', // off | lossless | lossy
  imageQuality: 90,
  imageCacheBytes: 64 * 1024 * 1024,
  strict: false, // true: reject opaque Responses state with a 400 instead of passing it through
  discoverModels: true, // ask GET <serverUrl>/models for each account's model list
  declareProvider: true, // false: only filter (`plugin use` / gateway hooks), declare no provider
  models: null, // { "<model id>": { name?, limit?, capabilities? } } or ["id", ...]
  modelAllow: null, // substrings or /regex/ applied to discovered ids
  modelDeny: null,
  modelApi: null, // { "<id or /regex/>": "responses" | "chat" }
  hookProviders: ['agentrouter'], // gateway hook acts only on these providers; [] = every provider
  logStats: false, // write per-request counters to the novadesk log (never message content)
};

export const npmForApi = (style) => (style === 'chat' ? CHAT_NPM : RESPONSES_NPM);

export function listOf(value) {
  if (Array.isArray(value)) return value.filter((entry) => typeof entry === 'string' && entry !== '');
  if (typeof value === 'string' && value !== '') return [value];
  return [];
}

export function patternMatches(id, patterns) {
  const lower = id.toLowerCase();
  return listOf(patterns).some((pattern) => {
    const asRegex = /^\/(.*)\/([a-z]*)$/.exec(pattern);
    if (asRegex) {
      try {
        return new RegExp(asRegex[1], asRegex[2]).test(id);
      } catch {
        return false;
      }
    }
    return lower.includes(pattern.toLowerCase());
  });
}

/** Options come from plugins.json / `novadesk plugin options`; every invalid value falls back. */
export function normalizeOptions(raw, { onWarning = () => {} } = {}) {
  const input = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const options = { ...DEFAULTS };
  const warn = (message) => {
    try { onWarning(message); } catch { /* ignore */ }
  };

  if (typeof input.serverUrl === 'string' && /^https?:\/\//.test(input.serverUrl)) {
    options.serverUrl = input.serverUrl.replace(/\/+$/, '');
  } else if (input.serverUrl != null) warn('serverUrl must be an http(s) URL; using the default');

  if (input.apiStyle === 'responses' || input.apiStyle === 'chat') options.apiStyle = input.apiStyle;
  else if (input.apiStyle != null) warn('apiStyle must be "responses" or "chat"; using "responses"');

  if (['off', 'lossless', 'lossy'].includes(input.imageMode)) options.imageMode = input.imageMode;
  else if (input.imageMode != null) warn('imageMode must be off, lossless or lossy; using "lossy"');

  if (Number.isInteger(input.imageQuality) && input.imageQuality >= 1 && input.imageQuality <= 100) {
    options.imageQuality = input.imageQuality;
  } else if (input.imageQuality != null) warn('imageQuality must be an integer 1..100; using 90');

  const cacheBytes = input.imageCacheBytes
    ?? (Number.isInteger(input.imageCacheMiB) ? input.imageCacheMiB * 1024 * 1024 : null);
  if (Number.isSafeInteger(cacheBytes) && cacheBytes >= 0 && cacheBytes <= 512 * 1024 * 1024) {
    options.imageCacheBytes = cacheBytes;
  } else if (input.imageCacheBytes != null || input.imageCacheMiB != null) {
    warn('imageCacheBytes must be 0..536870912; using 64 MiB');
  }

  if (typeof input.strict === 'boolean') options.strict = input.strict;
  else if (input.strict != null) warn('strict must be true or false; using false');
  options.logStats = input.logStats === true;
  if (input.discoverModels === false) options.discoverModels = false;
  if (input.declareProvider === false) options.declareProvider = false;

  if (input.models && typeof input.models === 'object' && !Array.isArray(input.models)) {
    options.models = input.models;
  } else if (Array.isArray(input.models)) {
    options.models = Object.fromEntries(listOf(input.models).map((id) => [id, {}]));
  }

  options.modelAllow = listOf(input.modelAllow);
  options.modelDeny = listOf(input.modelDeny);
  options.modelApi = input.modelApi && typeof input.modelApi === 'object' && !Array.isArray(input.modelApi)
    ? input.modelApi
    : null;
  options.hookProviders = Object.hasOwn(input, 'hookProviders')
    ? listOf(input.hookProviders)
    : [...DEFAULTS.hookProviders];

  return options;
}

/** "agentrouter/gpt-6-astra" -> "agentrouter"; "" when the id carries no provider part. */
export function providerOfModel(model) {
  if (typeof model !== 'string') return '';
  const slash = model.indexOf('/');
  return slash > 0 ? model.slice(0, slash) : '';
}

/** Per-model API style: the last matching `modelApi` entry wins, otherwise the plugin default. */
export function apiStyleFor(id, options) {
  let style = options.apiStyle;
  for (const [pattern, value] of Object.entries(options.modelApi ?? {})) {
    if ((value === 'chat' || value === 'responses') && patternMatches(id, [pattern])) style = value;
  }
  return style;
}

/** Model entry for ids discovered from GET /models; override any field with the `models` option. */
export function modelEntry(id, options, patch = {}) {
  const reasoning = /o[134](-|$)|gpt-5|gpt-6|claude|gemini|deepseek|glm|qwen3|grok|thinking|reason/i.test(id);
  const base = {
    name: id,
    api: { id, npm: npmForApi(apiStyleFor(id, options)) },
    limit: { ...DEFAULT_LIMIT, ...(patch.limit ?? {}) },
    capabilities: {
      reasoning,
      toolcall: true,
      attachment: true,
      input: { text: true, image: true, pdf: false },
      output: { text: true, image: false },
      ...(patch.capabilities ?? {}),
    },
  };
  const { limit: _limit, capabilities: _capabilities, ...rest } = patch;
  return { ...base, ...rest };
}

export function decodeBody(body) {
  if (typeof body === 'string') return body;
  if (body instanceof Uint8Array) return new TextDecoder().decode(body);
  if (body instanceof ArrayBuffer) return new TextDecoder().decode(new Uint8Array(body));
  return null;
}

/** Vendor-shaped 400 for states the shim refuses to forward (mirrors upstream status codes). */
export function apiErrorResponse(error) {
  const body = {
    error: {
      message: error.message,
      type: 'invalid_request_error',
      code: error.code ?? 'invalid_request_error',
      param: error.param ?? null,
    },
  };
  return new Response(JSON.stringify(body), {
    status: error.status ?? 400,
    headers: { 'content-type': 'application/json' },
  });
}

/** Compressor bound to the image options; imageMode "off" still returns a callable. */
export function createCompressor(options, onEncoderFailure = () => {}) {
  return createImageCompressor({
    imageMode: options.imageMode,
    imageQuality: options.imageQuality,
    imageCacheBytes: options.imageCacheBytes,
    onEncoderFailure,
  });
}

/**
 * The shim proper: rewrite one Responses body.
 * Returns null when the request should be sent untouched.
 */
export async function rewriteRequest({ request, bodyText, options, compressor, signal, log }) {
  const { body: cleaned, stats } = sanitizeResponsesRequest(request, { strict: options.strict });
  const compressed = await compressor(cleaned, { isCancelled: () => signal?.aborted === true });
  const changed = stats.reasoning_items_removed > 0 || stats.item_ids_removed > 0 || compressed.changed;
  if (!changed) {
    if (stats.opaque_state_items > 0) {
      log('debug', `passed ${stats.opaque_state_items} opaque state item(s) through unchanged`);
    }
    return null;
  }
  const body = JSON.stringify(compressed.body);
  const images = compressed.stats;
  log(options.logStats ? 'info' : 'debug',
    `rewrote responses request: reasoning=${stats.reasoning_items_removed} ids=${stats.item_ids_removed}`
    + ` opaque=${stats.opaque_state_items} images=${images.images_converted}/${images.images_seen}`
    + ` bytes=${Buffer.byteLength(bodyText)}->${Buffer.byteLength(body)}`);
  return { body, object: compressed.body, stats, images };
}
