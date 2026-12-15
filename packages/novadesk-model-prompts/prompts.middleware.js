import { TURN_FIELD, hasSystemPrompt, injectPrompt, modelTag, routedModelId, selectRules } from "./lib/prompts.js";

// Only ctx.state survives into each provider attempt. Never pass the internal
// hint to routing, the upstream provider or the model's conversation history.
export function onRequest(body, ctx) {
  if (!body || !Object.prototype.hasOwnProperty.call(body, TURN_FIELD)) return;
  ctx.state.skipPrompt = body[TURN_FIELD];
  delete body[TURN_FIELD];
  return body;
}

// This hook runs after routing, in the caller's protocol. Each fallback receives
// a fresh body from NovaDesk, so a prompt cannot leak to the next provider.
export function onProvider(body, ctx) {
  const skip = ctx.state?.skipPrompt;
  const frequency = ctx.options?.frequency;
  if (skip && (frequency === 'first' || frequency === 'first-or-switch')) {
    if (skip === '*' || skip === modelTag(routedModelId(ctx))) return;
  }
  let updated;
  for (const rule of selectRules(ctx)) {
    if (frequency === 'smart' && hasSystemPrompt(body, ctx.protocol, rule.prompt)) continue;
    const result = injectPrompt(body, ctx.protocol, rule.prompt, rule.position);
    if (result !== undefined) updated = result;
  }
  return updated;
}
