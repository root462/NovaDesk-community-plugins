// Maki's file layout and its CLI, resolved once per process.
//
// Maki keeps config under ~/.config/maki and state under
// ~/.local/state/maki (both XDG). Everything here reads and writes maki's
// own files; the plugin never reimplements maki's parsers.

import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

const HOME = homedir();

/** ~/.config/maki — where maki keeps init.lua, providers.toml, mcp.toml. */
export const configDir = () =>
  process.env.NOVADESK_MAKI_CONFIG || join(HOME, ".config", "maki");

/** ~/.local/state/maki — where maki keeps sessions, the model, and auth. */
export const stateDir = () =>
  process.env.NOVADESK_MAKI_STATE || join(HOME, ".local", "state", "maki");

/** Path to the maki binary. Overridable through the plugin option. */
export function makiBin(options = {}) {
  const value = String(options?.makiBin || "").trim();
  return value || "maki";
}

/** Expand a leading ~ the way maki would. */
export function expand(path) {
  if (typeof path !== "string") return path;
  if (path === "~") return HOME;
  if (path.startsWith("~/")) return join(HOME, path.slice(2));
  return path;
}

/** Run maki and return stdout. Non-zero exits resolve to { error, stdout }. */
function run(bin, args, { cwd, timeout = 30_000 } = {}) {
  return new Promise((resolve) => {
    execFile(
      bin,
      args,
      { cwd, maxBuffer: 64 * 1024 * 1024, timeout, env: process.env },
      (error, stdout, stderr) => {
        resolve({
          ok: !error,
          code: error?.code,
          stdout: stdout ?? "",
          stderr: stderr ?? "",
          error: error ? String(stderr || error.message || error.code || "maki failed") : null,
        });
      }
    );
  });
}

/** `maki session list --global --json` → a JSON array of session summaries. */
export async function listSessions(options = {}) {
  const bin = makiBin(options);
  const res = await run(bin, ["session", "list", "--global", "--json"], { cwd: options.cwd });
  if (!res.ok) return { ok: false, error: res.error, sessions: [] };
  let sessions;
  try {
    sessions = JSON.parse(res.stdout || "[]");
  } catch {
    return { ok: false, error: "maki session list returned no JSON", sessions: [] };
  }
  return { ok: true, sessions: Array.isArray(sessions) ? sessions : [] };
}

/** `maki session export <id>` → the portable JSON transcript. */
export async function exportSession(id, options = {}) {
  const bin = makiBin(options);
  const res = await run(bin, ["session", "export", id], { cwd: options.cwd });
  if (!res.ok) return { ok: false, error: res.error, transcript: null };
  let transcript;
  try {
    transcript = JSON.parse(res.stdout || "null");
  } catch {
    return { ok: false, error: "maki session export returned no JSON", transcript: null };
  }
  return { ok: true, transcript };
}

/** `maki models` → the model catalog lines ("provider/model"). */
export async function listModels(options = {}) {
  const bin = makiBin(options);
  const res = await run(bin, ["models"], { cwd: options.cwd });
  const models = [];
  for (const line of (res.stdout || "").split("\n")) {
    const id = line.trim();
    if (id && !id.startsWith("warning:")) models.push(id);
  }
  return { ok: res.ok, models };
}

/** Read the current model from ~/.local/state/maki/model. */
export function readCurrentModel() {
  try {
    return readFileSync(join(stateDir(), "model"), "utf8").trim() || null;
  } catch {
    return null;
  }
}

/** Write the current model the way maki's own -m flag would persist it. */
export function writeCurrentModel(model) {
  const dir = stateDir();
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "model"), model.endsWith("\n") ? model : model + "\n", "utf8");
}

/**
 * Read a session's token usage straight from its JSONL file, which maki
 * writes one record per turn. The last `meta` record carries token_usage;
 * summing per model gives a per-model breakdown without starting maki.
 */
export function readSessionUsage(id) {
  const file = join(stateDir(), "sessions", `${id}.jsonl`);
  if (!existsSync(file)) return null;
  let input = 0,
    output = 0,
    cacheWrite = 0,
    cacheRead = 0;
  let title = null;
  let model = null;
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (!line.trim()) continue;
    let record;
    try {
      record = JSON.parse(line);
    } catch {
      continue;
    }
    if (record.t === "header") model = record.model ?? model;
    if (record.t === "meta") {
      if (record.title) title = record.title;
      const usage = record.token_usage;
      if (usage) {
        input += usage.input_tokens ?? 0;
        output += usage.output_tokens ?? 0;
        cacheWrite += usage.cache_creation_input_tokens ?? 0;
        cacheRead += usage.cache_read_input_tokens ?? 0;
      }
    }
  }
  return { id, title, model, input, output, cacheWrite, cacheRead };
}

/** Summaries across every session on disk, enriched with token usage. */
export function usageSummary(sessions) {
  const byModel = {};
  let input = 0,
    output = 0,
    cacheWrite = 0,
    cacheRead = 0,
    total = 0;
  for (const session of sessions) {
    const usage = readSessionUsage(session.id);
    if (!usage) continue;
    total += 1;
    input += usage.input;
    output += usage.output;
    cacheWrite += usage.cacheWrite;
    cacheRead += usage.cacheRead;
    const model = usage.model || "unknown";
    const bucket = byModel[model] ?? { model, input: 0, output: 0, cacheWrite: 0, cacheRead: 0, sessions: 0, tokens: 0 };
    bucket.input += usage.input;
    bucket.output += usage.output;
    bucket.cacheWrite += usage.cacheWrite;
    bucket.cacheRead += usage.cacheRead;
    bucket.tokens += usage.input + usage.output + usage.cacheWrite + usage.cacheRead;
    bucket.sessions += 1;
    byModel[model] = bucket;
  }
  return {
    total,
    input,
    output,
    cacheWrite,
    cacheRead,
    tokens: input + output + cacheWrite + cacheRead,
    byModel: Object.values(byModel).sort((a, b) => b.tokens - a.tokens),
  };
}

/** Read the list of MCP servers from ~/.config/maki/mcp.toml (names only). */
export function readMcpServers() {
  const servers = [];
  try {
    const text = readFileSync(join(configDir(), "mcp.toml"), "utf8");
    for (const line of text.split("\n")) {
      const match = line.match(/^\s*\[mcp\.([^\]]+)\]\s*$/);
      if (match) servers.push(match[1]);
    }
  } catch {
    /* No mcp.toml yet is not an error. */
  }
  return servers;
}

/** Read the skills on disk: SKILL.md folders under the config skills dir. */
export function readSkills() {
  const skills = [];
  const dir = join(configDir(), "skills");
  try {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) skills.push(entry.name);
    }
  } catch {
    /* No skills dir yet is not an error. */
  }
  skills.sort();
  return skills;
}
