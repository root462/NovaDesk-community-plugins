// Read-only detector for running Antigravity desktop & CLI agents
// via ~/.gemini/antigravity/conversation_summaries.db and ~/.gemini/antigravity-cli/conversation_summaries.db.
// Zero third-party dependencies: supports Bun (bun:sqlite), Node 22+ (node:sqlite), and sqlite3 CLI fallback.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const RUNNING_SQL = `
SELECT conversation_id, title, nesting_depth, parent_conversation_id, last_modified_time
FROM conversation_summaries
WHERE status = 'CASCADE_RUN_STATUS_RUNNING' AND killed = 0
ORDER BY last_modified_time DESC
`;

export function defaultAgentDbPaths(home = os.homedir()) {
  return {
    desktop: path.join(home, ".gemini", "antigravity", "conversation_summaries.db"),
    cli: path.join(home, ".gemini", "antigravity-cli", "conversation_summaries.db"),
  };
}

export function parseSQLiteTimestampMs(raw) {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return null;
  let normalized = trimmed;
  if (normalized.length > 10 && normalized[10] === " ") {
    normalized = `${normalized.slice(0, 10)}T${normalized.slice(11)}`;
  }
  normalized = normalized.replace(/\.\d+/, "");
  const ms = Date.parse(normalized);
  return Number.isFinite(ms) ? ms : null;
}

export function detectAntigravityProcesses() {
  try {
    const out = execFileSync("/bin/ps", ["-axo", "ucomm=,args="], {
      encoding: "utf8",
      timeout: 1500,
      stdio: ["ignore", "pipe", "ignore"],
    });
    let desktopAlive = false;
    let cliAlive = false;
    for (const line of out.split("\n")) {
      const lower = line.toLowerCase();
      if (!lower) continue;
      if (lower.includes("antigravity.app") || lower.includes("language_server_")) {
        desktopAlive = true;
      }
      if (
        /\bagy(?:-real)?\b/.test(lower) &&
        !lower.includes("novadesk-agy-usage-") &&
        !lower.includes("agy-silent-sync-")
      ) {
        cliAlive = true;
      }
    }
    return { desktopAlive, cliAlive };
  } catch {
    return { desktopAlive: true, cliAlive: true };
  }
}

let sqliteDriverPromise = null;

async function getSqliteDriver() {
  if (sqliteDriverPromise) return sqliteDriverPromise;
  sqliteDriverPromise = (async () => {
    if (typeof process.versions?.bun === "string") {
      try {
        const mod = await import("bun:sqlite");
        if (mod?.Database) return { kind: "bun", Database: mod.Database };
      } catch {}
    }
    try {
      const mod = await import("node:sqlite");
      if (mod?.DatabaseSync) return { kind: "node", DatabaseSync: mod.DatabaseSync };
    } catch {}
    return { kind: "cli" };
  })();
  return sqliteDriverPromise;
}

async function queryRows(dbPath) {
  try {
    const stat = fs.lstatSync(dbPath);
    if (!stat.isFile() || stat.isSymbolicLink()) return [];
  } catch {
    return [];
  }

  const driver = await getSqliteDriver();
  try {
    if (driver.kind === "bun") {
      const db = new driver.Database(dbPath, { readonly: true });
      try {
        return db.query(RUNNING_SQL).all();
      } finally {
        db.close();
      }
    }
    if (driver.kind === "node") {
      const db = new driver.DatabaseSync(dbPath, { readOnly: true });
      try {
        return db.prepare(RUNNING_SQL).all();
      } finally {
        db.close();
      }
    }
    // Fallback to macOS built-in /usr/bin/sqlite3 -readonly -json
    const out = execFileSync("/usr/bin/sqlite3", ["-readonly", "-json", dbPath, RUNNING_SQL], {
      encoding: "utf8",
      timeout: 2000,
      stdio: ["ignore", "pipe", "ignore"],
    });
    const trimmed = out.trim();
    return trimmed ? JSON.parse(trimmed) : [];
  } catch {
    return [];
  }
}

export function rollupRunningAgentRows(rawRows, source, nowMs = Date.now(), maxStaleSeconds = 6 * 3600) {
  const cutoffMs = nowMs - maxStaleSeconds * 1000;
  const rows = [];
  for (const r of rawRows) {
    const id = String(r.conversation_id || "").trim();
    if (!id) continue;
    const modifiedMs = parseSQLiteTimestampMs(r.last_modified_time);
    if (modifiedMs != null && modifiedMs < cutoffMs) continue;
    rows.push({
      id,
      title: String(r.title || "").trim(),
      nestingDepth: Number(r.nesting_depth) || 0,
      parentId: String(r.parent_conversation_id || "").trim(),
      lastModifiedMs: modifiedMs,
    });
  }

  const topLevel = rows.filter((r) => r.nestingDepth === 0);
  const topIds = new Set(topLevel.map((r) => r.id));
  const parentById = new Map();
  for (const r of rows) {
    if (r.parentId) parentById.set(r.id, r.parentId);
  }

  const subagentCounts = new Map();
  for (const r of rows) {
    if (r.nestingDepth <= 0) continue;
    let cursor = r.parentId;
    const visited = new Set([r.id]);
    while (cursor && !visited.has(cursor)) {
      visited.add(cursor);
      if (topIds.has(cursor)) {
        subagentCounts.set(cursor, (subagentCounts.get(cursor) || 0) + 1);
        break;
      }
      cursor = parentById.get(cursor) || "";
    }
  }

  return topLevel.map((r) => ({
    id: r.id,
    title: r.title || r.id.slice(0, 8),
    source,
    subagentCount: subagentCounts.get(r.id) || 0,
    lastModifiedAt: r.lastModifiedMs != null ? new Date(r.lastModifiedMs).toISOString() : null,
    lastModifiedMs: r.lastModifiedMs ?? 0,
  }));
}

export async function detectRunningAgents({
  dbPaths = defaultAgentDbPaths(),
  processCheck = detectAntigravityProcesses,
  nowMs = Date.now(),
  maxStaleSeconds = 6 * 3600,
} = {}) {
  const procs = processCheck();
  const [desktopRaw, cliRaw] = await Promise.all([
    procs.desktopAlive ? queryRows(dbPaths.desktop) : [],
    procs.cliAlive ? queryRows(dbPaths.cli) : [],
  ]);

  const desktopAgents = rollupRunningAgentRows(desktopRaw, "desktop", nowMs, maxStaleSeconds);
  const cliAgents = rollupRunningAgentRows(cliRaw, "cli", nowMs, maxStaleSeconds);
  const allAgents = [...desktopAgents, ...cliAgents].sort((a, b) => {
    if (b.lastModifiedMs !== a.lastModifiedMs) return b.lastModifiedMs - a.lastModifiedMs;
    return a.id.localeCompare(b.id);
  });

  return {
    desktopAlive: procs.desktopAlive,
    cliAlive: procs.cliAlive,
    desktopCount: desktopAgents.length,
    cliCount: cliAgents.length,
    totalCount: allAgents.length,
    desktopAgents,
    cliAgents,
    allAgents,
  };
}
