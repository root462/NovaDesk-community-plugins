import { MARKER, compacting, compactionSignalTokens, historyReplies, optionsOf, wanted } from "./policy.js";

export const events = ["response.completed"];

function quoteSummaryPrompt(body, ctx, options) {
  if (!options.summaryPreamble || !options.compactionPrompt) return;
  const saved = [];
  for (const item of Array.isArray(body.input) ? body.input : []) {
    if (item?.role !== "user") continue;
    const content = item.content;
    function shadow(text) {
      if (typeof text !== "string" || !text.startsWith(options.summaryPreamble) || !text.includes(options.compactionPrompt)) return text;
      // Remove only the quoted instruction while routing. Removing the whole
      // configured phrase also handles custom prompts without "COMPACTION".
      // Repeat because removal can join two fragments into another occurrence.
      let routed = text;
      while (routed.includes(options.compactionPrompt)) routed = routed.split(options.compactionPrompt).join("");
      saved.push({ routed, original: text });
      return routed;
    }
    if (typeof content === "string") item.content = shadow(content);
    else if (Array.isArray(content)) {
      for (const part of content) if (typeof part?.text === "string") part.text = shadow(part.text);
    }
  }
  if (saved.length) ctx.state.contextGuardSummaryQuotes = saved;
}

function restoreSummaryPrompt(body, ctx) {
  const saved = ctx.state.contextGuardSummaryQuotes;
  if (!Array.isArray(saved) || !saved.length) return;
  let changed = false;
  function restore(text) {
    const entry = saved.find((candidate) => candidate.routed === text);
    if (!entry) return text;
    changed = true;
    return entry.original;
  }
  for (const item of Array.isArray(body.input) ? body.input : []) {
    if (item?.role !== "user") continue;
    if (typeof item.content === "string") item.content = restore(item.content);
    else if (Array.isArray(item.content)) {
      for (const part of item.content) if (typeof part?.text === "string") part.text = restore(part.text);
    }
  }
  if (changed) return body;
}

export function onRequest(body, ctx) {
  const options = optionsOf(ctx.options);
  if (!wanted(body, ctx, options) || compacting(body, ctx, options)) return;
  const metadata = body.client_metadata || {};
  const hadMarker = Object.prototype.hasOwnProperty.call(metadata, MARKER);
  let mark;
  if (typeof metadata[MARKER] === "string") {
    try { mark = JSON.parse(metadata[MARKER]); } catch { mark = null; }
  }
  if (hadMarker) delete metadata[MARKER];
  const requests = Number.isSafeInteger(mark?.requests) && mark.requests > 0 ? mark.requests : historyReplies(body) + 1;
  ctx.state.contextGuard = { requests, trigger: requests >= options.roundLimit };
  quoteSummaryPrompt(body, ctx, options);
  const overflow = requests >= options.overflowAt && options.overflowModel;
  if (overflow) body.model = options.overflowModel;
  if (hadMarker || overflow || ctx.state.contextGuardSummaryQuotes) return body;
}

export function onProvider(body, ctx) {
  return restoreSummaryPrompt(body, ctx);
}

function signal(response, ctx) {
  const guard = ctx.state.contextGuard;
  const signalTokens = compactionSignalTokens(ctx.options);
  if (!guard?.trigger || !signalTokens || response?.status !== "completed" || !response.usage) return;
  const actualTotal = response.usage.total_tokens;
  if (typeof actualTotal !== "number" || actualTotal >= signalTokens) return;
  response.usage.total_tokens = signalTokens;
  response.usage.x_novadesk_context_guard = {
    reason: "configured_request_limit",
    requests: guard.requests,
    actual_total_tokens: actualTotal,
    compaction_signal_tokens: signalTokens
  };
  return response;
}

export function onEvent(event, ctx) {
  if (event.type === "response.completed" && signal(event.response, ctx)) return event;
}

export function onResponse(response, ctx) {
  if (ctx.status >= 200 && ctx.status < 300) return signal(response, ctx);
}
