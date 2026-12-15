// Gateway request hook: filter Responses traffic for whatever provider is in use, with no
// plugin-side sign-in and no provider of its own. novadesk calls `onRequest` once per agent
// request, in Bun, before routing; returning an object replaces the request body.
//
// Same cleanup as the provider plugin (index.mjs), but it sees the *agent's* body: it acts on
// anything that already carries a Responses `input` array (Codex and other Responses clients).
// Other protocols pass through untouched, which is also what the upstream shim does for paths
// it does not rewrite.

import { normalizeOptions, createCompressor, rewriteRequest, providerOfModel, ShimError } from './src/core.mjs';

// One compressor per option set, so the image LRU survives across requests.
const compressors = new Map();

function compressorFor(options) {
  const key = `${options.imageMode}:${options.imageQuality}:${options.imageCacheBytes}`;
  let compressor = compressors.get(key);
  if (!compressor) {
    compressor = createCompressor(options);
    compressors.set(key, compressor);
  }
  return compressor;
}

/** Default: act on `agentrouter` only (and `agentrouter-plugin`, if novadesk renamed the id). */
function providerAllowed(options, model) {
  const allowed = options.hookProviders ?? [];
  if (!allowed.length) return true; // [] = every provider
  const provider = providerOfModel(model);
  if (!provider) return true; // an id without a provider part: cannot tell, so act
  const lower = provider.toLowerCase();
  return allowed.some((entry) => {
    const wanted = entry.toLowerCase();
    return lower === wanted || lower.startsWith(`${wanted}-`);
  });
}

export async function onRequest(body, ctx = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return undefined;
  // Only Responses-shaped conversation bodies have reasoning items and inline images to fix.
  if (!Array.isArray(body.input)) {
    ctx.report?.('skipped', 0);
    return undefined;
  }
  const options = normalizeOptions(ctx.options);
  // Other providers' Responses traffic keeps its reasoning items: their models need them, and
  // only AgentRouter's backend is the one that rejects them. `hookProviders: []` acts everywhere.
  if (!providerAllowed(options, ctx.model)) {
    ctx.report?.('skipped', 0);
    return undefined;
  }
  let rewrite;
  try {
    rewrite = await rewriteRequest({
      request: body,
      bodyText: JSON.stringify(body),
      options,
      compressor: compressorFor(options),
      signal: ctx.signal,
      log: () => {}, // hooks have no log channel; ctx.report carries the counters instead
    });
  } catch (error) {
    // A hook cannot reject a request: a strict-mode violation or a broken image is forwarded
    // unchanged rather than failing the turn.
    ctx.report?.(error instanceof ShimError ? 'invalid' : 'unavailable', 0);
    return undefined;
  }
  if (!rewrite) {
    ctx.report?.('empty', 0);
    return undefined;
  }
  ctx.report?.('ready', Buffer.byteLength(rewrite.body));
  return rewrite.object;
}
