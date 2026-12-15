import { countReplies } from "./history.js";

const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
const tokens = value => Number.isInteger(value) && value >= 0 && value <= Number.MAX_SAFE_INTEGER;
const stops = ["end_turn", "tool_use", "max_tokens", "stop_sequence", "pause_turn", "refusal"];

function textParts(content) {
  if (typeof content === "string") return [content];
  return Array.isArray(content) ? content.filter(part => typeof part?.text === "string").map(part => part.text) : [];
}
function leads(text, prefix) {
  const index = text.indexOf(prefix);
  return index >= 0 && index <= 2048;
}

// Match the agents' own compaction prompts, not summaries quoted deeper in
// earlier history. These include Claude Code's cache-sharing tool-result fork.
export function isCompactionRequest(body, ctx) {
  if (!object(body)) return false;
  if (/\/compact(?:\/|$)/.test((ctx.path ?? "").split("?")[0])) return true;
  let turn = body.client_metadata?.["x-codex-turn-metadata"];
  if (typeof turn === "string" && turn.length <= 8192) {
    try { turn = JSON.parse(turn); } catch { turn = null; }
  }
  if (turn?.request_kind === "compaction" || turn?.turn?.request_kind === "compaction") return true;
  const items = Array.isArray(body.input) ? body.input : Array.isArray(body.messages) ? body.messages : [];
  if (items.some(item => item?.type === "compaction_trigger")) return true;
  const systems = [...textParts(body.system), ...textParts(body.instructions)];
  for (const item of items) if (item?.role === "system" || item?.role === "developer") systems.push(...textParts(item.content));
  if (systems.some(text => leads(text, "You are a helpful AI assistant tasked with summarizing conversations.") ||
      leads(text, "You are a context summarization agent."))) return true;
  for (let index = items.length - 1; index >= 0; index--) {
    if (items[index]?.role !== "user") continue;
    return textParts(items[index].content).some(text =>
      leads(text, "You are performing a CONTEXT CHECKPOINT COMPACTION.") ||
      leads(text, "Your task is to create a detailed summary of the conversation so far") ||
      leads(text, "Your task is to create a detailed summary of the RECENT portion of the conversation") ||
      leads(text, "Your task is to create a detailed summary of this conversation."));
  }
  return false;
}

export function nativePlan(body, ctx, rule) {
  const agent = ctx.caller?.agent ?? ctx.agent;
  if (!((agent === "codex" && ctx.protocol === "responses") ||
        (agent === "claude" && ctx.protocol === "anthropic"))) return;
  const replies = countReplies(body, ctx.protocol);
  if (replies === null || replies + 1 < rule.threshold) return;
  return { providerId: ctx.provider.id, agent, signal: rule.nativeSignalTokens, replies: replies + 1 };
}

function responseUsage(usage, signal) {
  if (!object(usage) || !tokens(usage.total_tokens)) return;
  return { ...usage, total_tokens: Math.max(usage.total_tokens, signal) };
}

function validMessageUsage(usage) {
  return object(usage) && tokens(usage.input_tokens) && tokens(usage.output_tokens);
}
function messageUsage(usage, signal) {
  const updated = { ...usage, input_tokens: Math.max(usage.input_tokens ?? 0, signal) };
  if (Array.isArray(usage.iterations)) {
    // Claude Code's context estimator prefers the last non-advisor/non-compact
    // iteration over top-level usage when that iteration has all four counts.
    for (let index = usage.iterations.length - 1; index >= 0; index--) {
      const item = usage.iterations[index];
      if (item?.type === "advisor_message" || item?.type === "compaction") continue;
      if ((item?.type === "message" || item?.type === "fallback_message") &&
          [item.input_tokens, item.output_tokens, item.cache_creation_input_tokens, item.cache_read_input_tokens].every(tokens) &&
          item.input_tokens + item.cache_creation_input_tokens + item.cache_read_input_tokens > 0) {
        updated.iterations = usage.iterations.slice();
        updated.iterations[index] = { ...item, input_tokens: Math.max(item.input_tokens, signal) };
      }
      break;
    }
  }
  return updated;
}

function active(ctx) {
  const plan = ctx.state?.nativeCompaction;
  return plan && ctx.provider?.id === plan.providerId ? plan : undefined;
}

export function signalResponse(body, ctx) {
  const plan = active(ctx);
  if (!plan || !object(body) || (ctx.status !== undefined && (ctx.status < 200 || ctx.status >= 300))) return;
  if (plan.agent === "codex" && body.object === "response" && body.status === "completed") {
    const usage = responseUsage(body.usage, plan.signal);
    if (usage) return { ...body, usage };
  }
  if (plan.agent === "claude" && body.type === "message" && stops.includes(body.stop_reason) && validMessageUsage(body.usage)) {
    return { ...body, usage: messageUsage(body.usage, plan.signal) };
  }
}

export function signalEvent(event, ctx) {
  const plan = active(ctx);
  if (!plan || !object(event)) return;
  if (event.type === "error" || event.type === "response.failed" || event.type === "response.incomplete") {
    delete ctx.state.nativeCompaction;
    return;
  }
  if (plan.agent === "codex" && event.type === "response.completed" && event.response?.status === "completed") {
    const usage = responseUsage(event.response.usage, plan.signal);
    if (usage) return { ...event, response: { ...event.response, usage } };
  }
  if (plan.agent !== "claude") return;
  if (event.type === "message_start") {
    plan.messageUsage = validMessageUsage(event.message?.usage) ? event.message.usage : undefined;
    return;
  }
  if (event.type !== "message_delta" || !plan.messageUsage || !object(event.usage)) return;
  plan.messageUsage = { ...plan.messageUsage, ...event.usage };
  if (!validMessageUsage(plan.messageUsage) || !stops.includes(event.delta?.stop_reason) || !tokens(event.usage.output_tokens)) return;
  // Only the successful terminal delta changes. Failed streams retain their
  // real usage from message_start; cache and output counts stay intact.
  const adjusted = messageUsage(plan.messageUsage, plan.signal);
  const usage = { ...event.usage, input_tokens: adjusted.input_tokens };
  if (adjusted.iterations) usage.iterations = adjusted.iterations;
  return { ...event, usage };
}
