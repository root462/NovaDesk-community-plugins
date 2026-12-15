// Translates the bridge file novadesk writes into maki's own files.
//
// NovaDesk edits one JSON file, the agent's `config` (~/.config/maki/
// novadesk-agent.json), holding the picked model under "model" and the
// gateway provider under "provider" — the keys `connect` returns. Maki
// itself never reads that JSON, so the host part reads it here and turns
// it into:
//
//   - ~/.local/state/maki/model          — the model id maki starts on
//   - [novadesk] in ~/.config/maki/providers.toml — the gateway provider,
//     so maki discovers its models and knows where to send requests
//
// The user's own providers, and every other key in providers.toml, are
// left exactly as they were.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { configDir, expand, readCurrentModel, stateDir, writeCurrentModel } from "./maki.mjs";

/** Read the bridge file novadesk writes, or null when there is none yet. */
export function readBridge(options = {}) {
  const file = expand(options.configFile);
  if (!file) return null;
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

/**
 * A minimal TOML section editor for providers.toml. Maki's provider file is
 * a set of flat `[name]` tables; we read every section, replace the `novadesk`
 * one (or append it), and write the rest back untouched.
 */
export function setTomlSection(text, name, fields) {
  const lines = text.length ? text.split("\n") : [];
  const sections = []; // { name, start, end } — end is exclusive
  let header = null;
  for (let i = 0; i < lines.length; i++) {
    const match = lines[i].match(/^\s*\[([^\]]+)\]\s*(?:#.*)?$/);
    if (match) {
      header = { name: match[1].trim(), start: i, end: lines.length };
      sections.push(header);
    } else if (header) {
      header.end = i;
    }
  }

  const newFields = Object.entries(fields)
    .map(([key, value]) => `${key} = ${formatToml(value)}`)
    .join("\n");

  const existing = sections.find((s) => s.name === name);
  if (existing) {
    const next = [...lines];
    const body = newFields ? newFields + "\n" : "";
    next.splice(existing.start, existing.end - existing.start, `[${name}]`, body);
    return next.join("\n").replace(/\n+$/, "\n");
  }

  // Append a new section, keeping the file's trailing newline tidy.
  const base = lines.join("\n").replace(/\n+$/, "");
  if (!base) return `[${name}]\n${newFields}\n`;
  return `${base}\n\n[${name}]\n${newFields}\n`;
}

function formatToml(value) {
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") return String(value);
  return JSON.stringify(String(value));
}

/** Write the [novadesk] provider into providers.toml, keeping the rest. */
export function writeProvider(baseUrl, options = {}) {
  const file = join(configDir(), "providers.toml");
  let text = "";
  try {
    text = readFileSync(file, "utf8");
  } catch {
    /* A missing file means no providers yet. */
  }
  const fields = {
    display_name: "NovaDesk",
    protocol: "openai",
    base_url: baseUrl,
    api_key_env: "NOVADESK_API_KEY",
    discover_models: true,
  };
  const next = setTomlSection(text, "novadesk", fields);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, next, "utf8");
  return next;
}

/**
 * Apply the bridge to maki's files. Returns a summary of what changed so
 * the host part can log and the page can show it.
 */
export function sync(options = {}) {
  const bridge = readBridge(options);
  if (!bridge) {
    return { ok: false, applied: false, error: "no bridge file yet" };
  }

  const model = bridge.model;
  const provider = bridge.provider ?? {};
  const baseUrl = provider.base_url;

  const applied = { model: null, provider: null, previousModel: readCurrentModel() };

  if (typeof model === "string" && model) {
    writeCurrentModel(model);
    applied.model = model;
  }

  if (typeof baseUrl === "string" && baseUrl) {
    writeProvider(baseUrl, options);
    applied.provider = { base_url: baseUrl, api_key_env: provider.api_key_env ?? "NOVADESK_API_KEY" };
  }

  return { ok: true, applied };
}

/** Where maki's files live, for diagnostics. */
export function paths(options = {}) {
  return {
    bridge: expand(options.configFile) ?? join(configDir(), "novadesk-agent.json"),
    providers: join(configDir(), "providers.toml"),
    model: join(stateDir(), "model"),
  };
}
