const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);

const ALLOWED_PATHS = new Map([
  ['/chat/completions', 'chat'],
  ['/models', 'models'],
]);

export function httpError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

export function normalizeBaseURL(value) {
  let url;
  try {
    url = new URL(String(value));
  } catch {
    throw httpError(400, 'The upstream base URL is not a valid URL.');
  }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && LOOPBACK.has(url.hostname))) {
    throw httpError(400, 'The upstream base URL must use https.');
  }
  if (url.search || url.hash) throw httpError(400, 'The upstream base URL must not carry a query or fragment.');
  const base = `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
  return base;
}

/**
 * The upstream a request URL from the user's browser points at: the origin,
 * the path up to the app's `/api`, and the single query marker the gateway
 * routes on. Anything else is refused — another origin, a page instead of an
 * API call, a query the plugin cannot reproduce — so a pasted URL can never
 * send the campus session anywhere but the campus gateway.
 */
export function upstreamFromRequestUrl(raw, origin) {
  let url;
  try {
    url = new URL(String(raw));
  } catch {
    return { ok: false, reason: 'invalid' };
  }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && LOOPBACK.has(url.hostname))) {
    return { ok: false, reason: 'scheme' };
  }
  let allowed;
  try {
    allowed = new URL(String(origin)).origin;
  } catch {
    return { ok: false, reason: 'origin' };
  }
  if (url.origin !== allowed) return { ok: false, reason: 'origin' };

  const at = url.pathname.indexOf('/api/');
  const basePath = at >= 0 ? url.pathname.slice(0, at + 4) : url.pathname.endsWith('/api') ? url.pathname : '';
  if (!basePath) return { ok: false, reason: 'path' };

  const markers = [...url.searchParams.keys()];
  if (markers.length !== 1 || url.search.includes('=')) return { ok: false, reason: 'query' };
  const hostQuery = markers[0];
  if (!/^[A-Za-z0-9._-]+$/.test(hostQuery)) return { ok: false, reason: 'query' };

  return { ok: true, baseURL: `${url.origin}${basePath}`, hostQuery };
}

/**
 * Map a request URL built by NovaDesk (base + path) onto the campus endpoint.
 * The path MUST come before the query string: the gateway routes on the path,
 * and a query placed first answers 405.
 */
export function resolveUpstreamUrl(baseURL, input, hostQuery) {
  const base = normalizeBaseURL(baseURL);
  const requested = new URL(typeof input === 'string' ? input : String(input?.url ?? input));
  if (requested.search || requested.hash) {
    throw httpError(400, 'The request URL must not carry a query or fragment.');
  }
  const baseURLObject = new URL(base);
  if (requested.origin !== baseURLObject.origin) throw httpError(404, 'Endpoint not found');
  if (!requested.pathname.startsWith(baseURLObject.pathname)) throw httpError(404, 'Endpoint not found');
  const relative = requested.pathname.slice(baseURLObject.pathname.length);
  const kind = ALLOWED_PATHS.get(relative);
  if (!kind) throw httpError(404, 'Endpoint not found');
  const query = String(hostQuery || '').trim();
  if (!query || /[?&=#]/.test(query)) throw httpError(400, 'The upstream host query is invalid.');
  return { kind, url: `${base}${relative}?${query}` };
}
