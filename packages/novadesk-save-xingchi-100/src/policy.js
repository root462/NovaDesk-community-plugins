export const MARKER = "x-novadesk-context-guard";
export const DEFAULTS = Object.freeze({
  enabled: false,
  agents: ["codex"],
  protocols: ["responses"],
  models: [],
  roundLimit: 90,
  overflowAt: 95,
  overflowModel: "",
  contextWindowTokens: 0,
  compactionRatio: 0.95,
  summaryPreamble: "Another language model started to solve this problem and produced a summary of its thinking process.",
  compactionPrompt: "You are performing a CONTEXT CHECKPOINT COMPACTION."
});

function strings(value, fallback) {
  if (!Array.isArray(value)) return fallback;
  return value.filter((item) => typeof item === "string" && item.trim()).map((item) => item.trim());
}

function positiveInteger(value, fallback, maximum = 10000000) {
  return Number.isSafeInteger(value) && value > 0 && value <= maximum ? value : fallback;
}

export function optionsOf(options = {}) {
  if (!options || typeof options !== "object" || Array.isArray(options)) options = {};
  const roundLimit = positiveInteger(options.roundLimit, DEFAULTS.roundLimit, 100000);
  const contextWindowTokens = Number.isSafeInteger(options.contextWindowTokens) && options.contextWindowTokens > 0 && options.contextWindowTokens < Number.MAX_SAFE_INTEGER
    ? options.contextWindowTokens
    : 0;
  const ratio = typeof options.compactionRatio === "number" && options.compactionRatio > 0 && options.compactionRatio < 1
    ? options.compactionRatio
    : DEFAULTS.compactionRatio;
  const overflowAt = Math.max(roundLimit, positiveInteger(options.overflowAt, Math.max(roundLimit, DEFAULTS.overflowAt), 100000));
  return {
    enabled: options.enabled === true,
    agents: strings(options.agents, DEFAULTS.agents),
    protocols: strings(options.protocols, DEFAULTS.protocols),
    models: strings(options.models, DEFAULTS.models),
    roundLimit,
    overflowAt,
    overflowModel: typeof options.overflowModel === "string" ? options.overflowModel.trim() : "",
    contextWindowTokens,
    compactionRatio: ratio,
    summaryPreamble: typeof options.summaryPreamble === "string" ? options.summaryPreamble : DEFAULTS.summaryPreamble,
    compactionPrompt: typeof options.compactionPrompt === "string" && options.compactionPrompt
      ? options.compactionPrompt
      : DEFAULTS.compactionPrompt
  };
}

export function wanted(body, ctx, rawOptions) {
  const options = optionsOf(rawOptions);
  if (!options.enabled || options.models.length === 0 || !options.contextWindowTokens) return false;
  if (!options.agents.includes(ctx.agent) || !options.protocols.includes(ctx.protocol)) return false;
  return options.models.includes(ctx.model) && body.model === ctx.model;
}

function textParts(content) {
  if (typeof content === "string") return [{ text: content }];
  return Array.isArray(content) ? content.filter((part) => part && typeof part.text === "string") : [];
}

export function compacting(body, ctx, rawOptions) {
  const options = optionsOf(rawOptions);
  if ((ctx.path || "").includes("/compact")) return true;
  const metadata = body.client_metadata || {};
  let turn = metadata["x-codex-turn-metadata"];
  if (typeof turn === "string") {
    try { turn = JSON.parse(turn); } catch { turn = null; }
  }
  if (turn?.request_kind === "compaction") return true;
  const items = Array.isArray(body.input) ? body.input : [];
  if (items.some((item) => item?.type === "compaction_trigger")) return true;
  for (let i = items.length - 1; i >= 0; i--) {
    if (items[i]?.role !== "user") continue;
    return textParts(items[i].content).some((part) => part.text.trimStart().startsWith(options.compactionPrompt));
  }
  return false;
}

export function historyReplies(body) {
  const items = Array.isArray(body.input) ? body.input : [];
  let count = 0;
  let reasoningOnly = 0;
  for (const item of items) {
    const kind = item?.type || "message";
    if (kind === "reasoning") { reasoningOnly++; continue; }
    if ((kind === "message" && item.role === "assistant") || /_call$/.test(kind) || kind === "computer_call") {
      count++;
      reasoningOnly = 0;
    } else if (item?.role || /_output$/.test(kind)) {
      if (reasoningOnly) { count += reasoningOnly; reasoningOnly = 0; }
    }
  }
  return count + reasoningOnly;
}

export function windowIdentity(body, ctx = {}) {
  const metadata = body.client_metadata || {};
  const thread = body.prompt_cache_key || metadata.thread_id || "";
  const window = metadata["x-codex-window-id"];
  if (typeof window === "string" && window) return `${ctx.agent || ""}:${ctx.protocol || ""}:${ctx.model || body.model || ""}:${thread}:${window}`;
  const prefix = [];
  for (const item of Array.isArray(body.input) ? body.input : []) {
    if (item?.role === "assistant" || /_call$/.test(item?.type || "") || item?.type === "reasoning") break;
    prefix.push(item);
  }
  return `${ctx.agent || ""}:${ctx.protocol || ""}:${ctx.model || body.model || ""}:${thread}:prefix:${JSON.stringify(prefix)}`;
}

export function compactionSignalTokens(rawOptions) {
  const options = optionsOf(rawOptions);
  if (!options.contextWindowTokens) return 0;
  return Math.floor(options.contextWindowTokens * options.compactionRatio) + 1;
}
