/**
 * Session identity.
 *
 * Reuse the NovaDesk conversation session id from `chat.headers`
 * (input.sessionID — stable across turns of one conversation) instead of
 * generating a fresh UUID per request, which the reviewed plugin did and
 * which hurts caching and conversation continuity.
 *
 * A generated UUID is used ONLY as a fallback when NovaDesk supplies no
 * session id at all, and it is cached for the life of this process under a
 * single fallback key so repeated calls without a session id do not mint
 * a new identity every time.
 */

const byConversation = new Map<string, string>();

export const MUSE_SESSION_HEADER = "x-muse-session-id";

/** Return the stable session id for a NovaDesk conversation. */
export function resolveSessionId(novadeskSessionId?: string): string {
  if (novadeskSessionId) {
    const existing = byConversation.get(novadeskSessionId);
    if (existing) return existing;
    byConversation.set(novadeskSessionId, novadeskSessionId);
    return novadeskSessionId;
  }
  const fallback = byConversation.get("__fallback__");
  if (fallback) return fallback;
  const generated = crypto.randomUUID();
  byConversation.set("__fallback__", generated);
  return generated;
}

/** Test / diagnostics helper: how many conversation sessions are cached. */
export function cachedSessionCount(): number {
  return byConversation.size;
}

export function clearSessionCache(): void {
  byConversation.clear();
}
