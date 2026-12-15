import { createHash } from 'node:crypto';
import { localCatalogUrl } from './catalog.mjs';
import { TURN_FIELD, canonicalModelId, modelTag } from './prompts.js';

// Bun sees session headers and lives across requests. A gateway middleware
// instance belongs to just one request and cannot be used as a session cache.
const LIMIT = 2048;
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const id = value => typeof value === 'string' ? value.trim() : undefined;

function conversation(body, ctx) {
  const metadata = body.metadata;
  let session = id(ctx.session) || id(body.conversation?.id) || id(body.conversation)
    || id(body.conversation_id) || id(metadata?.conversation_id) || id(body.thread_id)
    || id(body.session_id) || id(metadata?.session_id) || id(metadata?.thread_id);
  // Some Claude clients put a JSON-encoded session inside metadata.user_id.
  if (!session && ctx.protocol === 'anthropic' && id(metadata?.user_id)) {
    const user = metadata.user_id.trim();
    if (user.startsWith('{')) {
      try { session = id(JSON.parse(user)?.session_id); } catch {}
    } else session = user.match(/_session_([\w-]+)$/)?.[1];
  }
  const scope = [ctx.origin, ctx.key?.id, ctx.agent, ctx.caller?.agent, ctx.caller?.via, ctx.kind];
  if (session) return { key: digest([...scope, 'session', session]) };

  // Stateless clients often replay the whole history. Distinguish a fresh
  // opening from a continuation even when two chats start with the same text.
  const history = body.messages ?? body.contents ?? body.input;
  const messages = typeof history === 'string' ? [{ role: 'user', content: history }] : history;
  if (!Array.isArray(messages)) return;
  const first = messages.find(m => m?.role === 'user' || (ctx.protocol === 'gemini' && !m?.role && m?.parts));
  if (!first) return;
  let opening = first.content ?? first.parts;
  if (opening == null) return;
  // Replayed text can change from a string to blocks or lose cache markers.
  if (Array.isArray(opening)) {
    opening = opening.map(part => typeof part?.text === 'string' ? part.text : part);
    if (opening.length === 1) opening = opening[0];
  }
  const continued = body.previous_response_id || messages.some(m =>
    ['assistant', 'model', 'tool', 'function'].includes(m?.role) ||
    ['function_call', 'function_call_output', 'custom_tool_call_output'].includes(m?.type));
  return { key: digest([...scope, ctx.protocol, 'opening', opening]), fresh: !continued };
}

async function lastRoute(ctx, fetcher, model) {
  // Routing hasn't started yet. The local route endpoint still describes
  // the previous attempt, even when a group hides the member in the reply.
  const address = ctx.options?.gatewayAddress || process.env.NOVADESK_ADDR || '127.0.0.1:3425';
  const url = new URL('/v1/novadesk/route', localCatalogUrl(address));
  url.searchParams.set('session', ctx.session);
  const timeout = AbortSignal.timeout(200);
  const response = await fetcher(url, {
    redirect: 'error',
    signal: ctx.signal ? AbortSignal.any([ctx.signal, timeout]) : timeout
  });
  if (!response.ok) return;
  const { route } = await response.json();
  if (route?.done && canonicalModelId(route.asked) === model) return route;
}

export function createTracker(fetcher = fetch) {
  const last = new Map();
  return async (body, ctx, frequency) => {
    const model = canonicalModelId(id(ctx.model) || id(body?.model));
    if (!model || !body || Object.hasOwn(body, TURN_FIELD)) return;
    if (frequency !== 'first' && frequency !== 'first-or-switch') return;
    // The native Codex sign-in passthrough runs Bun without gateway middleware.
    if (ctx.path?.startsWith('/backend-api/codex/') && !model.includes('/')) return;
    if (ctx.protocol === 'chat' && !Array.isArray(body.messages)) return;
    const chat = conversation(body, ctx);
    if (!chat) return;
    const previous = last.get(chat.key);
    last.delete(chat.key);
    last.set(chat.key, model);
    if (last.size > LIMIT) last.delete(last.keys().next().value);
    if (!previous || chat.fresh) return;

    let skip = '*';
    if (frequency === 'first-or-switch') {
      if (previous !== model) return;
      let route;
      if (id(ctx.session)) {
        try { route = await lastRoute(ctx, fetcher, model); } catch { /* use the requested model */ }
      }
      if (route?.status >= 400) return;
      if (id(route?.model)) skip = modelTag(route.model);
    }
    // No session identifier, request text or provider name crosses this bridge.
    // The middleware consumes the hint before NovaDesk routes the request.
    body[TURN_FIELD] = skip;
    return body;
  };
}

let tracker, frequency;
export function configureTurns(state) {
  const next = state.enabled && Object.values(state.rules).some(r => r.enabled !== false) ? state.frequency : 'always';
  if (frequency === next) return;
  frequency = next;
  tracker = next === 'first' || next === 'first-or-switch' ? createTracker() : undefined;
}

export function onRequest(body, ctx) {
  return tracker?.(body, ctx, frequency);
}
