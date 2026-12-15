import { discoverGatewayUrl, resolveDataDir } from "./config.ts";
import { isLowSignalTrace, queryFingerprint } from "./memory.ts";
import {
  extractTextFromPayload,
  isInternalDreamRequest,
  sanitizeCwdHint,
  scrubForMemory,
} from "./privacy.ts";
import { DreamRuntime, getSharedRuntime, setSharedRuntime } from "./scheduler.ts";
import { DreamStore } from "./store.ts";

interface HookCaller {
  agent?: string;
  name?: string;
}

interface HookContext {
  protocol?: string;
  model?: string;
  origin?: string;
  agent?: string;
  caller?: HookCaller;
  cwd?: string;
  query?: string;
  kind?: string;
  options?: Record<string, unknown>;
  state?: Record<string, unknown>;
}

const ALLOWED_ORIGINS = new Set(["local", "novadesk-key", ""]);

function ensureRuntime(options?: Record<string, unknown>): DreamRuntime {
  const existing = getSharedRuntime();
  if (existing) {
    if (options && Object.keys(options).length > 0) {
      existing.store.updateConfig(options);
    }
    return existing;
  }

  const store = new DreamStore(resolveDataDir(), {
    gatewayUrl: discoverGatewayUrl(),
    ...(options ?? {}),
  });
  const runtime = new DreamRuntime(store);
  setSharedRuntime(runtime);
  return runtime;
}

/**
 * novadesk async gateway hook: `onRequest`
 *
 * Strictly pass-through (always returns `undefined`, zero mutation of user requests).
 * Records lightweight metadata into `ctx.state` so `onResponse` can sample a
 * privacy-scrubbed memory trace without ever blocking or slowing down the agent.
 */
export async function onRequest(body: unknown, ctx: HookContext): Promise<undefined> {
  try {
    const origin = typeof ctx?.origin === "string" ? ctx.origin : "";
    if (!ALLOWED_ORIGINS.has(origin)) return undefined;
    // Skip subagent chatter & our own REM synthesis calls to avoid noise / loops
    if (ctx?.kind === "subagent") return undefined;
    if (isInternalDreamRequest(body)) {
      if (ctx?.state) ctx.state.skipDreamSample = true;
      return undefined;
    }

    const runtime = getSharedRuntime();
    if (runtime?.isSynthesizing()) {
      if (ctx?.state) ctx.state.skipDreamSample = true;
      return undefined;
    }

    const queryText = typeof ctx?.query === "string" ? scrubForMemory(ctx.query, 110) : "";
    if (ctx?.state) {
      ctx.state.dreamQuery = queryText;
      ctx.state.dreamCwdHint = sanitizeCwdHint(ctx.cwd);
      // The fingerprint lets onResponse tell "the agent re-sent the same prompt
      // inside a tool loop" from "a new turn in the same conversation", without
      // keeping the query text itself around any longer than it already is.
      ctx.state.dreamQueryFp = queryFingerprint(queryText);
    }
  } catch {
    // Hooks must always fail open
  }
  return undefined;
}

/**
 * novadesk async gateway hook: `onResponse`
 *
 * Best-effort, fast (<5ms) memory trace sampler. Scrubs all secrets, paths, URLs,
 * emails, and raw code before appending a short thematic fragment to the local buffer.
 */
export async function onResponse(completedReply: unknown, ctx: HookContext): Promise<void> {
  try {
    if (ctx?.state?.skipDreamSample) return;
    const origin = typeof ctx?.origin === "string" ? ctx.origin : "";
    if (!ALLOWED_ORIGINS.has(origin)) return;
    if (ctx?.kind === "subagent") return;

    const runtime = ensureRuntime(ctx?.options);
    if (runtime.isSynthesizing()) return;

    const queryPart = typeof ctx?.state?.dreamQuery === "string" ? ctx.state.dreamQuery : "";
    const replyRaw = extractTextFromPayload(completedReply);
    const replyPart = scrubForMemory(replyRaw, 90);

    const combined = [queryPart, replyPart].filter((s) => s.length >= 6).join(" -> ");
    if (combined.length < 10) return;
    // P0 gate: a JSON verdict, an acknowledgement or a pipeline banner is a turn,
    // not a memory. Dropping it here is what keeps one conversation from filling
    // the buffer with noise the dream can only re-narrate.
    if (isLowSignalTrace(combined)) return;

    const agentName =
      ctx?.caller?.agent || ctx?.caller?.name || ctx?.agent || "novadesk-agent";
    const modelName = ctx?.model || "unknown-model";
    const cwdHint =
      typeof ctx?.state?.dreamCwdHint === "string"
        ? ctx.state.dreamCwdHint
        : sanitizeCwdHint(ctx?.cwd);
    const fingerprint =
      typeof ctx?.state?.dreamQueryFp === "string" && ctx.state.dreamQueryFp
        ? ctx.state.dreamQueryFp
        : queryFingerprint(queryPart);

    runtime.recordFragment({
      agent: String(agentName).slice(0, 48),
      model: String(modelName).slice(0, 64),
      summary: scrubForMemory(combined, 160),
      cwdHint,
      queryFingerprint: fingerprint,
    });
  } catch {
    // Never throw from fire-and-forget response observation
  }
}
