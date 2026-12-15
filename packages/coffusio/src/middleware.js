import { normalizeOptions, isAllowedByList, isActivationMessage, isDeactivationMessage } from "./config.js";
import { detectProtocol, latestUser, routeIntent, userTurnTexts } from "./router.js";
import { compileInstruction } from "./compiler.js";
import { resolveWorkMode } from "./packs/workflow.js";

const MARKER = "COFFUSIO:BEGIN";
const activationSessions = new Map();

function flattenText(value, depth) {
  if (value === undefined || value === null || depth > 3) return "";
  if (typeof value === "string") return value;
  if (Array.isArray(value)) {
    let out = "";
    for (let i = 0; i < value.length; i += 1) {
      const piece = flattenText(value[i], depth + 1);
      if (piece) out = out ? out + "\n" + piece : piece;
    }
    return out;
  }
  if (typeof value !== "object") return "";
  if (typeof value.text === "string") return value.text;
  if (Array.isArray(value.parts)) return flattenText(value.parts, depth + 1);
  if (typeof value.content === "string") return value.content;
  return "";
}

function systemText(body, protocol) {
  if (protocol === "chat") {
    if (!Array.isArray(body.messages)) return "";
    const parts = [];
    for (let i = 0; i < body.messages.length; i += 1) {
      const message = body.messages[i];
      if (message && (message.role === "system" || message.role === "developer")) {
        const text = flattenText(message.content, 0);
        if (text) parts.push(text);
      }
    }
    return parts.join("\n");
  }
  if (protocol === "responses") return flattenText(body.instructions, 0);
  if (protocol === "anthropic") return flattenText(body.system, 0);
  if (protocol === "gemini") return flattenText(body.systemInstruction !== undefined ? body.systemInstruction : body.system_instruction, 0);
  return "";
}

function fingerprint(text) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

// NovaDesk 0.1.x hands middleware only protocol/model/stream/path/agent/options/
// state/reject: there is no session or user id. When the host supplies one we
// use it; otherwise fall back to a best-effort conversation fingerprint built
// from fields that stay stable across turns (model, system prompt, first user
// turn). Different conversations that share all three would collide, so this is
// an approximation, not real session state.
function activationSessionKey(context, body, protocol) {
  const sessionId = context.sessionId || context.session_id;
  if (typeof sessionId === "string" && sessionId.trim()) {
    const userId = typeof context.userId === "string" ? context.userId : (typeof context.user_id === "string" ? context.user_id : "");
    return userId ? sessionId.trim() + "\u0000" + userId : sessionId.trim();
  }
  const turns = userTurnTexts(body, protocol);
  const first = turns.length ? turns[0] : "";
  if (!first) return "";
  const model = typeof context.model === "string" && context.model ? context.model : (typeof body.model === "string" ? body.model : "");
  return "fp:" + fingerprint([model, systemText(body, protocol), first].join("\u0000"));
}

// History scan used by `conversation` and as the `session` fallback. A later
// deactivation turn wins over an earlier trigger, so "冷咖啡关闭" stays off.
// Returns "on", "off" (the newest activation event was a deactivation) or
// "none" (no activation-shaped turn in the window).
function historyActivation(turns, options) {
  let state = "none";
  for (let i = 0; i < turns.length; i += 1) {
    const text = turns[i];
    if (isDeactivationMessage(text, options.deactivationAliases)) state = "off";
    else if (isActivationMessage(text, options.activationAliases)) state = "on";
  }
  return state;
}

function updateSessionActivation(context, options, activatedNow, deactivatedNow, body, protocol) {
  const key = activationSessionKey(context, body, protocol);
  const now = Date.now();
  for (const [session, state] of activationSessions) {
    if (state.expiresAt <= now) activationSessions.delete(session);
  }
  if (!key) return false;
  if (deactivatedNow) {
    activationSessions.delete(key);
    return false;
  }
  const current = activationSessions.get(key);
  if (current && current.expiresAt > now) {
    activationSessions.delete(key);
    activationSessions.set(key, current);
  }
  if (activatedNow) {
    if (!activationSessions.has(key) && activationSessions.size >= options.activationMaxSessions) {
      activationSessions.delete(activationSessions.keys().next().value);
    }
    activationSessions.set(key, { expiresAt: now + options.activationSessionTtlMs });
    return true;
  }
  return Boolean(current && current.expiresAt > now);
}

function textHasMarker(value) {
  if (typeof value === "string") return value.indexOf(MARKER) !== -1;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      if (textHasMarker(value[i])) return true;
    }
    return false;
  }
  if (!value || typeof value !== "object") return false;
  if (textHasMarker(value.text)) return true;
  if (textHasMarker(value.parts)) return true;
  if (textHasMarker(value.content)) return true;
  return false;
}

function alreadyInjected(body, protocol) {
  if (protocol === "chat") {
    if (!Array.isArray(body.messages)) return false;
    for (let i = 0; i < body.messages.length; i += 1) {
      const message = body.messages[i];
      if (message && (message.role === "system" || message.role === "developer") && textHasMarker(message.content)) return true;
    }
    return false;
  }
  if (protocol === "responses") return textHasMarker(body.instructions);
  if (protocol === "anthropic") return textHasMarker(body.system);
  if (protocol === "gemini") return textHasMarker(body.systemInstruction) || textHasMarker(body.system_instruction);
  return false;
}

function appendString(existing, instruction) {
  if (typeof existing === "string" && existing.length) return existing + "\n\n" + instruction;
  if (existing === undefined || existing === null || existing === "") return instruction;
  return null;
}

function injectChat(body, instruction) {
  if (!Array.isArray(body.messages)) return undefined;
  const messages = body.messages.slice();
  let insertAt = 0;
  while (insertAt < messages.length) {
    const message = messages[insertAt];
    if (message && (message.role === "system" || message.role === "developer")) insertAt += 1;
    else break;
  }
  messages.splice(insertAt, 0, { role: "system", content: instruction });
  return Object.assign({}, body, { messages: messages });
}

function injectResponses(body, instruction) {
  const value = appendString(body.instructions, instruction);
  if (value === null) return undefined;
  return Object.assign({}, body, { instructions: value });
}

function injectAnthropic(body, instruction) {
  const system = body.system;
  if (typeof system === "string" || system === undefined || system === null) {
    const value = appendString(system, instruction);
    if (value === null) return undefined;
    return Object.assign({}, body, { system: value });
  }
  if (Array.isArray(system)) {
    const blocks = system.slice();
    blocks.push({ type: "text", text: instruction });
    return Object.assign({}, body, { system: blocks });
  }
  return undefined;
}

function appendGeminiInstruction(existing, instruction) {
  if (existing === undefined || existing === null) return { parts: [{ text: instruction }] };
  if (typeof existing === "string") return { parts: [{ text: existing }, { text: instruction }] };
  if (!existing || typeof existing !== "object" || Array.isArray(existing)) return null;
  const parts = Array.isArray(existing.parts) ? existing.parts.slice() : [];
  parts.push({ text: instruction });
  return Object.assign({}, existing, { parts: parts });
}

function injectGemini(body, instruction) {
  if (body.systemInstruction !== undefined) {
    const updated = appendGeminiInstruction(body.systemInstruction, instruction);
    if (updated === null) return undefined;
    return Object.assign({}, body, { systemInstruction: updated });
  }
  if (body.system_instruction !== undefined) {
    const updated = appendGeminiInstruction(body.system_instruction, instruction);
    if (updated === null) return undefined;
    return Object.assign({}, body, { system_instruction: updated });
  }
  return Object.assign({}, body, { systemInstruction: { parts: [{ text: instruction }] } });
}

function addInstruction(body, protocol, instruction) {
  if (protocol === "chat") return injectChat(body, instruction);
  if (protocol === "responses") return injectResponses(body, instruction);
  if (protocol === "anthropic") return injectAnthropic(body, instruction);
  if (protocol === "gemini") return injectGemini(body, instruction);
  return undefined;
}

function debugLog(options, details) {
  if (options.debug && typeof console !== "undefined" && typeof console.log === "function") {
    console.log("[coffusio] " + JSON.stringify(details));
  }
}

export function onRequest(body, ctx) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return undefined;
  const context = ctx && typeof ctx === "object" ? ctx : {};
  const options = normalizeOptions(context.options);
  if (!options.enabled) return undefined;

  const protocol = detectProtocol(body, context.protocol);
  if (!protocol || alreadyInjected(body, protocol)) return undefined;

  const model = typeof context.model === "string" && context.model ? context.model : body.model;
  const agent = typeof context.agent === "string" ? context.agent : "";
  if (!isAllowedByList(options.modelAllowlist, model)) return undefined;
  if (!isAllowedByList(options.agentAllowlist, agent)) return undefined;

  const user = latestUser(body, protocol);
  if (!user.hasUser) return undefined;
  const activatedNow = isActivationMessage(user.text, options.activationAliases);
  const deactivatedNow = options.activationMode === "session" && isDeactivationMessage(user.text, options.deactivationAliases);
  if (deactivatedNow) {
    updateSessionActivation(context, options, false, true, body, protocol);
    return undefined;
  }
  const activatedInSession = options.activationMode === "session"
    ? updateSessionActivation(context, options, activatedNow, false, body, protocol)
    : false;
  // `session` also accepts an exact trigger found in recent history: NovaDesk
  // 0.1.x may run middleware in a pool of runtimes, so an in-process latch is
  // not guaranteed to see the turn that activated it. The history fallback
  // keeps behaviour stable across runtimes; the latch (when it survives) can
  // only end activation earlier, never extend it.
  const recentTurns = (options.activationMode === "conversation" || options.activationMode === "session")
    ? userTurnTexts(body, protocol).slice(-options.activationHistoryTurns)
    : [];
  const historyState = historyActivation(recentTurns, options);
  if (historyState === "off") {
    // The conversation itself says "off": drop any stale latch from another
    // runtime instance so a pooled middleware cannot resurrect activation.
    updateSessionActivation(context, options, false, true, body, protocol);
    return undefined;
  }
  const activatedInConversation = historyState === "on";
  const activated = activatedNow || activatedInConversation || activatedInSession;
  if (options.activationMode === "manual" && !activatedNow) return undefined;
  if (options.activationMode === "conversation" && !activated) return undefined;
  if (options.activationMode === "session" && !activated) return undefined;

  const route = routeIntent(user.text, {
    channel: options.channel,
    maxLeafSkills: options.maxLeafSkills
  });
  const workMode = resolveWorkMode(options.workMode, user.text, route);
  const modelProfile = typeof model === "string" ? options.modelProfiles[model.toLowerCase()] : "";
  const profile = modelProfile || options.profile;
  const modelSeat = typeof model === "string" ? options.modelSeats[model.toLowerCase()] : "";
  const instruction = compileInstruction(Object.assign({}, options, { workMode: workMode, profile: profile, seatId: modelSeat }), route, activatedNow);
  if (!instruction) return undefined;

  const result = addInstruction(body, protocol, instruction);
  if (result) {
    debugLog(options, {
      protocol: protocol,
      model: model || "",
      agent: agent,
      activationMode: options.activationMode,
      activated: activated,
      activatedInSession: activatedInSession,
      workMode: workMode,
      profile: profile,
      seat: modelSeat,
      routeSource: route.source,
      parentPacks: route.parents.map(function (item) { return item.id; }),
      leafPacks: route.leaves.map(function (item) { return item.id; }),
      instructionChars: instruction.length
    });
  }
  return result;
}
