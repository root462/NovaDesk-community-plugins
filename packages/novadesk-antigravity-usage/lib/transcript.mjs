// Incremental multi-directory transcript.jsonl scanner with deduplication and local ledger persistence.
// Scans both ~/.gemini/antigravity/brain (Desktop) and ~/.gemini/antigravity-cli/brain (CLI).

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { defaultDataDir } from "./quota.mjs";

export function defaultBrainDirs(home = os.homedir()) {
  return [
    { source: "desktop", dir: path.join(home, ".gemini", "antigravity", "brain") },
    { source: "cli", dir: path.join(home, ".gemini", "antigravity-cli", "brain") },
  ];
}

export function parseTranscriptLine(line, conversationId, fallbackModel = null) {
  const trimmed = line.trim();
  if (!trimmed || !trimmed.includes("tokens")) return null;

  let raw;
  try {
    raw = JSON.parse(trimmed);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== "object") return null;

  const hasMetrics =
    raw.input_tokens != null || raw.output_tokens != null || raw.cache_read_tokens != null;
  if (!hasMetrics) return null;

  const createdAt = typeof raw.created_at === "string" ? raw.created_at.trim() : "";
  const tsMs = createdAt ? Date.parse(createdAt) : Number.NaN;
  if (!Number.isFinite(tsMs)) return null;

  const explicitModel = typeof raw.model === "string" ? raw.model.trim() : "";
  let model = "unknown";
  if (explicitModel && explicitModel.toLowerCase() !== "unknown") {
    model = explicitModel;
  } else if (fallbackModel && fallbackModel.toLowerCase() !== "unknown") {
    model = fallbackModel;
  }

  return {
    timestampMs: tsMs,
    model,
    inputTokens: Math.max(0, Number(raw.input_tokens) || 0),
    cacheReadTokens: Math.max(0, Number(raw.cache_read_tokens) || 0),
    outputTokens: Math.max(0, Number(raw.output_tokens) || 0),
    conversationId,
    stepIndex: typeof raw.step_index === "number" ? raw.step_index : null,
  };
}

export function parseTranscriptBuffer(buf, conversationId, state = { lastKnownModel: null }) {
  const text = buf.toString("utf8");
  const lines = text.split("\n");
  const records = [];
  let hasLeadingUnknown = false;

  for (const line of lines) {
    if (!line.trim()) continue;
    const rec = parseTranscriptLine(line, conversationId, state.lastKnownModel);
    if (!rec) continue;
    if (rec.model.toLowerCase() !== "unknown") {
      state.lastKnownModel = rec.model;
    } else {
      hasLeadingUnknown = true;
    }
    records.push(rec);
  }

  if (hasLeadingUnknown && state.lastKnownModel) {
    for (const rec of records) {
      if (rec.model.toLowerCase() === "unknown") {
        rec.model = state.lastKnownModel;
      }
    }
  }
  return records;
}

function readIncrementalSlice(filePath, offset, conversationId, modelState) {
  let fd;
  try {
    fd = fs.openSync(filePath, "r");
    const stat = fs.fstatSync(fd);
    if (stat.size <= offset) {
      return { records: [], newOffset: offset };
    }
    const len = stat.size - offset;
    const buf = Buffer.allocUnsafe(len);
    const bytesRead = fs.readSync(fd, buf, 0, len, offset);
    if (bytesRead <= 0) {
      return { records: [], newOffset: offset };
    }
    const slice = buf.subarray(0, bytesRead);
    const lastNewline = slice.lastIndexOf(0x0a);
    if (lastNewline >= 0) {
      const completeLen = lastNewline + 1;
      const records = parseTranscriptBuffer(slice.subarray(0, completeLen), conversationId, modelState);
      return { records, newOffset: offset + completeLen };
    }
    // Single incomplete trailing line without newline: only consume if valid JSON record
    const rec = parseTranscriptLine(slice.toString("utf8"), conversationId, modelState.lastKnownModel);
    if (rec) {
      if (rec.model.toLowerCase() !== "unknown") modelState.lastKnownModel = rec.model;
      return { records: [rec], newOffset: offset + bytesRead };
    }
    return { records: [], newOffset: offset };
  } catch {
    return { records: [], newOffset: offset };
  } finally {
    if (fd !== undefined) {
      try { fs.closeSync(fd); } catch {}
    }
  }
}

function recordSignature(rec) {
  return `${rec.conversationId}|${rec.stepIndex ?? ""}|${rec.timestampMs}|${rec.inputTokens}|${rec.cacheReadTokens}|${rec.outputTokens}`;
}

export function createTranscriptIndex({
  brainDirs = defaultBrainDirs(),
  ledgerPath = path.join(defaultDataDir(), "usage-ledger-v1.json"),
} = {}) {
  const cursors = new Map(); // filePath -> { byteOffset, mtimeMs, records, lastKnownModel, conversationId, source }
  let ledgerByConversation = new Map(); // conversationId -> records[]
  let ledgerLoaded = false;
  let lastLedgerSaveMs = 0;

  function loadLedger() {
    if (ledgerLoaded) return;
    ledgerLoaded = true;
    if (!ledgerPath) return;
    try {
      const stat = fs.lstatSync(ledgerPath);
      if (!stat.isFile() || stat.isSymbolicLink()) return;
      const parsed = JSON.parse(fs.readFileSync(ledgerPath, "utf8"));
      if (parsed?.version === 1 && parsed.conversations && typeof parsed.conversations === "object") {
        for (const [convId, recs] of Object.entries(parsed.conversations)) {
          if (Array.isArray(recs)) {
            ledgerByConversation.set(convId, recs);
          }
        }
      }
    } catch {
      // Ignore missing/corrupt ledger and rebuild from live transcripts
    }
  }

  function saveLedger(force = false) {
    if (!ledgerPath) return;
    const now = Date.now();
    if (!force && now - lastLedgerSaveMs < 15_000) return;
    lastLedgerSaveMs = now;
    try {
      fs.mkdirSync(path.dirname(ledgerPath), { recursive: true, mode: 0o700 });
      const conversations = Object.fromEntries(ledgerByConversation.entries());
      const tmp = `${ledgerPath}.tmp.${process.pid}.${now}`;
      fs.writeFileSync(
        tmp,
        JSON.stringify({ version: 1, updatedAt: new Date(now).toISOString(), conversations }),
        { mode: 0o600 },
      );
      fs.renameSync(tmp, ledgerPath);
    } catch {
      // Non-fatal
    }
  }

  function refresh() {
    loadLedger();
    const activePaths = new Set();
    const liveByConversation = new Map(); // convId -> Map<sig, rec>
    const sourceCounts = { desktop: 0, cli: 0 };
    let ledgerDirty = false;

    for (const entry of brainDirs) {
      const dir = typeof entry === "string" ? entry : entry.dir;
      const source = typeof entry === "string" ? "desktop" : entry.source;
      let subdirs;
      try {
        subdirs = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        continue;
      }

      for (const dirent of subdirs) {
        if (!dirent.isDirectory() || dirent.name.startsWith(".")) continue;
        const convId = dirent.name;
        const transcriptPath = path.join(dir, convId, ".system_generated", "logs", "transcript.jsonl");

        let stat;
        try {
          stat = fs.lstatSync(transcriptPath);
        } catch {
          continue;
        }
        if (!stat.isFile() || stat.isSymbolicLink()) continue;

        activePaths.add(transcriptPath);
        const fileSize = stat.size;
        const mtimeMs = stat.mtimeMs;
        let cursor = cursors.get(transcriptPath);

        if (cursor) {
          if (fileSize < cursor.byteOffset) {
            const modelState = { lastKnownModel: null };
            const fresh = readIncrementalSlice(transcriptPath, 0, convId, modelState);
            cursor = {
              byteOffset: fresh.newOffset,
              mtimeMs,
              records: fresh.records,
              lastKnownModel: modelState.lastKnownModel,
              conversationId: convId,
              source,
            };
            cursors.set(transcriptPath, cursor);
            ledgerDirty = true;
          } else if (fileSize > cursor.byteOffset || mtimeMs > cursor.mtimeMs) {
            const hadNoModel = !cursor.lastKnownModel;
            const modelState = { lastKnownModel: cursor.lastKnownModel };
            const delta = readIncrementalSlice(transcriptPath, cursor.byteOffset, convId, modelState);
            cursor.byteOffset = delta.newOffset;
            cursor.mtimeMs = mtimeMs;
            cursor.lastKnownModel = modelState.lastKnownModel;
            if (hadNoModel && modelState.lastKnownModel) {
              for (const rec of cursor.records) {
                if (rec.model.toLowerCase() === "unknown") rec.model = modelState.lastKnownModel;
              }
              ledgerDirty = true;
            }
            if (delta.records.length > 0) {
              cursor.records.push(...delta.records);
              ledgerDirty = true;
            }
          }
        } else {
          const modelState = { lastKnownModel: null };
          const fresh = readIncrementalSlice(transcriptPath, 0, convId, modelState);
          cursor = {
            byteOffset: fresh.newOffset,
            mtimeMs,
            records: fresh.records,
            lastKnownModel: modelState.lastKnownModel,
            conversationId: convId,
            source,
          };
          cursors.set(transcriptPath, cursor);
          if (fresh.records.length > 0) ledgerDirty = true;
        }

        if (cursor.records.length > 0) {
          sourceCounts[source] = (sourceCounts[source] || 0) + 1;
          let map = liveByConversation.get(convId);
          if (!map) {
            map = new Map();
            liveByConversation.set(convId, map);
          }
          for (const rec of cursor.records) {
            map.set(recordSignature(rec), rec);
          }
        }
      }
    }

    for (const key of cursors.keys()) {
      if (!activePaths.has(key)) cursors.delete(key);
    }

    // Merge live conversations into persistent ledger (retaining pruned historical conversations)
    for (const [convId, recMap] of liveByConversation.entries()) {
      const merged = Array.from(recMap.values());
      const prev = ledgerByConversation.get(convId);
      if (!prev || prev.length !== merged.length) {
        ledgerByConversation.set(convId, merged);
        ledgerDirty = true;
      }
    }

    if (ledgerDirty) {
      saveLedger(lastLedgerSaveMs === 0);
    }

    const allRecords = [];
    for (const recs of ledgerByConversation.values()) {
      for (const r of recs) allRecords.push(r);
    }

    return {
      records: allRecords,
      conversationCount: ledgerByConversation.size,
      sourceCounts,
    };
  }

  return { refresh, flushLedger: () => saveLedger(true) };
}
