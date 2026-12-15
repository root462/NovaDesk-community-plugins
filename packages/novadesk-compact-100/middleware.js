import { normalizeOptions, validateOptions } from "./ui/config.js";
import { planHistory } from "./lib/history.js";
import { makeCheckpoint, applyCheckpoint } from "./lib/checkpoint.js";
import { rotateSessionIds } from "./lib/identity.js";
import { isCompactionRequest, nativePlan, signalEvent, signalResponse } from "./lib/native.js";

export const events = ["response.completed", "response.failed", "response.incomplete", "message_start", "message_delta", "error"];
export const onEvent = signalEvent;
export const onResponse = signalResponse;

export function onProvider(body, ctx) {
  ctx.state ??= {};
  // Each fallback starts from the original request; its response plan must too.
  delete ctx.state.nativeCompaction;
  delete ctx.state.compaction;
  if (validateOptions(ctx.options).length) return;
  const options = normalizeOptions(ctx.options);
  if (!options.enabled || !ctx.provider?.id) return;
  // ctx.model is the gateway's logical model before provider selection. A
  // route rule must be explicit: a supplier's rule alone never covers peers.
  const route = typeof ctx.model === "string" ? ctx.model.trim().replace(/\[1m\]$/, "")
    .replace(/:(?:none|minimal|low|medium|high|xhigh|max|auto)$/i, "") : "";
  const matching = options.rules.filter(candidate => candidate.enabled &&
    (candidate.providerId === ctx.provider.id ||
      (candidate.mode === "native" && candidate.providerId.startsWith("group/") && candidate.providerId === route)));
  const native = matching.filter(candidate => candidate.mode === "native")
    .reduce((earlier, candidate) => !earlier || candidate.threshold < earlier.threshold ? candidate : earlier, undefined);
  const rule = native ?? matching[0];
  if (!rule || isCompactionRequest(body, ctx)) return;
  if (rule.mode === "native") {
    ctx.state.nativeCompaction = nativePlan(body, ctx, rule);
    return;
  }
  const plan = planHistory(body, ctx.protocol, rule);
  if (!plan) return;

  let output = applyCheckpoint(body, plan, makeCheckpoint(plan));
  if (rule.resetSession) output = rotateSessionIds(output, ctx.provider.id, plan.generation);
  ctx.state.compaction = { providerId: ctx.provider.id, generation: plan.generation,
    totalRounds: plan.totalRounds, removedRounds: plan.removedRounds, mode: "archive" };
  return output;
}
