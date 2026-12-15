'use strict';
const { normalizeHost, isPublicAddress } = require('./network');
const { request } = require('./network');

const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const MAX_PROMPT_CHARS = 20000;

function cleanText(value, max = 32000) {
  return String(value || '').slice(0, max)
    .replace(/\b(Bearer\s+)[A-Za-z0-9._~+/-]+=*/gi, '$1[redacted]')
    .replace(/((?:api[_-]?key|access[_-]?token|refresh[_-]?token|password|secret)\s*[:=]\s*)[^\s,;]+/gi, '$1[redacted]');
}

function validateBaseUrl(value, { allowedHosts = [], allowPrivateNetwork = false } = {}) {
  let url;
  try { url = new URL(String(value || '')); } catch { throw new Error('Relay base URL must be a complete HTTP(S) URL'); }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error('Relay base URL must not contain credentials, query parameters or a fragment');
  }
  const host = normalizeHost(url.hostname);
  const allow = new Set((allowedHosts || []).map(normalizeHost));
  if (!allow.has(host)) throw new Error(`Relay host ${host} must be explicitly listed with --allow-host`);
  if (url.protocol === 'http:' && !['localhost', '127.0.0.1', '::1'].includes(host)) {
    throw new Error('Non-loopback relay endpoints require HTTPS');
  }
  if (!allowPrivateNetwork && /^\d/.test(host) && !isPublicAddress(host)) {
    throw new Error('Private/reserved relay IPs require --allow-private');
  }
  url.pathname = url.pathname.replace(/\/+$/, '') + '/';
  return url;
}

class RelayClient {
  constructor({ baseUrl, apiKey, model = '', allowedHosts = [], allowPrivateNetwork = false, timeoutMs = 45000, transport = request } = {}) {
    if (typeof apiKey !== 'string' || !apiKey.trim()) throw new Error('Relay API key is not configured');
    this.baseUrl = validateBaseUrl(baseUrl, { allowedHosts, allowPrivateNetwork });
    this.apiKey = apiKey.trim();
    this.model = typeof model === 'string' ? model.trim().slice(0, 200) : '';
    this.timeoutMs = Math.max(1000, Math.min(60000, Number.isSafeInteger(timeoutMs) ? timeoutMs : 45000));
    this.transport = transport;
    this.networkPolicy = { allowedHosts: new Set([normalizeHost(this.baseUrl.hostname)]), allowPrivateNetwork: Boolean(allowPrivateNetwork), allowActiveMethods: true };
  }

  endpoint(relative) { return new URL(relative, this.baseUrl).href; }

  status() {
    return {
      enabled: true,
      mode: 'openai-compatible',
      endpoint: this.baseUrl.origin + this.baseUrl.pathname.replace(/\/$/, ''),
      defaultModel: this.model || null,
      credential: 'configured (value hidden)',
      callsMayBeBillable: true,
      promptsPersistedLocally: false,
    };
  }

  async #json(method, endpoint, body, signal) {
    const result = await this.transport(this.endpoint(endpoint), {
      method,
      headers: {
        authorization: `Bearer ${this.apiKey}`,
        accept: 'application/json',
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      timeoutMs: this.timeoutMs,
      maxBytes: MAX_RESPONSE_BYTES,
    }, signal, this.networkPolicy);
    if (result.status < 200 || result.status >= 300) throw new Error(`Relay returned HTTP ${result.status}; response body was not retained`);
    if (result.truncated) throw new Error(`Relay response exceeded ${MAX_RESPONSE_BYTES} bytes`);
    let parsed;
    try { parsed = JSON.parse(result.body); }
    catch { throw new Error('Relay returned invalid JSON'); }
    return parsed;
  }

  async listModels(signal) {
    const response = await this.#json('GET', 'models', null, signal);
    const models = (Array.isArray(response?.data) ? response.data : [])
      .map(item => typeof item?.id === 'string' ? cleanText(item.id, 200) : '')
      .filter(Boolean).slice(0, 200);
    return { endpoint: this.status().endpoint, models, count: models.length };
  }

  async complete(args, signal) {
    const prompt = typeof args.prompt === 'string' ? args.prompt : '';
    const system = typeof args.system === 'string' ? args.system : '';
    if (!prompt.trim() || prompt.length > MAX_PROMPT_CHARS) throw new Error(`prompt must contain 1..${MAX_PROMPT_CHARS} characters`);
    if (system.length > 10000) throw new Error('system must not exceed 10000 characters');
    const model = (args.model || this.model).trim();
    if (!model) throw new Error('Set a default relay model or provide an exact model ID from relay_list_models');
    const maxTokens = Number.isSafeInteger(args.maxTokens) ? Math.max(1, Math.min(4096, args.maxTokens)) : 1024;
    const messages = [];
    if (system.trim()) messages.push({ role: 'system', content: system });
    messages.push({ role: 'user', content: prompt });
    const response = await this.#json('POST', 'chat/completions', { model, messages, max_tokens: maxTokens, stream: false }, signal);
    const content = response?.choices?.[0]?.message?.content;
    let text = '';
    if (typeof content === 'string') text = content;
    else if (Array.isArray(content)) text = content.filter(part => part?.type === 'text' && typeof part.text === 'string').map(part => part.text).join('\n');
    if (!text) throw new Error('Relay response contained no text output');
    const usage = response.usage && typeof response.usage === 'object' ? {
      promptTokens: Number.isSafeInteger(response.usage.prompt_tokens) ? response.usage.prompt_tokens : null,
      completionTokens: Number.isSafeInteger(response.usage.completion_tokens) ? response.usage.completion_tokens : null,
      totalTokens: Number.isSafeInteger(response.usage.total_tokens) ? response.usage.total_tokens : null,
    } : null;
    return {
      model: cleanText(response.model || model, 200),
      text: cleanText(text),
      finishReason: cleanText(response.choices?.[0]?.finish_reason || '', 80) || null,
      usage,
      externalRequest: true,
      locallyPersisted: false,
    };
  }
}

function relayFromEnvironment(env = process.env, options = {}) {
  if (env.COFFUSIO_RELAY_ENABLED !== '1') return null;
  const baseUrl = env.COFFUSIO_RELAY_BASE_URL;
  const apiKey = env.COFFUSIO_RELAY_API_KEY;
  if (!baseUrl || !apiKey) throw new Error('Relay is enabled but COFFUSIO_RELAY_BASE_URL or COFFUSIO_RELAY_API_KEY is missing');
  return new RelayClient({ baseUrl, apiKey, model: env.COFFUSIO_RELAY_MODEL || '', ...options });
}

module.exports = { RelayClient, relayFromEnvironment, validateBaseUrl, MAX_RESPONSE_BYTES, MAX_PROMPT_CHARS };
