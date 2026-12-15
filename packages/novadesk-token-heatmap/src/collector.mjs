import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { normalizeModelName } from "./aggregator.mjs";

const DEFAULT_TIMEOUT_MS = 60_000;

function isExecutableCandidate(p) {
  if (!p) return false;
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

/**
 * Locate the `novadesk` CLI executable across Windows, macOS, and Linux.
 */
export function findNovaDeskBinary(explicitBin = "", env = process.env) {
  if (explicitBin && explicitBin.trim()) {
    const candidate = explicitBin.trim();
    if (isExecutableCandidate(candidate)) return candidate;
    return candidate; // let spawn report error if not found
  }

  const isWin = process.platform === "win32";
  const pathEnv = env.PATH || env.Path || "";
  const names = isWin ? ["novadesk.com", "novadesk.exe", "novadesk.cmd", "novadesk"] : ["novadesk"];

  for (const dir of pathEnv.split(path.delimiter)) {
    if (!dir) continue;
    for (const name of names) {
      const full = path.join(dir, name);
      if (isExecutableCandidate(full)) return full;
    }
  }

  const home = os.homedir();
  const common = isWin
    ? [
        path.join(env.LOCALAPPDATA || "", "novadesk", "novadesk.com"),
        path.join(env.LOCALAPPDATA || "", "novadesk", "novadesk.exe"),
        path.join(env.LOCALAPPDATA || "", "Programs", "novadesk", "novadesk.com"),
        path.join(env.LOCALAPPDATA || "", "Programs", "novadesk", "novadesk.exe"),
        "C:\\Program Files\\novadesk\\novadesk.com",
        "C:\\Program Files\\novadesk\\novadesk.exe",
        "D:\\novadesk\\novadesk.com",
        "D:\\novadesk\\novadesk.exe",
      ]
    : process.platform === "darwin"
      ? [
          "/Applications/NovaDesk.app/Contents/MacOS/novadesk",
          path.join(home, "Applications/NovaDesk.app/Contents/MacOS/novadesk"),
          "/opt/homebrew/bin/novadesk",
          "/usr/local/bin/novadesk",
          path.join(home, ".local/bin/novadesk"),
        ]
      : [
          "/usr/local/bin/novadesk",
          "/usr/bin/novadesk",
          path.join(home, ".local/bin/novadesk"),
        ];

  for (const full of common) {
    if (isExecutableCandidate(full)) return full;
  }
  return null;
}

/**
 * Streaming RFC-4180 CSV parser that calls `onRow(fields)` for each complete row,
 * supporting quoted values containing commas, doubled quotes (`""`), and embedded newlines.
 */
export function createCsvParser(onRow) {
  let row = [];
  let field = "";
  let inQuotes = false;
  let justClosedQuote = false;
  let pendingCR = false;

  const pushChunk = (chunk) => {
    const s = typeof chunk === "string" ? chunk : chunk.toString("utf8");
    const len = s.length;
    for (let i = 0; i < len; i++) {
      const ch = s[i];
      if (pendingCR) {
        pendingCR = false;
        if (ch === "\n") continue;
      }
      if (inQuotes) {
        if (ch === '"') {
          if (i + 1 < len && s[i + 1] === '"') {
            field += '"';
            i++;
          } else {
            inQuotes = false;
            justClosedQuote = true;
          }
        } else {
          field += ch;
        }
        continue;
      }
      if (justClosedQuote) {
        justClosedQuote = false;
        if (ch === '"') {
          // Escaped quote split across chunk boundary
          field += '"';
          inQuotes = true;
          continue;
        }
      }
      if (ch === '"' && field.length === 0) {
        inQuotes = true;
      } else if (ch === ",") {
        row.push(field);
        field = "";
      } else if (ch === "\r" || ch === "\n") {
        if (ch === "\r") {
          if (i + 1 < len && s[i + 1] === "\n") {
            i++;
          } else {
            pendingCR = true;
          }
        }
        row.push(field);
        field = "";
        if (row.length > 1 || row[0] !== "") {
          onRow(row);
        }
        row = [];
      } else {
        field += ch;
      }
    }
  };

  const end = () => {
    if (inQuotes || field.length > 0 || row.length > 0) {
      row.push(field);
      field = "";
      inQuotes = false;
      if (row.length > 1 || row[0] !== "") {
        onRow(row);
      }
      row = [];
    }
  };

  return { pushChunk, end };
}

function parseIntSafe(v) {
  if (!v) return 0;
  const n = Number.parseInt(v, 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function parseCostSafe(v) {
  if (!v) return 0;
  const cleaned = String(v).trim().replace(/^[$¥€£]+/, "");
  if (!cleaned) return 0;
  const n = Number.parseFloat(cleaned);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function isTruthyFlag(v) {
  if (v === true || v === 1) return true;
  if (typeof v !== "string") return false;
  const s = v.trim().toLowerCase();
  return s === "true" || s === "1" || s === "yes";
}

/**
 * Matches yetone/novadesk internal/usage/usage.go:416:
 *   func (r Record) IsRejected() bool { return r.Rejected || r.Provider == "" && r.Status >= 400 }
 * and IsProbe(): source === "probe".
 */
export function shouldSkipRecord({ rejected, provider, status, source }) {
  if (source === "probe") return true;
  if (isTruthyFlag(rejected)) return true;
  const st = typeof status === "number" ? status : Number.parseInt(String(status || "0"), 10) || 0;
  if ((!provider || provider === "") && st >= 400) return true;
  return false;
}

/**
 * Parse a Readable stream of `novadesk usage --csv all` output, calling `onRecord(rec)`
 * for every accepted record.
 */
export async function parseCsvStream(readable, onRecord) {
  let idx = null;
  let totalRows = 0;
  let skippedRows = 0;

  const parser = createCsvParser((fields) => {
    if (!idx) {
      // Strip UTF-8 BOM if present on the first header field
      const first = (fields[0] || "").replace(/^\uFEFF/, "").trim();
      if (first !== "time") {
        // Ignore unexpected leading status/blank lines before the CSV header
        return;
      }
      const map = new Map();
      fields.forEach((name, i) => {
        const key = (i === 0 ? first : name).trim();
        map.set(key, i);
      });
      idx = {
        time: map.get("time") ?? -1,
        provider: map.get("provider") ?? -1,
        model: map.get("model") ?? -1,
        servedModel: map.get("served_model") ?? -1,
        input: map.get("input_tokens") ?? -1,
        output: map.get("output_tokens") ?? -1,
        cacheWrite: map.get("cache_write_tokens") ?? -1,
        cacheRead: map.get("cache_read_tokens") ?? -1,
        cost: map.get("cost_usd") ?? -1,
        status: map.get("status") ?? -1,
        source: map.get("source") ?? -1,
        rejected: map.get("rejected") ?? -1,
      };
      return;
    }

    totalRows++;
    const time = idx.time >= 0 ? (fields[idx.time] || "").trim() : "";
    if (!time) {
      skippedRows++;
      return;
    }
    const provider = idx.provider >= 0 ? (fields[idx.provider] || "").trim() : "";
    const status = idx.status >= 0 ? (fields[idx.status] || "").trim() : "0";
    const source = idx.source >= 0 ? (fields[idx.source] || "").trim() : "";
    const rejected = idx.rejected >= 0 ? (fields[idx.rejected] || "").trim() : "";

    if (shouldSkipRecord({ rejected, provider, status, source })) {
      skippedRows++;
      return;
    }

    // Intentionally never read requested_model so user routing/group names never leak
    const rawModel =
      (idx.model >= 0 ? (fields[idx.model] || "").trim() : "") ||
      (idx.servedModel >= 0 ? (fields[idx.servedModel] || "").trim() : "");

    onRecord({
      time,
      model: normalizeModelName(rawModel),
      input: idx.input >= 0 ? parseIntSafe(fields[idx.input]) : 0,
      output: idx.output >= 0 ? parseIntSafe(fields[idx.output]) : 0,
      cacheRead: idx.cacheRead >= 0 ? parseIntSafe(fields[idx.cacheRead]) : 0,
      cacheWrite: idx.cacheWrite >= 0 ? parseIntSafe(fields[idx.cacheWrite]) : 0,
      cost: idx.cost >= 0 ? parseCostSafe(fields[idx.cost]) : 0,
    });
  });

  for await (const chunk of readable) {
    parser.pushChunk(chunk);
  }
  parser.end();

  if (!idx) {
    throw new Error("novadesk usage --csv all returned no CSV header row starting with 'time'.");
  }
  return { totalRows, skippedRows, acceptedRows: totalRows - skippedRows };
}

export async function collectFromNovaDeskCli(onRecord, opts = {}) {
  const bin = findNovaDeskBinary(opts.novadeskBin || "");
  if (!bin) {
    throw new Error("Could not locate the `novadesk` CLI executable in PATH or standard folders.");
  }
  const timeoutMs = opts.timeoutMs || DEFAULT_TIMEOUT_MS;
  const env = {
    ...process.env,
    NOVADESK_TOKEN_HEATMAP_CHILD: "1",
  };
  if (opts.novadeskConfigDir) {
    env.NOVADESK_CONFIG_DIR = opts.novadeskConfigDir;
  }

  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (err, val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err) reject(err);
      else resolve(val);
    };

    let child;
    try {
      child = spawn(bin, ["usage", "--csv", "all"], {
        env,
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
      });
    } catch (err) {
      finish(err);
      return;
    }

    let stderr = "";
    child.stderr.on("data", (d) => {
      if (stderr.length < 2048) stderr += d.toString("utf8");
    });

    const timer = setTimeout(() => {
      try {
        child.kill("SIGKILL");
      } catch {
        // ignore
      }
      finish(new Error(`Timed out waiting for \`${bin} usage --csv all\` after ${timeoutMs}ms.`));
    }, timeoutMs);
    timer.unref?.();

    let parseError = null;
    const parsePromise = parseCsvStream(child.stdout, onRecord).catch((err) => {
      parseError = err;
      return null;
    });

    child.on("error", (err) => {
      finish(new Error(`Failed to run \`${bin}\`: ${err.message}`));
    });

    child.on("close", async (code, signal) => {
      const stats = await parsePromise;
      if (code !== 0) {
        const detail = stderr.trim() || (signal ? `signal ${signal}` : `exit code ${code}`);
        finish(new Error(`\`${bin} usage --csv all\` failed: ${detail}`));
        return;
      }
      if (parseError) {
        finish(parseError);
        return;
      }
      finish(null, { sourceMode: "novadesk-cli", binary: bin, ...stats });
    });
  });
}

export async function collectFromJsonl(filePath, onRecord) {
  if (!fs.existsSync(filePath)) {
    throw new Error(`Fallback usage.jsonl not found at ${filePath}`);
  }
  let totalRows = 0;
  let skippedRows = 0;

  const stream = fs.createReadStream(filePath, { encoding: "utf8" });
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });

  try {
    for await (const line of rl) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      totalRows++;
      let obj;
      try {
        obj = JSON.parse(trimmed);
      } catch {
        skippedRows++;
        continue;
      }
      if (!obj || typeof obj !== "object" || typeof obj.t !== "string" || !obj.t) {
        skippedRows++;
        continue;
      }
      if (
        shouldSkipRecord({
          rejected: obj.rejected,
          provider: obj.provider || "",
          status: obj.status ?? 0,
          source: obj.source || "",
        })
      ) {
        skippedRows++;
        continue;
      }
      onRecord({
        time: obj.t,
        model: normalizeModelName(typeof obj.model === "string" ? obj.model : ""),
        input: parseIntSafe(obj.in),
        output: parseIntSafe(obj.out),
        cacheRead: parseIntSafe(obj.cache_read),
        cacheWrite: parseIntSafe(obj.cache_write),
        cost: 0, // usage.jsonl does not store pre-computed USD cost
      });
    }
  } finally {
    rl.close();
    stream.destroy();
  }

  return {
    sourceMode: "jsonl-fallback",
    filePath,
    totalRows,
    skippedRows,
    acceptedRows: totalRows - skippedRows,
  };
}

/**
 * Collect usage records from NovaDesk CLI first; if unavailable or failing,
 * fall back to reading usage.jsonl directly (marked with `sourceMode: "jsonl-fallback"`).
 */
export async function collectUsage(onRecord, opts = {}) {
  const cliRecords = [];
  let cliError = null;
  try {
    const meta = await collectFromNovaDeskCli(
      (rec) => {
        onRecord(rec);
      },
      opts
    );
    return { ...meta, cliError: null };
  } catch (err) {
    cliError = err instanceof Error ? err.message : String(err);
  }

  // Only reached if CLI failed; caller should reset accumulator via opts.onReset
  if (typeof opts.onReset === "function") {
    opts.onReset();
  }
  void cliRecords;

  if (!opts.usageJsonlPath) {
    throw new Error(`NovaDesk CLI failed (${cliError}) and no usage.jsonl path was provided.`);
  }
  try {
    const fb = await collectFromJsonl(opts.usageJsonlPath, onRecord);
    return { ...fb, cliError };
  } catch (fbErr) {
    const fbMsg = fbErr instanceof Error ? fbErr.message : String(fbErr);
    throw new Error(`NovaDesk CLI failed (${cliError}); fallback also failed (${fbMsg}).`);
  }
}
