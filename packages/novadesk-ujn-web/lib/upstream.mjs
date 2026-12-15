import { BROWSER_USER_AGENT, WEBVPN_ORIGIN } from './settings.mjs';
import { CATEGORY, classifyUpstream, openAIError, signInExpiredResponse, unreachableResponse } from './errors.mjs';
import { normalizeBaseURL, resolveUpstreamUrl } from './url.mjs';
import { t } from './i18n.mjs';

const BODY_FIELDS = [
  'model',
  'messages',
  'stream',
  'max_tokens',
  'tools',
  'tool_choice',
  'temperature',
  'stop',
  'stream_options',
];

const DROPPED_HEADERS = new Set(['content-encoding', 'content-length', 'transfer-encoding', 'connection']);

const expiredMessage = () =>
  t(
    'The campus sign-in is no longer valid. Sign in again in your browser and paste a fresh Cookie header.',
    '校园登录状态已失效。请在浏览器中重新登录后，粘贴新的 Cookie 请求头。',
  );

const unreachableMessage = () =>
  t(
    'Could not reach the campus service. Check the campus network and make sure .ujn.edu.cn is not sent through a proxy.',
    '无法连接校园服务。请检查校园网络，并确认 .ujn.edu.cn 没有走代理。',
  );

const timeoutMessage = () =>
  t('The campus service did not answer in time.', '校园服务响应超时。');

export function upstreamHeaders(session, { json = false } = {}) {
  const { cookie, token } = session;
  const headers = {
    accept: 'application/json',
    'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8',
    origin: WEBVPN_ORIGIN,
    referer: `${WEBVPN_ORIGIN}/`,
    'user-agent': BROWSER_USER_AGENT,
    cookie,
    authorization: `Bearer ${token}`,
  };
  if (json) headers['content-type'] = 'application/json';
  return headers;
}

function unsupportedParts(messages) {
  for (const message of messages) {
    const content = message?.content;
    if (typeof content === 'string' || content === undefined || content === null) continue;
    if (!Array.isArray(content)) return true;
    for (const part of content) {
      if (!part || typeof part !== 'object') return true;
      const type = part.type;
      if (type === undefined ? typeof part.text !== 'string' : type !== 'text') return true;
    }
  }
  return false;
}

/**
 * Keep only what the campus endpoint accepts. Everything else is dropped —
 * `reasoning_effort` above all, which the upstream rejects for some models.
 */
export function sanitizeBody(body, { allowTools = true } = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, status: 400, message: 'The request body must be a JSON object.' };
  }
  if (typeof body.model !== 'string' || body.model.trim() === '') {
    return { ok: false, status: 400, message: 'The request body needs a model id.' };
  }
  if (!Array.isArray(body.messages) || body.messages.some((message) => !message || typeof message !== 'object')) {
    return { ok: false, status: 400, message: 'The request body needs a messages array of objects.' };
  }
  if (unsupportedParts(body.messages)) {
    return {
      ok: false,
      status: 400,
      message: t(
        'This campus model takes text only; images and other attachments are not supported.',
        '该校园模型仅支持文本输入，不支持图片或其他附件。',
      ),
    };
  }
  if (!allowTools && (body.tools !== undefined || body.functions !== undefined)) {
    return {
      ok: false,
      status: 400,
      message: t(
        'Tool calling is turned off by the plugin option allow-tools; switch it on under Plugin options on the UJN Web provider page.',
        '插件选项 allow-tools 已关闭工具调用；在 UJN Web 供应商页面的「插件选项」里打开它。',
      ),
    };
  }
  const sanitized = {};
  for (const field of BODY_FIELDS) {
    if (body[field] !== undefined) sanitized[field] = body[field];
  }
  return { ok: true, body: sanitized };
}

function cleanedHeaders(headers) {
  const result = new Headers();
  for (const [name, value] of headers) {
    if (!DROPPED_HEADERS.has(name.toLowerCase())) result.set(name, value);
  }
  return result;
}

function passthrough(response, body = response.body) {
  return new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers: cleanedHeaders(response.headers),
  });
}

async function translateResponse(response) {
  const status = response.status;
  if (status === 302 || status === 401 || status === 403) {
    await response.body?.cancel();
    return signInExpiredResponse(expiredMessage());
  }
  if (status >= 500) {
    const text = await response.text();
    if (classifyUpstream(status, text) === CATEGORY.EXPIRED) return signInExpiredResponse(expiredMessage());
    return passthrough(response, text);
  }
  return passthrough(response);
}

export function modelsUrl(session) {
  const base = normalizeBaseURL(session.baseURL);
  return resolveUpstreamUrl(base, `${base}/models`, session.hostQuery).url;
}

/**
 * The loader's fetch: rewrite a NovaDesk request into a campus request and
 * translate the answer back, including the sign-in state.
 */
export async function forward(input, init, session, options = {}) {
  const { requestTimeoutMs = 570000, allowTools = true, fetchFn = globalThis.fetch } = options;
  const request = new Request(input, init);

  let resolved;
  try {
    resolved = resolveUpstreamUrl(session.baseURL, request.url, session.hostQuery);
  } catch (error) {
    return openAIError(error.status || 400, error.message);
  }

  const method = request.method.toUpperCase();
  if (resolved.kind === 'chat' && method !== 'POST') return openAIError(405, 'Method not allowed');
  if (resolved.kind === 'models' && method !== 'GET') return openAIError(405, 'Method not allowed');

  let body;
  if (resolved.kind === 'chat') {
    let parsed;
    try {
      parsed = JSON.parse((await request.text()) || '{}');
    } catch {
      return openAIError(400, 'The request body is not valid JSON.');
    }
    const sanitized = sanitizeBody(parsed, { allowTools });
    if (!sanitized.ok) return openAIError(sanitized.status, sanitized.message);
    body = JSON.stringify(sanitized.body);
  }

  const timeout = AbortSignal.timeout(requestTimeoutMs);
  const signal = request.signal ? AbortSignal.any([request.signal, timeout]) : timeout;

  let response;
  try {
    response = await fetchFn(resolved.url, {
      method,
      headers: upstreamHeaders(session, { json: resolved.kind === 'chat' }),
      body,
      redirect: 'manual',
      signal,
    });
  } catch (error) {
    if (request.signal?.aborted) throw error;
    if (timeout.aborted) return unreachableResponse(timeoutMessage(), 504);
    return unreachableResponse(unreachableMessage(), 502);
  }
  return translateResponse(response);
}

/** GET /api/models with the session's headers. Never follows redirects. */
export async function fetchModels(session, options = {}) {
  const { timeoutMs = 15000, signal, fetchFn = globalThis.fetch } = options;
  const timeout = AbortSignal.timeout(timeoutMs);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  let response;
  try {
    response = await fetchFn(modelsUrl(session), {
      method: 'GET',
      headers: upstreamHeaders(session),
      redirect: 'manual',
      signal: combined,
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    return { ok: false, category: CATEGORY.UNREACHABLE, status: 0, models: [] };
  }
  const status = response.status;
  if (status === 200) {
    let payload;
    try {
      payload = await response.json();
    } catch {
      return { ok: false, category: CATEGORY.OTHER, status, models: [] };
    }
    const models = Array.isArray(payload?.data) ? payload.data : null;
    if (!models) return { ok: false, category: CATEGORY.OTHER, status, models: [] };
    return { ok: true, category: null, status, models };
  }
  const text = status >= 500 ? await response.text() : '';
  await response.body?.cancel();
  return { ok: false, category: classifyUpstream(status, text), status, models: [] };
}

/** Sign-in check: a real model listing that must come back with at least one model. */
export async function verifySession(session, options = {}) {
  const result = await fetchModels(session, { timeoutMs: 15000, ...options });
  if (result.ok && result.models.length === 0) {
    return { ok: false, category: CATEGORY.OTHER, status: result.status, models: [] };
  }
  return result;
}
