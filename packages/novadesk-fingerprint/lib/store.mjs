import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { stripSecrets } from "./secrets.mjs";

function resolveDefaultDataDir() {
  if (process.env.NOVADESK_FINGERPRINT_DATA_DIR) {
    return process.env.NOVADESK_FINGERPRINT_DATA_DIR;
  }
  if (process.env.NOVADESK_CONFIG_DIR) {
    return join(process.env.NOVADESK_CONFIG_DIR, "novadesk-fingerprint");
  }
  if (process.env.XDG_CONFIG_HOME) {
    return join(process.env.XDG_CONFIG_HOME, "novadesk", "novadesk-fingerprint");
  }
  if (process.platform === "win32" && process.env.LOCALAPPDATA) {
    return join(process.env.LOCALAPPDATA, "novadesk", "novadesk-fingerprint");
  }
  return join(homedir(), ".config", "novadesk", "novadesk-fingerprint");
}

export const DEFAULT_DATA_DIR = resolveDefaultDataDir();
export const DEFAULT_MAX_RESULTS_LINES = 1000;
export const DEFAULT_MAX_RESULTS_BYTES = 10 * 1024 * 1024;
export const DEFAULT_MAX_ARCHIVES = 3;

const DEFAULT_STATE = {
  schedulerEnabled: false,
  defaultIntervalHours: 12,
  minProbability: 0.5,
  toastEnabled: true,
  checkBankBeforeDetect: true,
  offlineBankDir: "",
  unreadAnomalies: 0,
  favorites: [],
  lastRuns: {},
};

function writeJsonAtomic(filePath, data) {
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmpPath, JSON.stringify(data, null, 2) + "\n", "utf8");
  renameSync(tmpPath, filePath);
}

function readJsonSafe(filePath, fallback) {
  if (!existsSync(filePath)) return structuredClone(fallback);
  try {
    const raw = readFileSync(filePath, "utf8");
    const parsed = JSON.parse(raw);
    return parsed ?? structuredClone(fallback);
  } catch {
    return structuredClone(fallback);
  }
}

export function createStore(options = {}) {
  const dataDir = options.dataDir || DEFAULT_DATA_DIR;
  const maxLines = options.maxLines ?? DEFAULT_MAX_RESULTS_LINES;
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_RESULTS_BYTES;
  const maxArchives = options.maxArchives ?? DEFAULT_MAX_ARCHIVES;

  const targetsPath = join(dataDir, "targets.json");
  const statePath = join(dataDir, "state.json");
  const resultsPath = join(dataDir, "results.jsonl");

  function ensureDir() {
    mkdirSync(dataDir, { recursive: true });
  }

  function listTargets() {
    ensureDir();
    const list = readJsonSafe(targetsPath, []);
    return Array.isArray(list) ? list : [];
  }

  function saveTargets(targets) {
    ensureDir();
    writeJsonAtomic(targetsPath, targets);
  }

  function getTarget(id) {
    return listTargets().find((t) => t.id === id) ?? null;
  }

  function upsertTarget(record) {
    const targets = listTargets();
    const now = new Date().toISOString();
    if (record.id) {
      const idx = targets.findIndex((t) => t.id === record.id);
      if (idx >= 0) {
        const updated = { ...targets[idx], ...record, updatedAt: now };
        targets[idx] = updated;
        saveTargets(targets);
        return updated;
      }
    }
    const created = {
      ...record,
      id: record.id || randomUUID(),
      createdAt: now,
      updatedAt: now,
    };
    targets.push(created);
    saveTargets(targets);
    return created;
  }

  function deleteTarget(id) {
    const targets = listTargets();
    const next = targets.filter((t) => t.id !== id);
    if (next.length === targets.length) return false;
    saveTargets(next);
    const state = getState();
    if (state.lastRuns && Object.hasOwn(state.lastRuns, id)) {
      delete state.lastRuns[id];
      saveState(state);
    }
    return true;
  }

  function getState() {
    ensureDir();
    const loaded = readJsonSafe(statePath, DEFAULT_STATE);
    return {
      ...DEFAULT_STATE,
      ...(loaded && typeof loaded === "object" ? loaded : {}),
      favorites: Array.isArray(loaded?.favorites) ? loaded.favorites : [],
      unreadAnomalies: Number.isInteger(loaded?.unreadAnomalies) ? Math.max(0, loaded.unreadAnomalies) : 0,
      lastRuns: loaded?.lastRuns && typeof loaded.lastRuns === "object" ? loaded.lastRuns : {},
    };
  }

  function saveState(patch) {
    ensureDir();
    const current = getState();
    const next = {
      ...current,
      ...patch,
      favorites: patch.favorites !== undefined ? patch.favorites : current.favorites,
      lastRuns: patch.lastRuns !== undefined ? patch.lastRuns : current.lastRuns,
    };
    writeJsonAtomic(statePath, next);
    return next;
  }

  function toggleFavorite(modelId) {
    const id = String(modelId || "").trim();
    if (!id) throw new Error("modelId is required");
    const state = getState();
    const set = new Set(state.favorites);
    let favorited;
    if (set.has(id)) {
      set.delete(id);
      favorited = false;
    } else {
      set.add(id);
      favorited = true;
    }
    const saved = saveState({ favorites: Array.from(set) });
    return { favorited, favorites: saved.favorites };
  }

  function incrementUnreadAnomalies() {
    const state = getState();
    const saved = saveState({ unreadAnomalies: (state.unreadAnomalies || 0) + 1 });
    return saved.unreadAnomalies;
  }

  function clearUnreadAnomalies() {
    const saved = saveState({ unreadAnomalies: 0 });
    return saved.unreadAnomalies;
  }

  function recordTargetRun(targetId, info) {
    const state = getState();
    state.lastRuns[targetId] = {
      ...(state.lastRuns[targetId] || {}),
      ...info,
    };
    saveState(state);
  }

  function pruneArchives() {
    if (!existsSync(dataDir)) return;
    const archives = readdirSync(dataDir)
      .filter((name) => /^results\..+\.bak\.jsonl$/.test(name))
      .sort();
    while (archives.length > maxArchives) {
      const oldest = archives.shift();
      try {
        unlinkSync(join(dataDir, oldest));
      } catch {
        // best effort
      }
    }
  }

  function rotateIfNeeded() {
    if (!existsSync(resultsPath)) return;
    let shouldRotate = false;
    try {
      const st = statSync(resultsPath);
      if (st.size >= maxBytes) {
        shouldRotate = true;
      } else {
        const lines = readFileSync(resultsPath, "utf8").split(/\r?\n/).filter(Boolean);
        if (lines.length >= maxLines) {
          shouldRotate = true;
        }
      }
    } catch {
      return;
    }
    if (!shouldRotate) return;
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const archivePath = join(dataDir, `results.${stamp}.bak.jsonl`);
    renameSync(resultsPath, archivePath);
    pruneArchives();
  }

  function appendResult(record) {
    ensureDir();
    rotateIfNeeded();
    const clean = stripSecrets({
      id: record.id || randomUUID(),
      timestamp: record.timestamp || new Date().toISOString(),
      ...record,
    });
    appendFileSync(resultsPath, JSON.stringify(clean) + "\n", "utf8");
    return clean;
  }

  function readAllResults() {
    ensureDir();
    if (!existsSync(resultsPath)) return [];
    const lines = readFileSync(resultsPath, "utf8").split(/\r?\n/).filter(Boolean);
    const parsed = [];
    for (const line of lines) {
      try {
        parsed.push(JSON.parse(line));
      } catch {
        // skip corrupted line
      }
    }
    return parsed;
  }

  function listHistory({ limit = 100, source = "all", targetId = "" } = {}) {
    const all = readAllResults();
    const desc = all.slice().reverse();
    const filtered = desc.filter((item) => {
      if (source && source !== "all" && item.source !== source) return false;
      if (targetId && item.targetId !== targetId) return false;
      return true;
    });

    const keyOf = (r) => r.targetId || r.novadeskModelId || `${r.baseUrl || ""}::${(r.claimedModel || "").toLowerCase()}`;
    const byKey = new Map();
    for (const r of all) {
      const k = keyOf(r);
      if (!byKey.has(k)) byKey.set(k, []);
      byKey.get(k).push(r);
    }

    const enriched = filtered.slice(0, Math.max(1, Math.min(limit, 500))).map((item) => {
      const series = byKey.get(keyOf(item)) || [];
      const idx = series.findIndex((x) => x.id === item.id);
      const prev = idx > 0 ? series[idx - 1] : null;
      return {
        ...item,
        previous: prev
          ? {
              id: prev.id,
              timestamp: prev.timestamp,
              verdictCode: prev.verdict?.code ?? null,
              prediction: prev.analysis?.prediction ?? null,
              predictionName: prev.analysis?.prediction_name ?? null,
              probability: prev.analysis?.probability ?? null,
            }
          : null,
      };
    });
    return {
      total: filtered.length,
      items: enriched,
    };
  }

  function exportHistory() {
    return stripSecrets({
      exportedAt: new Date().toISOString(),
      disclaimer:
        "Results are closed-set rankings within the Dubias reference bank and are not cryptographic proof of model identity.",
      records: readAllResults().reverse(),
    });
  }

  function clearHistory() {
    ensureDir();
    if (existsSync(resultsPath)) {
      writeFileSync(resultsPath, "", "utf8");
    }
  }

  return {
    dataDir,
    targetsPath,
    statePath,
    resultsPath,
    listTargets,
    getTarget,
    upsertTarget,
    deleteTarget,
    getState,
    saveState,
    toggleFavorite,
    incrementUnreadAnomalies,
    clearUnreadAnomalies,
    recordTargetRun,
    appendResult,
    listHistory,
    exportHistory,
    clearHistory,
  };
}
