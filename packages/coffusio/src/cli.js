#!/usr/bin/env node
// Offline preview CLI: shows exactly what the middleware would inject for a
// given user turn, without running a NovaDesk gateway or calling any model.
import { readFileSync } from "node:fs";
import { normalizeOptions } from "./config.js";
import { onRequest } from "./middleware.js";

const USAGE = `Usage: node src/cli.js --text "<user turn>" [options]

Offline preview of the instruction Coffusio would inject. No network calls.

Options:
  --text <text>            User turn to route (required; repeatable, joined by newline)
  --model <id>             Incoming model id, for modelProfiles/modelSeats/modelAllowlist
  --agent <name>           Incoming agent name, for agentAllowlist
  --protocol <name>        chat (default) | responses | anthropic | gemini
  --session <id>           Session id, used by activationMode=session
  --options <json>         Middleware options as a JSON object
  --options-file <path>    Read middleware options JSON from a file
  --show-body              Print the injected request body instead of the instruction
  --json                   Print one JSON document on stdout (errors included)
  --help                   Show this help

Exit codes: 0 injected, 1 error, 2 nothing would be injected.

Examples:
  node src/cli.js --text "冷咖啡 脱壳加固" --channel binary
  node src/cli.js --text "cold coffee" --activation-mode manual --json
`;

function fail(code, message, json) {
  if (json) {
    process.stdout.write(JSON.stringify({ ok: false, code, message }) + "\n");
  } else {
    process.stderr.write("error: " + message + "\n");
  }
  process.exit(1);
}

function parseArgs(argv) {
  const result = { text: [], showBody: false, json: false, help: false };
  const takesValue = new Set([
    "text", "model", "agent", "protocol", "session", "options", "options-file",
    "activation-mode", "work-mode", "channel", "profile",
  ]);
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith("--")) throw new Error("unexpected argument: " + arg);
    const key = arg.slice(2);
    if (key === "show-body") { result.showBody = true; continue; }
    if (key === "json") { result.json = true; continue; }
    if (key === "help") { result.help = true; continue; }
    if (!takesValue.has(key)) throw new Error("unknown option: --" + key);
    const value = argv[i + 1];
    if (value === undefined || value.startsWith("--")) throw new Error("--" + key + " needs a value");
    i += 1;
    if (key === "text") result.text.push(value);
    else result[key] = value;
  }
  return result;
}

function buildBody(protocol, text) {
  if (protocol === "responses") return { model: "preview", input: [{ role: "user", content: [{ type: "input_text", text }] }] };
  if (protocol === "anthropic") return { model: "preview", messages: [{ role: "user", content: [{ type: "text", text }] }] };
  if (protocol === "gemini") return { model: "preview", contents: [{ role: "user", parts: [{ text }] }] };
  return { model: "preview", messages: [{ role: "user", content: text }] };
}

function extractInstruction(body, injected, protocol) {
  if (protocol === "chat") {
    const before = new Set((body.messages || []).map(function (message) { return message.content; }));
    for (const message of injected.messages || []) {
      if (typeof message.content === "string" && message.content.includes("COFFUSIO:BEGIN") && !before.has(message.content)) {
        return message.content;
      }
    }
    return "";
  }
  const strip = function (value) {
    if (typeof value === "string") return value;
    if (value && Array.isArray(value.parts)) return value.parts.map(function (part) { return part.text || ""; }).join("\n");
    if (Array.isArray(value)) return value.map(function (part) { return bareString(part); }).join("\n");
    return "";
  };
  const field = protocol === "responses" ? "instructions" : protocol === "anthropic" ? "system" : "systemInstruction";
  const after = strip(injected[field] !== undefined ? injected[field] : injected.system_instruction);
  const index = after.indexOf("COFFUSIO:BEGIN");
  return index === -1 ? "" : after.slice(index);
}

function bareString(part) {
  if (typeof part === "string") return part;
  if (part && typeof part.text === "string") return part.text;
  return "";
}

function main(argv) {
  const args = parseArgs(argv);
  if (args.help) { process.stdout.write(USAGE); return 0; }
  const protocol = args.protocol || "chat";
  if (!["chat", "responses", "anthropic", "gemini"].includes(protocol)) {
    throw new Error("--protocol must be chat, responses, anthropic or gemini");
  }
  const text = args.text.join("\n").trim();
  if (!text) throw new Error("--text is required");

  let raw = {};
  if (args["options-file"]) raw = JSON.parse(readFileSync(args["options-file"], "utf8"));
  if (args.options) raw = JSON.parse(args.options);
  if (args["activation-mode"]) raw.activationMode = args["activation-mode"];
  if (args["work-mode"]) raw.workMode = args["work-mode"];
  if (args.channel) raw.channel = args.channel;
  if (args.profile) raw.profile = args.profile;

  const options = normalizeOptions(raw);
  const body = buildBody(protocol, text);
  const ctx = { options, protocol, model: args.model || "", agent: args.agent || "", sessionId: args.session || "" };
  const injected = onRequest(body, ctx);

  if (!injected) {
    const reason = !options.enabled ? "middleware disabled"
      : /^(manual|conversation|session)$/.test(options.activationMode) ? "activationMode=" + options.activationMode + " did not activate for this turn"
      : "no eligible user turn or blocked by an allowlist";
    if (args.json) {
      process.stdout.write(JSON.stringify({ ok: true, injected: false, reason, activationMode: options.activationMode }) + "\n");
    } else {
      process.stdout.write("not injected: " + reason + "\n");
    }
    return 2;
  }

  const instruction = extractInstruction(body, injected, protocol);
  const summary = {
    ok: true,
    injected: true,
    protocol,
    activationMode: options.activationMode,
    workMode: options.workMode,
    profile: options.profile,
    instructionChars: instruction.length,
    instruction,
    injectedBody: args.showBody ? injected : undefined,
  };
  if (args.json) {
    process.stdout.write(JSON.stringify(summary) + "\n");
  } else {
    process.stdout.write("protocol: " + protocol + "  activationMode: " + options.activationMode + "  workMode: " + options.workMode + "  profile: " + options.profile + "  chars: " + instruction.length + "\n");
    process.stdout.write((args.showBody ? JSON.stringify(injected, null, 2) : instruction) + "\n");
  }
  return 0;
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (error) {
  fail("invalid_arguments", error && error.message ? error.message : String(error), process.argv.includes("--json"));
}