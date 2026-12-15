import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const SLOT = /^[0-9a-f]{32}$/;

export function homeOf(env = process.env) {
  return env.HOME || env.USERPROFILE || os.homedir();
}

export function userConfigDir(env = process.env, platform = process.platform) {
  const home = homeOf(env);
  if (platform === "darwin") return path.join(home, "Library", "Application Support");
  if (platform === "win32") return env.APPDATA || path.join(home, "AppData", "Roaming");
  return env.XDG_CONFIG_HOME || path.join(home, ".config");
}

// NovaDesk 的两份 userData 都要 stat：orca.go 的 Orca，以及文档里的 orca。
export function orcaUserDataCandidates(env = process.env, platform = process.platform) {
  const home = homeOf(env);
  if (platform === "darwin") {
    const base = path.join(home, "Library", "Application Support");
    return [path.join(base, "Orca"), path.join(base, "orca")];
  }
  if (platform === "win32") {
    const base = env.APPDATA || path.join(home, "AppData", "Roaming");
    return [path.join(base, "Orca"), path.join(base, "orca")];
  }
  const base = env.XDG_CONFIG_HOME || path.join(home, ".config");
  return [path.join(base, "Orca"), path.join(base, "orca")];
}

export function existsDir(p) {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

function real(p) {
  try {
    return fs.realpathSync(p);
  } catch {
    return path.resolve(p);
  }
}

export function isSlotDir(dir) {
  return existsDir(path.join(dir, "brain")) || existsFile(path.join(dir, "conversation_summaries.db"));
}

function existsFile(p) {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

function slotChildren(root) {
  if (!existsDir(root)) return [];
  let names = [];
  try {
    names = fs.readdirSync(root);
  } catch {
    return [];
  }
  const out = [];
  for (const name of names) {
    if (!SLOT.test(name)) continue;
    const dir = path.join(root, name);
    if (!existsDir(dir) || !isSlotDir(dir)) continue;
    out.push(dir);
  }
  return out;
}

function looksLikeAgy(args) {
  if (!args?.length) return false;
  const base = path.basename(args[0]).toLowerCase();
  if (base === "agy" || base.startsWith("agy.") || base.includes("antigravity")) return true;
  return args.slice(1).some((arg) => arg === "agy" || arg === "antigravity");
}

// 只收 agy 进程的 --gemini-dir。不扫整段命令行，避免路径里碰巧带有 agy。
export function geminiDirsFromCmdlines(cmdlines) {
  const out = [];
  for (const args of cmdlines) {
    if (!looksLikeAgy(args)) continue;
    const i = args.indexOf("--gemini-dir");
    if (i >= 0 && args[i + 1]) out.push(args[i + 1]);
  }
  return out;
}

export function readProcCmdlines() {
  if (process.platform !== "linux") return [];
  let pids = [];
  try {
    pids = fs.readdirSync("/proc");
  } catch {
    return [];
  }
  const out = [];
  for (const pid of pids) {
    if (!/^\d+$/.test(pid)) continue;
    try {
      const raw = fs.readFileSync(`/proc/${pid}/cmdline`);
      const args = raw.toString("utf8").split("\0").filter(Boolean);
      if (args.length) out.push(args);
    } catch {
      // 进程退出或没有权限时跳过。
    }
  }
  return out;
}

function expandHome(p, home) {
  if (p === "~") return home;
  if (p.startsWith("~/")) return path.join(home, p.slice(2));
  return p;
}

// 新目录：<userData>/agy-sessions/<32hex>，以及 <geminiDir>/sessions/<32hex>。
export function discoverSlots(env = process.env, platform = process.platform, cmdlines = null) {
  const seen = new Set();
  const slots = [];
  const add = (dir) => {
    const key = real(dir);
    if (seen.has(key)) return;
    seen.add(key);
    slots.push({ dir, real: key });
  };
  for (const userData of orcaUserDataCandidates(env, platform)) {
    for (const slot of slotChildren(path.join(userData, "agy-sessions"))) add(slot);
  }
  const home = homeOf(env);
  const gemini = new Set([path.join(home, ".gemini")]);
  if (env.GEMINI_HOME) gemini.add(expandHome(env.GEMINI_HOME, home));
  const lines = cmdlines ?? readProcCmdlines();
  for (const dir of geminiDirsFromCmdlines(lines)) gemini.add(expandHome(dir, home));
  for (const g of gemini) {
    for (const slot of slotChildren(path.join(g, "sessions"))) add(slot);
  }
  return slots;
}

function safeId(name) {
  if (!name || name === "." || name === "..") return false;
  if (name.includes("/") || name.includes("\\") || name.includes("\0")) return false;
  return true;
}

// 一个 agy 数据目录里已经存在的 conversation id：brain 子目录，以及 conversations/*.db。
export function conversationIds(dataDir) {
  const ids = new Set();
  if (!existsDir(dataDir)) return ids;
  const brain = path.join(dataDir, "brain");
  if (existsDir(brain)) {
    for (const name of fs.readdirSync(brain)) {
      if (!safeId(name)) continue;
      if (existsDir(path.join(brain, name))) ids.add(name);
    }
  }
  const conv = path.join(dataDir, "conversations");
  if (existsDir(conv)) {
    for (const name of fs.readdirSync(conv)) {
      if (name.endsWith(".db")) {
        const id = name.slice(0, -3);
        if (safeId(id)) ids.add(id);
      } else if (name.endsWith(".db.migrating")) {
        const id = name.slice(0, -".db.migrating".length);
        if (safeId(id)) ids.add(id);
      }
    }
  }
  return ids;
}

function t3Base(env) {
  const home = homeOf(env);
  const raw = env.T3CODE_HOME;
  if (!raw) return path.join(home, ".t3");
  if (raw === "~") return home;
  if (raw.startsWith("~/")) return path.join(home, raw.slice(2));
  return raw;
}

// NovaDesk 已经会读的目录。这些 conversation id 不要再报。
export function oldDataDirs(env = process.env, platform = process.platform) {
  const home = homeOf(env);
  const dirs = [
    path.join(home, ".gemini", "antigravity-cli"),
    path.join(home, ".gemini", "antigravity-acp"),
  ];
  const cindyRoot = userConfigDir(env, platform);
  for (const app of ["Cindy", "CindyGlobal"]) {
    const owners = path.join(cindyRoot, app, "owners");
    if (!existsDir(owners)) continue;
    for (const owner of fs.readdirSync(owners)) {
      const accounts = path.join(owners, owner, "plugin-engine-accounts", "_root__cindy-antigravity-acp", "agy");
      if (!existsDir(accounts)) continue;
      for (const account of fs.readdirSync(accounts)) {
        dirs.push(path.join(accounts, account, ".gemini", "antigravity-cli"));
      }
    }
  }
  const t3 = t3Base(env);
  for (const state of ["userdata", "dev"]) {
    const root = path.join(t3, state, "providers", "antigravity");
    if (!existsDir(root)) continue;
    for (const inst of fs.readdirSync(root)) {
      dirs.push(path.join(root, inst, "antigravity-acp"));
    }
  }
  return dirs;
}

export function oldConversationIds(env = process.env, platform = process.platform) {
  const ids = new Set();
  for (const dir of oldDataDirs(env, platform)) {
    for (const id of conversationIds(dir)) ids.add(id);
  }
  return ids;
}

export function transcriptsIn(slotDir) {
  const brain = path.join(slotDir, "brain");
  if (!existsDir(brain)) return [];
  const out = [];
  for (const id of fs.readdirSync(brain)) {
    if (!safeId(id) || !existsDir(path.join(brain, id))) continue;
    const file = path.join(brain, id, ".system_generated", "logs", "transcript_full.jsonl");
    if (!existsFile(file)) continue;
    out.push({
      id,
      file,
      db: path.join(slotDir, "conversations", `${id}.db`),
      migrating: path.join(slotDir, "conversations", `${id}.db.migrating`),
    });
  }
  return out;
}
