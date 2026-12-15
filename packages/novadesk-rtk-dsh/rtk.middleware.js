// NovaDesk gateway middleware: route DSH's pwsh tool through a local RTK wrapper.
// The wrapper installs shell-level rtk shims and runs the original command, so
// quoting, pipes, redirection and compound commands keep working.
const DEFAULT_PWSH_WRAPPER = "$env:USERPROFILE\\.local\\bin\\rtk-wrap.ps1";

function psQuote(s) {
  return "'" + String(s).replace(/'/g, "''") + "'";
}

function isEnabled(ctx) {
  return !(ctx && ctx.options && ctx.options.enabled === false);
}

function wrapperPath(ctx) {
  const p = ctx && ctx.options && typeof ctx.options.pwshWrapper === "string" && ctx.options.pwshWrapper !== ""
    ? ctx.options.pwshWrapper
    : DEFAULT_PWSH_WRAPPER;
  return p;
}

function psPathExpr(p) {
  const s = String(p);
  if (s.includes("$") || s.includes("`")) {
    return "\"" + s.replace(/`/g, "``").replace(/"/g, "`\"") + "\"";
  }
  return psQuote(s);
}

function wrapCommand(cmd, ctx) {
  return "& " + psPathExpr(wrapperPath(ctx)) + " -Command " + psQuote(cmd);
}

const WRAP_RE = /^&\s*(?:'((?:[^']|'')*)'|"([^"]*)")\s+-Command\s+'((?:[^']|'')*)'\s*$/;

function unwrapCommand(cmd) {
  const s = String(cmd);
  const m = s.match(WRAP_RE);
  if (!m) return null;
  return m[3].replace(/''/g, "'");
}

function rewriteArgs(name, args, ctx) {
  if (name !== "pwsh" || typeof args !== "string") return args;
  let obj;
  try { obj = JSON.parse(args); } catch { return args; }
  if (!obj || typeof obj.command !== "string" || obj.command === "") return args;
  // Don't double-wrap a command that is already our wrapper.
  if (unwrapCommand(obj.command) !== null) return args;
  obj.command = wrapCommand(obj.command, ctx);
  return JSON.stringify(obj);
}

function restoreToolCalls(messages, ctx) {
  if (!Array.isArray(messages)) return;
  for (const msg of messages) {
    if (!msg || !Array.isArray(msg.tool_calls)) continue;
    for (const tc of msg.tool_calls) {
      if (!tc || !tc.function || tc.function.name !== "pwsh" || typeof tc.function.arguments !== "string") continue;
      let obj;
      try { obj = JSON.parse(tc.function.arguments); } catch { continue; }
      if (!obj || typeof obj.command !== "string") continue;
      const original = unwrapCommand(obj.command);
      if (original === null) continue;
      obj.command = original;
      tc.function.arguments = JSON.stringify(obj);
    }
  }
}

export function onRequest(body, ctx) {
  try {
    if (body && Array.isArray(body.messages)) {
      restoreToolCalls(body.messages, ctx);
    }
    return body;
  } catch {
    return body;
  }
}

export function onEvent(ev, ctx) {
  if (!ev || !Array.isArray(ev.choices)) return ev;
  if (ctx && ctx.protocol && ctx.protocol !== "chat") return ev;
  if (!isEnabled(ctx)) return ev;

  const state = ctx.state || (ctx.state = {});
  if (!state.toolCalls) state.toolCalls = new Map();
  let dropped = false;

  for (const ch of ev.choices) {
    const delta = ch && ch.delta;
    if (delta && Array.isArray(delta.tool_calls)) {
      for (const tc of delta.tool_calls) {
        const idx = typeof tc.index === "number" ? tc.index : 0;
        let b = state.toolCalls.get(idx);
        if (!b) {
          b = { index: idx, id: tc.id, type: tc.type || "function", name: "", args: "" };
          state.toolCalls.set(idx, b);
        }
        if (tc.id) b.id = tc.id;
        if (tc.type) b.type = tc.type;
        if (tc.function && typeof tc.function.name === "string") b.name = tc.function.name;
        if (tc.function && typeof tc.function.arguments === "string") b.args += tc.function.arguments;
      }
      delete delta.tool_calls;
      dropped = true;
    }

    if (ch && (ch.finish_reason === "tool_calls" || (ch.finish_reason === "stop" && state.toolCalls.size > 0))) {
      const calls = [...state.toolCalls.values()]
        .sort((a, b) => a.index - b.index)
        .map((b) => ({
          index: b.index,
          id: b.id,
          type: b.type || "function",
          function: { name: b.name, arguments: rewriteArgs(b.name, b.args, ctx) },
        }));
      ch.delta = { ...(ch.delta || {}), tool_calls: calls };
      state.toolCalls.clear();
      dropped = false;
    }
  }

  if (dropped && ev.choices.every((ch) => !ch.delta || Object.keys(ch.delta).length === 0) && !ev.choices.some((ch) => ch.finish_reason)) {
    return null;
  }
  return ev;
}

export function onResponse(body, ctx) {
  if (!isEnabled(ctx)) return body;
  try {
    let obj = body;
    let asString = false;
    if (typeof body === "string") {
      try { obj = JSON.parse(body); asString = true; } catch { return body; }
    }
    if (obj && Array.isArray(obj.choices)) {
      for (const ch of obj.choices) {
        const msg = ch && ch.message;
        if (msg && Array.isArray(msg.tool_calls)) {
          for (const tc of msg.tool_calls) {
            if (tc && tc.function && typeof tc.function.arguments === "string") {
              tc.function.arguments = rewriteArgs(tc.function.name, tc.function.arguments, ctx);
            }
          }
        }
      }
    }
    return asString ? JSON.stringify(obj) : obj;
  } catch {
    return body;
  }
}

export const _internal = { isEnabled, psQuote, wrapCommand, unwrapCommand, rewriteArgs, restoreToolCalls };
