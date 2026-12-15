// NovaDesk async gateway hooks: after a completed reply, send the user turn and
// the assistant reply to the local rage daemon. Bun hooks can use fetch;
// the synchronous middleware cannot, which is why this is a hooks plugin.
// Privacy: only requests from this computer (local / novadesk-key) are kept.

import { api } from "./daemon.mjs";

const seen = new Map();
const DEDUPE_MS = 5 * 60_000;

// NovaDesk requires an onRequest export for a hooks module. We never rewrite the
// request; returning undefined keeps the agent's bytes exactly as sent.
export function onRequest(_body, _ctx) {
  return undefined;
}

const HARNESS_TAG = /<(system-reminder|command-name|command-message|command-args|local-command-[a-z]+|user-prompt-submit-hook|task-notification|environment_context|app-context|multi_agent_[a-z]+|codex_apps_[a-z_]+|command_sessions|tools-used-before-summary|transcript|severity|thinking)\b[^>]*>[\s\S]*?<\/\1>/gi;
const INTERNAL_PREFIX = /^<(severity|thinking|tools-used-before-summary|transcript)\b/i;
const TOOL_RESULT = /^The file .+ has been (updated|created|written)/i;

function cleanText(value) {
  const text = String(value || "")
    .replace(HARNESS_TAG, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!text || INTERNAL_PREFIX.test(text) || TOOL_RESULT.test(text)) return "";
  if (text.startsWith("{") || text.startsWith("[")) return "";
  return text;
}

function partText(part, allowed) {
  if (typeof part === "string") return part;
  if (!part || typeof part !== "object") return "";
  if (part.type && !allowed.includes(part.type)) return "";
  return String(part.text || "");
}

export function contentText(content) {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => partText(part, ["text", "input_text", "output_text"]))
      .filter(Boolean)
      .join("\n");
  }
  if (content && typeof content === "object") return String(content.text || "");
  return "";
}

function humanMessageText(message) {
  if (!message || message.type === "function_call_output") return "";
  if (message.role !== "user") return "";
  const content = message.content ?? message.parts;
  if (Array.isArray(content)) {
    if (
      content.some((part) =>
        ["tool_result", "function_call_output", "function_response", "tool_use", "function_call"].includes(part?.type),
      )
    ) {
      return "";
    }
  }
  return cleanText(contentText(content));
}

export function userTextFrom(body) {
  if (!body || typeof body !== "object") return "";
  // Only the request's last message can be a new human turn. Tool results and
  // harness notices come after it, and replaying an earlier human message on
  // every tool round would record the same turn many times.
  if (typeof body.input === "string") return cleanText(body.input);
  if (Array.isArray(body.messages) && body.messages.length) {
    return humanMessageText(body.messages[body.messages.length - 1]);
  }
  if (Array.isArray(body.input) && body.input.length) {
    const last = body.input[body.input.length - 1];
    if (last?.type && last.type !== "message") return "";
    return humanMessageText(last);
  }
  if (Array.isArray(body.contents) && body.contents.length) {
    const last = body.contents[body.contents.length - 1];
    if (last?.role !== "user") return "";
    const parts = last.parts || last.content;
    if (Array.isArray(parts) && parts.some((part) => part?.functionResponse || part?.function_call)) {
      return "";
    }
    return cleanText(contentText(parts));
  }
  return "";
}

export function assistantTextFrom(reply) {
  if (!reply) return "";
  let text = "";
  if (typeof reply === "string") text = reply;
  else if (Array.isArray(reply.content)) {
    text = reply.content
      .map((part) => partText(part, ["text", "output_text"]))
      .filter(Boolean)
      .join("\n");
  } else if (Array.isArray(reply.choices)) {
    const choice = reply.choices[0] || {};
    text = contentText(choice.message?.content) || String(choice.text || "");
  } else if (typeof reply.output_text === "string") {
    text = reply.output_text;
  } else if (Array.isArray(reply.output)) {
    text = reply.output
      .map((item) =>
        Array.isArray(item?.content)
          ? item.content.map((part) => partText(part, ["text", "output_text"])).filter(Boolean).join("\n")
          : "",
      )
      .filter(Boolean)
      .join("\n");
  } else if (Array.isArray(reply.candidates)) {
    text = contentText(reply.candidates[0]?.content?.parts);
  }
  return cleanText(text);
}

function hash(text) {
  let value = 0x811c9dc5;
  for (let index = 0; index < text.length; index++) {
    value ^= text.charCodeAt(index);
    value = Math.imul(value, 0x01000193) >>> 0;
  }
  return value.toString(16);
}

export function turnFrom(reply, ctx) {
  if (!ctx?.success) return null;
  if (!["local", "novadesk-key"].includes(ctx.origin)) return null;
  if (ctx.kind === "subagent" && ctx.options?.includeSubagents !== true) return null;
  const user = userTextFrom(ctx.request);
  const assistant = assistantTextFrom(reply);
  if (!user || !assistant) return null;
  return {
    source: "novadesk",
    user_text: user.slice(0, 20000),
    assistant_text: assistant.slice(0, 60000),
    model: ctx.model || null,
    agent: ctx.agent || null,
    protocol: ctx.protocol || null,
    session: typeof ctx.session === "string" ? ctx.session : null,
    kind: ctx.kind || null,
    ts: new Date().toISOString(),
  };
}

export async function onResponse(reply, ctx) {
  const payload = turnFrom(reply, ctx);
  if (!payload) return;

  const key = hash(`${payload.session || ""}|${payload.user_text}|${payload.assistant_text}`);
  const now = Date.now();
  if (seen.has(key) && now - seen.get(key) < DEDUPE_MS) return;
  seen.set(key, now);
  if (seen.size > 200) {
    for (const [oldKey, at] of seen) if (now - at > DEDUPE_MS) seen.delete(oldKey);
  }

  try {
    await api("/api/ingest", {
      method: "POST",
      timeout: 5000,
      body: payload,
    });
  } catch (error) {
    console.error("[rage-monitor hooks]", String(error?.message || error));
  }
}
