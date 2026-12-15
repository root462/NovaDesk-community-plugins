#!/usr/bin/env node
// Set up novadesk's provider inside FutureOS and pin the file novadesk may write.
// Run by install.sh / install.ps1, or by hand once.
//
//   node tools/pin-slot.mjs              set up + sync novadesk's catalogue + pin
//   node tools/pin-slot.mjs --list       show what is set up now, change nothing
//   node tools/pin-slot.mjs --dry-run    say what it would change, write nothing
//   node tools/pin-slot.mjs --force      write even if FutureOS is running
//   node tools/pin-slot.mjs --uninstall  remove everything, restore FutureOS
//   node tools/pin-slot.mjs --reset      put the provider back to its inert
//                                        (disconnected) state, so the next
//                                        connect/disconnect is a clean pair
//
// Why this exists: a novadesk agent plugin runs in moejs, with no fs, no network and
// no way to run a command, so it can neither find FutureOS's files nor learn
// novadesk's model list. This script does those parts once:
//
//   models.json   one provider, `novadesk`, in its inert state — a baseUrl that
//                 reaches nothing and an empty model list. Connecting writes the
//                 gateway and the catalogue into it; disconnecting puts these
//                 values back, so FutureOS stops using novadesk entirely.
//   auth.json     the API key for that provider. It is the key, not the client
//                 string, that makes novadesk's usage page say "FutureOS".
//   slot.js       where models.json is, and the catalogue the plugin hands
//                 FutureOS on connect (a plugin has no network to fetch it).
//
// The catalogue is a snapshot: re-run this to refresh it, then reconnect in novadesk
// so FutureOS receives the new list. Everything is idempotent, and each write
// leaves a .bak-<timestamp> copy beside the original.

import { readFileSync, writeFileSync, existsSync, copyFileSync, rmSync } from "node:fs";
import { connect } from "node:net";
import { homedir, platform } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const SLOT_FILE = join(HERE, "..", "slot.js");

const AGENT_ID = "futureos";
const DEFAULT_GATEWAY = "http://127.0.0.1:3425/v1";
// An address nothing listens on: the installed state of the provider. FutureOS
// keeps the entry but cannot reach anything through it, and lists no models.
const INERT = "http://127.0.0.1:9/v1";

const argv = process.argv.slice(2);
const flag = (name) => argv.includes(`--${name}`);
const value = (name) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : null;
};

if (flag("help") || flag("h")) {
  console.log(
    readFileSync(fileURLToPath(import.meta.url), "utf8")
      .split("\n")
      .slice(1, 15)
      .map((l) => l.replace(/^\/\/ ?/, ""))
      .join("\n"),
  );
  process.exit(0);
}

const LIST = flag("list");
const DRY = flag("dry-run");
const FORCE = flag("force");
const UNINSTALL = flag("uninstall");
const RESET = flag("reset");
const PROVIDER = value("provider") || "novadesk";
const GATEWAY = (value("gateway") || process.env.NOVADESK_GATEWAY || DEFAULT_GATEWAY).replace(/\/+$/, "");
const KEY = value("key") || process.env.NOVADESK_AGENT_KEY || `novadesk-${AGENT_ID}`;

const say = (s = "") => console.log(s);
const warn = (s) => console.error(`pin-slot: ${s}`);
let failed = false;
const fail = (s) => {
  failed = true;
  console.error(`pin-slot: ${s}`);
};

// ---------------------------------------------------------------- where FutureOS is

function futureHome() {
  return value("dir") || process.env.FUTURE_HOME || join(homedir(), ".future");
}

const HOME_DIR = futureHome();
const AGENT_DIR = join(HOME_DIR, "agent");
const MODELS = value("config") || join(AGENT_DIR, "models.json");
const SETTINGS = join(AGENT_DIR, "settings.json");
const AUTH = join(AGENT_DIR, "auth.json");
const SOCKET = join(HOME_DIR, "run", "agent.sock");
const SNAPSHOT = join(AGENT_DIR, ".novadesk-connector-original.json");

// fold /Users/you and C:\Users\you to ~ so the pinned path survives a rename of
// the home folder, and stays readable in the repo
function fold(file) {
  const home = homedir();
  if (file === home) return "~";
  if (file.startsWith(home + "/") || file.startsWith(home + "\\")) return "~" + file.slice(home.length);
  return file;
}

// ---------------------------------------------------------------- small JSON helpers

function readJson(file, fallback) {
  if (!existsSync(file)) return { value: fallback, existed: false };
  const raw = readFileSync(file, "utf8");
  if (!raw.trim()) return { value: fallback, existed: true };
  try {
    return { value: JSON.parse(raw), existed: true, raw };
  } catch (err) {
    fail(`${file} is not valid JSON (${err.message}); leaving it alone`);
    process.exit(1);
  }
}

let stamp = null;
function backup(file) {
  stamp ??= new Date().toISOString().replace(/[:.]/g, "-");
  const copy = `${file}.bak-${stamp}`;
  copyFileSync(file, copy);
  return copy;
}

function writeJson(file, value, existedBefore, rawBefore) {
  const next = JSON.stringify(value, null, 2) + "\n";
  if (existedBefore && rawBefore !== undefined) {
    try {
      if (JSON.stringify(JSON.parse(rawBefore)) === JSON.stringify(value) && rawBefore === next) return { changed: false };
      if (JSON.stringify(JSON.parse(rawBefore)) === JSON.stringify(value)) return { changed: false };
    } catch {}
  }
  if (DRY) return { changed: true };
  const saved = existsSync(file) ? backup(file) : null;
  writeFileSync(file, next);
  return { changed: true, backup: saved };
}

// ---------------------------------------------------------------- is FutureOS up?

function agentAnswers(timeoutMs = 700) {
  if (platform() === "win32") return null; // named pipes, not a unix socket
  if (!existsSync(SOCKET)) return false;
  return new Promise((resolve) => {
    const sock = connect(SOCKET);
    const done = (answer) => {
      sock.destroy();
      resolve(answer);
    };
    sock.setTimeout(timeoutMs);
    sock.once("connect", () => done(true));
    sock.once("timeout", () => done(false));
    sock.once("error", () => done(false));
  });
}

// ---------------------------------------------------------------- novadesk's catalogue

async function fetchCatalogue() {
  const url = `${GATEWAY}/models`;
  try {
    const res = await fetch(url, {
      signal: AbortSignal.timeout(6000),
      headers: { Authorization: `Bearer ${KEY}` },
    });
    if (!res.ok) return { error: `${url} answered ${res.status}` };
    const body = await res.json();
    const list = Array.isArray(body?.data) ? body.data : null;
    if (!list) return { error: `${url} did not return a model list` };
    return { models: list.map(toCatalogueEntry).filter((m) => m.id) };
  } catch (err) {
    return { error: `${url}: ${err.message}` };
  }
}

// What the plugin needs to build one provider model. Prices are left out on
// purpose: novadesk quotes them per token in a currency FutureOS asks for per 1M
// tokens, and guessing the currency would mislabel every request.
function toCatalogueEntry(m) {
  const input = Array.isArray(m?.modalities?.input) ? m.modalities.input : ["text"];
  return {
    id: String(m?.id ?? ""),
    name: String(m?.display_name || m?.novadesk_label || m?.id || ""),
    context: Number(m?.context_window || m?.context_length || 0) || 0,
    output: Number(m?.max_output_tokens || 0) || 0,
    images: input.includes("image"),
    reasoning: Boolean(m?.reasoning),
  };
}

// ---------------------------------------------------------------- --list

if (LIST) {
  const models = readJson(MODELS, {}).value;
  const auth = readJson(AUTH, {}).value;
  const settings = readJson(SETTINGS, {}).value;
  const provider = models?.providers?.[PROVIDER];
  const count = Array.isArray(provider?.models) ? provider.models.length : 0;
  const state = !provider
    ? "not configured"
    : provider.baseUrl === GATEWAY && count > 0
      ? "CONNECTED"
      : provider.baseUrl === INERT || count === 0
        ? "inert (nothing routes to novadesk)"
        : `points at ${provider.baseUrl}`;
  const slot = existsSync(SLOT_FILE) ? readFileSync(SLOT_FILE, "utf8") : "";
  const pinned = /export const SETTINGS = (null|"[^"]*")/.exec(slot)?.[1] ?? "?";
  const catalogue = /export const CATALOGUE = \[(.*?)\];/s.exec(slot)?.[1]?.trim() ? "catalogue pinned" : "catalogue empty";
  const up = await agentAnswers();
  say(`FutureOS home : ${HOME_DIR}${existsSync(AGENT_DIR) ? "" : "  (no agent folder — has FutureOS run yet?)"}`);
  say(`models.json   : ${MODELS}${existsSync(MODELS) ? "" : "  (missing)"}`);
  say(`provider      : ${PROVIDER} — ${state}`);
  if (provider) {
    say(`  baseUrl     : ${provider.baseUrl}`);
    say(`  models      : ${count}${provider.models?.[0] ? `  (first: ${provider.models[0].id})` : ""}`);
    say(`  key         : ${auth?.[PROVIDER]?.key ? "set" : "NOT SET"}`);
  }
  say(`defaultModel  : ${JSON.stringify(settings?.defaultModel ?? null)}`);
  say(`slot.js       : SETTINGS = ${pinned}, ${catalogue}`);
  say(`agent running : ${up === true ? "yes" : up === null ? "unknown (Windows)" : "no"}`);
  process.exit(0);
}

// ---------------------------------------------------------------- snapshot

// What FutureOS looked like before this connector touched it, so `--uninstall` can
// put it back exactly: the provider is something novadesk can restore on disconnect,
// but the entry itself (and the key) has to be removed by this script.
function takeSnapshot() {
  if (existsSync(SNAPSHOT)) return null; // first install only
  const snap = { createdAt: new Date().toISOString(), futureHome: HOME_DIR, files: {} };
  for (const [name, file] of [["models", MODELS], ["settings", SETTINGS], ["auth", AUTH]]) {
    snap.files[name] = existsSync(file) ? { existed: true, raw: readFileSync(file, "utf8") } : { existed: false };
  }
  if (DRY) return snap;
  writeFileSync(SNAPSHOT, JSON.stringify(snap, null, 2) + "\n");
  return snap;
}

function isOurs(id, provider) {
  return (id === PROVIDER || id.startsWith(`${PROVIDER}-`)) && (!provider?.baseUrl || provider.baseUrl === GATEWAY || provider.baseUrl === INERT);
}

// after our keys are removed, if the document equals the snapshot, put the
// snapshot's own text back so the file keeps its original formatting
function restoreIfSame(file, value, snapEntry, existed) {
  if (!existed || !snapEntry?.existed) return false;
  try {
    if (JSON.stringify(JSON.parse(snapEntry.raw)) !== JSON.stringify(value)) return false;
  } catch {
    return false;
  }
  if (!DRY) writeFileSync(file, snapEntry.raw);
  return true;
}

// ---------------------------------------------------------------- --reset

// A provider left connected without a novadesk stash (an install from before the
// plugin owned models.json, or a hand-edited file) cannot be disconnected: there is
// nothing for novadesk to put back. --reset restores the inert state, so the next
// connect records it and the next disconnect returns to it.
if (RESET) {
  const running = await agentAnswers();
  if (running === true && !FORCE && !DRY) {
    fail(`FutureOS is running (it answers on ${SOCKET}). Quit it first: its Agent rewrites models.json.`);
    process.exit(1);
  }
  const { value: models, existed, raw } = readJson(MODELS, {});
  const next = models && typeof models === "object" ? models : {};
  if (!next.providers || typeof next.providers !== "object") next.providers = {};
  const existing = next.providers[PROVIDER] || {};
  next.providers[PROVIDER] = {
    ...existing,
    name: existing.name || PROVIDER,
    api: existing.api || "openai-completions",
    baseUrl: INERT,
    models: [],
  };
  const wasConnected = existing.baseUrl === GATEWAY || (existing.models?.length ?? 0) > 0;
  const res = writeJson(MODELS, next, existed, raw);
  say(
    res.changed
      ? `→ models.json: provider "${PROVIDER}" reset to inert${wasConnected ? " (was connected)" : ""}${res.backup ? `  [backup ${res.backup.split("/").pop()}]` : ""}`
      : `→ models.json: provider "${PROVIDER}" already inert`,
  );
  const { value: settings2, existed: sExisted, raw: sRaw } = readJson(SETTINGS, {});
  if (sExisted && typeof settings2?.defaultModel === "string" && settings2.defaultModel.startsWith(`${PROVIDER}/`)) {
    delete settings2.defaultModel;
    writeJson(SETTINGS, settings2, sExisted, sRaw);
    say("→ settings.json: defaultModel pointing at novadesk cleared");
  }
  say("");
  say(DRY ? "Dry run: nothing was written." : "Now connect in novadesk (Agents → FutureOS → pick a model), then open FutureOS.");
  process.exit(failed ? 1 : 0);
}

// ---------------------------------------------------------------- --uninstall

if (UNINSTALL) {
  const snap = existsSync(SNAPSHOT) ? JSON.parse(readFileSync(SNAPSHOT, "utf8")) : null;
  const running = await agentAnswers();
  if (running === true && !FORCE && !DRY) {
    fail(
      `FutureOS is running (it answers on ${SOCKET}).\n` +
        `  Quit FutureOS so nothing rewrites models.json underneath this, then run it again.`,
    );
    process.exit(1);
  }

  {
    const { value: models, existed, raw } = readJson(MODELS, {});
    const next = models && typeof models === "object" ? models : {};
    if (next.providers && typeof next.providers === "object") {
      const gone = Object.keys(next.providers).filter((id) => isOurs(id, next.providers[id]));
      for (const id of gone) delete next.providers[id];
      say(gone.length ? `→ models.json: removed ${gone.join(", ")}` : "→ models.json: nothing of this connector's");
    }
    const empty = !next.providers || Object.keys(next.providers).length === 0;
    const pristine = snap ? !snap.files.models.existed : empty;
    if (pristine && empty && existed) {
      if (!DRY) rmSync(MODELS);
      say("→ models.json: removed (FutureOS had none before)");
    } else if (existed) {
      if (restoreIfSame(MODELS, next, snap?.files?.models, existed)) say("→ models.json: restored byte for byte");
      else writeJson(MODELS, next, existed, raw);
    }
  }

  {
    const { value: auth, existed, raw } = readJson(AUTH, {});
    const next = auth && typeof auth === "object" ? auth : {};
    const gone = Object.keys(next).filter((id) => id === PROVIDER || id.startsWith(`${PROVIDER}-`));
    for (const id of gone) delete next[id];
    const empty = Object.keys(next).length === 0;
    const pristine = snap ? !snap.files.auth.existed : empty;
    if (pristine && empty && existed) {
      if (!DRY) rmSync(AUTH);
      say("→ auth.json: removed (FutureOS had none before)");
    } else if (existed) {
      if (gone.length && !restoreIfSame(AUTH, next, snap?.files?.auth, existed)) writeJson(AUTH, next, existed, raw);
      if (gone.length) say(`→ auth.json: removed ${gone.join(", ")}`);
    }
  }

  {
    const { value: settings, existed, raw } = readJson(SETTINGS, {});
    const next = settings && typeof settings === "object" ? settings : {};
    delete next.novadeskModel;
    const current = typeof next.defaultModel === "string" ? next.defaultModel : "";
    const ours = current === "" || current.startsWith(`${PROVIDER}/`);
    if (ours) {
      const before = snap?.files?.settings;
      if (before && before.existed) {
        const old = JSON.parse(before.raw);
        if (Object.prototype.hasOwnProperty.call(old, "defaultModel")) next.defaultModel = old.defaultModel;
        else delete next.defaultModel;
      } else {
        delete next.defaultModel;
      }
      say(`→ settings.json: defaultModel restored to ${JSON.stringify(next.defaultModel ?? null)}`);
    } else {
      say(`→ settings.json: left "${current}" alone (it is not this connector's)`);
    }
    const empty = Object.keys(next).length === 0;
    const pristine = snap ? !snap.files.settings.existed : empty;
    if (pristine && empty && existed) {
      if (!DRY) rmSync(SETTINGS);
      say("→ settings.json: removed (FutureOS had none before)");
    } else if (existed) {
      if (!restoreIfSame(SETTINGS, next, snap?.files?.settings, existed)) writeJson(SETTINGS, next, existed, raw);
    }
  }

  if (!DRY && existsSync(SLOT_FILE)) {
    const slot = readFileSync(SLOT_FILE, "utf8")
      .replace(/^export const SETTINGS = .*$/m, "export const SETTINGS = null;")
      .replace(/^export const CATALOGUE = \[[\s\S]*?\];/m, "export const CATALOGUE = [];");
    writeFileSync(SLOT_FILE, slot);
    say("→ slot.js: unpinned");
  }
  if (!DRY && existsSync(SNAPSHOT)) rmSync(SNAPSHOT);
  say("");
  say(DRY ? "Dry run: nothing was written." : "FutureOS is back to its own settings. Remove the plugin: novadesk plugin rm futureos-connector");
  process.exit(failed ? 1 : 0);
}

// ---------------------------------------------------------------- main

if (!existsSync(AGENT_DIR)) {
  fail(
    `no FutureOS agent folder at ${AGENT_DIR}.\n` +
      `  Install FutureOS and run it once, so it creates ~/.future/agent.\n` +
      `  A different location: --dir <path>  or  FUTURE_HOME=<path>`,
  );
  process.exit(1);
}

const running = await agentAnswers();
if (running === true && !FORCE && !DRY) {
  fail(
    `FutureOS is running (it answers on ${SOCKET}).\n` +
      `  Quit FutureOS and run this again: it has to write models.json, and its Agent\n` +
      `  rewrites that file from memory. Or pass --force if you know better.`,
  );
  process.exit(1);
}

if (!DRY && takeSnapshot()) say(`→ snapshot: ${SNAPSHOT.split("/").pop()}`);

// 1. novadesk's catalogue, into slot.js: the plugin has no network of its own, and
//    it needs the whole list to give FutureOS something to switch between
let catalogue = [];
{
  const got = await fetchCatalogue();
  const slot = existsSync(SLOT_FILE) ? readFileSync(SLOT_FILE, "utf8") : null;
  if (slot === null) {
    fail(`no slot.js next to tools/ (${SLOT_FILE})`);
    process.exit(1);
  }
  if (got.models) catalogue = got.models;
  else {
    const kept = /export const CATALOGUE = \[([\s\S]*?)\];/.exec(slot)?.[1]?.trim();
    if (kept) {
      try {
        catalogue = JSON.parse(`[${kept}]`);
      } catch {
        catalogue = [];
      }
    }
    warn(
      `could not read novadesk's model list (${got.error}).\n` +
        `  Keeping the ${catalogue.length} entries already in slot.js. Start novadesk and run this again.`,
    );
  }

  const rendered = slot
    .replace(/^export const SETTINGS = .*$/m, `export const SETTINGS = ${JSON.stringify(fold(MODELS))};`)
    .replace(/^export const PROVIDER = .*$/m, `export const PROVIDER = ${JSON.stringify(PROVIDER)};`)
    .replace(/^export const CATALOGUE = \[[\s\S]*?\];/m, `export const CATALOGUE = ${JSON.stringify(catalogue)};`);
  if (rendered === slot) {
    say(`→ slot.js: already pinned to ${fold(MODELS)} with ${catalogue.length} models`);
  } else if (DRY) {
    say(`→ slot.js: would pin ${fold(MODELS)} with ${catalogue.length} models`);
  } else {
    writeFileSync(SLOT_FILE, rendered);
    say(`→ slot.js: pinned ${fold(MODELS)} with ${catalogue.length} models from ${GATEWAY}/models`);
  }
}

// 2. the provider, in its installed (inert) state. Connecting fills it in and
//    disconnecting empties it again, so nothing here may overwrite a live
//    connection: only a missing provider is created.
{
  const { value: models, existed, raw } = readJson(MODELS, {});
  const next = models && typeof models === "object" ? models : {};
  if (!next.providers || typeof next.providers !== "object" || Array.isArray(next.providers)) next.providers = {};
  const existing = next.providers[PROVIDER];
  if (existing) {
    say(`→ models.json: provider "${PROVIDER}" already there (${existing.models?.length ?? 0} models, ${existing.baseUrl})`);
  } else {
    next.providers[PROVIDER] = { name: PROVIDER, api: "openai-completions", baseUrl: INERT, models: [] };
    const res = writeJson(MODELS, next, existed, raw);
    say(`→ models.json: provider "${PROVIDER}" created inert${res.backup ? `  [backup ${res.backup.split("/").pop()}]` : ""}`);
  }
}

// 3. the key: FutureOS keeps it for the provider id, and it is what novadesk credits
{
  const { value: auth, existed, raw } = readJson(AUTH, {});
  const next = auth && typeof auth === "object" ? auth : {};
  const before = next[PROVIDER];
  next[PROVIDER] = { ...(before && typeof before === "object" ? before : {}), type: "api_key", key: KEY };
  const res = writeJson(AUTH, next, existed, raw);
  say(
    `→ auth.json: key ${KEY} on "${PROVIDER}"` +
      (res.changed ? "" : " (already there)") +
      (res.backup ? `  [backup ${res.backup.split("/").pop()}]` : ""),
  );
}

if (DRY) {
  say("");
  say("Dry run: nothing was written.");
  process.exit(failed ? 1 : 0);
}

say("");
if (failed) process.exit(1);
say("Done. In novadesk → Agents → the FutureOS row, connect and pick a model or a group.");
say("Then open FutureOS: it starts on that model, and its own picker offers every model novadesk serves.");
say("To undo: quit FutureOS, then run this script with --uninstall.");
