// Pure JavaScript shared by the middleware and offline tests; no I/O.
export const TURN_FIELD = '__novadesk_model_prompts_turn_v1';

// Opaque comparison tag for the previous route. Both Bun and moejs run this.
export function modelTag(model) {
  let hash = 2166136261;
  for (let i = 0; i < model.length; i++) hash = Math.imul(hash ^ model.charCodeAt(i), 16777619);
  return (hash >>> 0).toString(16);
}

export function routedModelId(ctx) {
  const provider = ctx.provider;
  if (!provider || typeof provider.id !== "string" || typeof provider.model !== "string") return "";
  const prefix = provider.id + "/";
  return provider.model.startsWith(prefix) ? provider.model : prefix + provider.model;
}

function activeRule(rules, id) {
  if (!id || !Object.prototype.hasOwnProperty.call(rules, id)) return;
  const rule = rules[id];
  if (!rule || rule.enabled === false || typeof rule.prompt !== "string" || !rule.prompt.trim()) return;
  return rule;
}

// NovaDesk lists auto/kimi-k3.1-pro but routes group/auto-kimi-k3-1-pro.
// Only normalize automatic groups. Provider/model IDs are always exact.
export function canonicalModelId(id) {
  if (typeof id !== "string") return "";
  if (!id.startsWith("auto/") && !id.startsWith("group/auto-")) return id;
  const base = id.replace(/\[1m\]$/, "").replace(/:(none|minimal|low|medium|high|xhigh|max)$/i, "");
  if (base.startsWith("group/")) return base;
  const slug = base.slice(base.lastIndexOf("/") + 1).toLowerCase()
    .replace(/[\s_-]+/g, "-").replace(/^-|-$/g, "")
    .replace(/(\d)p(?=\d)/g, "$1-")
    .replace(/[-@](20\d{6}|(2[3-9]|3\d)(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01]))$/, "")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return slug ? "group/auto-" + slug : id;
}

export function autoGroupAliases(rules) {
  const aliases = Object.create(null);
  for (const id of Object.keys(rules)) {
    if (!id.startsWith("auto/")) continue;
    const key = canonicalModelId(id);
    // Never pick an arbitrary prompt when two saved spellings collide.
    aliases[key] = key in aliases ? null : id;
  }
  return aliases;
}

export function selectRules(ctx) {
  const options = ctx.options;
  if (!options || options.enabled === false || !options.rules || typeof options.rules !== "object") return [];
  // NovaDesk retains the caller's model in ctx.model after choosing a provider.
  // Only explicit group IDs are unambiguous; a bare ID can also name a model.
  const requested = typeof ctx.model === "string" ? ctx.model : "";
  let groupID = requested.startsWith("group/") || requested.startsWith("auto/") ? requested : "";
  if (groupID && !Object.prototype.hasOwnProperty.call(options.rules, groupID)) {
    groupID = canonicalModelId(groupID);
    if (groupID.startsWith("group/auto-") && !Object.prototype.hasOwnProperty.call(options.rules, groupID)) {
      groupID = (options.autoGroups || autoGroupAliases(options.rules))[groupID];
    }
  }
  return [activeRule(options.rules, groupID), activeRule(options.rules, routedModelId(ctx))].filter(Boolean);
}

// Compare only instruction text. Quoting a rule in a user message or tool
// result must never suppress it. Normalize for comparison only.
export function hasSystemPrompt(body, protocol, prompt) {
  if (!body) return false;
  const normalize = text => text.replace(/\r\n?/g, "\n");
  const full = normalize(prompt);
  const needle = full.trim();
  if (!needle) return false;
  function contains(content) {
    if (Array.isArray(content)) {
      content = content.map(part => typeof part === "string" ? part : part?.text)
        .filter(text => typeof text === "string").join("\n");
    }
    if (typeof content !== "string") return false;
    // Match complete lines, so a short rule cannot match part of its opposite.
    const text = normalize(content);
    return (full !== needle && ("\n" + text + "\n").includes("\n" + full + "\n")) ||
      ("\n" + text.trim() + "\n").includes("\n" + needle + "\n");
  }
  const inMessages = messages => Array.isArray(messages) && messages.some(message =>
    (message?.role === "system" || message?.role === "developer") && contains(message.content));
  switch (protocol) {
    case "chat": return inMessages(body.messages);
    case "responses": return contains(body.instructions) || inMessages(body.input);
    case "anthropic": return contains(body.system);
    case "gemini": return contains((body.systemInstruction || body.system_instruction)?.parts);
    default: return false;
  }
}

function appendText(content, prompt, before) {
  if (typeof content === "string") return before ? prompt + (content ? "\n\n" : "") + content : content + (content ? "\n\n" : "") + prompt;
  if (Array.isArray(content)) return before ? [{ type: "text", text: prompt }].concat(content) : content.concat([{ type: "text", text: prompt }]);
  if (content === undefined || content === null) return prompt;
}

export function injectPrompt(body, protocol, prompt, position = 'append') {
  if (!body || typeof body !== "object") return;
  const before = position === 'prepend';
  switch (protocol) {
    case "anthropic": {
      const next = appendText(body.system, prompt, before);
      if (next === undefined) return;
      body.system = next;
      break;
    }
    case "responses": {
      // Responses instructions is a string. Preserve any unusual shape unchanged.
      if (body.instructions != null && typeof body.instructions !== "string") return;
      body.instructions = before ? prompt + (body.instructions ? "\n\n" + body.instructions : "") : (body.instructions ? body.instructions + "\n\n" : "") + prompt;
      break;
    }
    case "chat": {
      if (!Array.isArray(body.messages)) return;
      // Extend only the initial instructions, never a historical mid-turn message.
      const first = body.messages[0];
      if (first && (first.role === "system" || first.role === "developer")) {
        const next = appendText(first.content, prompt, before);
        if (next === undefined) return;
        body.messages[0] = { ...first, content: next };
      } else body.messages.unshift({ role: "system", content: prompt });
      break;
    }
    case "gemini": {
      const key = body.system_instruction && !body.systemInstruction ? "system_instruction" : "systemInstruction";
      const instruction = body[key];
      if (instruction != null && (typeof instruction !== "object" || !Array.isArray(instruction.parts))) return;
      const parts = instruction?.parts || [];
      body[key] = { ...(instruction || {}), parts: before ? [{ text: prompt }, ...parts] : [...parts, { text: prompt }] };
      break;
    }
    default: return;
  }
  return body;
}
