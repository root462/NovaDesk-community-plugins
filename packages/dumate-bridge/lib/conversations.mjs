import { createHash } from "node:crypto";

// Adapted from the room reuse in the MIT-licensed Tabbit plugin
// (novadesk-community/plugins, packages/tabbit): a DuMate session keeps the
// conversation server-side, so a follow-up that extends the transcript the
// session already saw sends only the newest user message.
const TTL = 30 * 60 * 1000;
const LIMIT = 256;

const digest = (value) => createHash("sha256").update(value).digest("base64url").slice(0, 22);

export function transcriptHashes(messages, textOf) {
  return messages
    .filter((message) => message.role !== "system" && message.role !== "developer")
    .map((message) => digest(JSON.stringify([
      message.role,
      textOf(message.content),
      message.tool_call_id ?? null,
      (message.tool_calls ?? []).map((call) => [call.id ?? null, call.function?.name ?? null, call.function?.arguments ?? null]),
    ])));
}

export class Conversations {
  constructor({ ttl = TTL, limit = LIMIT, now = Date.now } = {}) {
    this.entries = new Map();
    this.ttl = ttl;
    this.limit = limit;
    this.now = now;
  }

  prune() {
    const now = this.now();
    for (const [session, entry] of this.entries) {
      if (now - entry.at >= this.ttl) this.drop(session);
    }
    while (this.entries.size > this.limit) this.drop(this.entries.keys().next().value);
  }

  drop(session) {
    const entry = this.entries.get(session);
    if (!entry) return;
    this.entries.delete(session);
    entry.api.deleteSession(session).catch(() => {});
  }

  // claim removes the matching entry so two forks of one transcript never
  // drive the same DuMate session at once.
  claim({ account, client, model, hashes, roles, texts }) {
    this.prune();
    for (const [session, entry] of this.entries) {
      if (entry.account !== account || entry.client !== client || entry.model !== model) continue;
      const sent = entry.hashes;
      if (hashes.length <= sent.length || !sent.every((hash, index) => hashes[index] === hash)) continue;
      // Only [the reply this session gave, a new user message]: a regenerated
      // or edited reply belongs to another branch.
      const added = roles.slice(sent.length);
      if (added.length !== 2 || added[0] !== "assistant" || added[1] !== "user") continue;
      if ((texts[sent.length] ?? "").trim() !== (entry.reply ?? "").trim()) continue;
      this.entries.delete(session);
      return session;
    }
    return undefined;
  }

  remember(session, entry) {
    this.entries.delete(session);
    this.entries.set(session, { ...entry, at: this.now() });
    this.prune();
  }

  forget(session) {
    this.entries.delete(session);
  }
}
