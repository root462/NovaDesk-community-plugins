// Where the calls come from. First choice is NovaDesk's own export,
// `novadesk usage --csv --days N`: the CLI reads the ledger with NovaDesk's
// accounting and prices (cost_usd), and names the gateway key of every call
// (caller_key_id, caller_key_name). When no novadesk executable can be run,
// the ledger file itself (usage.jsonl) is read; its gateway calls then carry
// no price, so their cost is counted as unpriced rather than as zero.

import { execFile } from "node:child_process";
import { createReadStream, existsSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import { createInterface } from "node:readline";
import { parseCSVObjects } from "./csv";

export interface Call {
  t: Date;
  agent: string;
  provider: string;
  model: string;
  callerKeyId: string;
  callerKeyName: string;
  providerKeyId: string;
  providerKeyName: string;
  account: string;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  reasoning: number;
  cost: number | null; // USD, or null when no price was known
  failed: boolean;
  handedOn: boolean; // a try handed on: tokens count, the call does not
}

export interface SourceInfo {
  kind: "cli" | "ledger";
  detail: string;
  fallback?: string[];
}

export interface SourceOptions {
  novadesk?: string;
  dir?: string;
  source?: "" | "cli" | "ledger";
  timeout?: number;
}

const text = (v: unknown) => (v == null ? "" : String(v).trim());
const int = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n) : 0;
};
const num = (v: unknown) => {
  if (v === "" || v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const bool = (v: unknown) => v === true || v === "true" || v === "1";

export function call(f: Partial<Call> & { t: Date }): Call {
  return {
    t: f.t,
    agent: text(f.agent),
    provider: text(f.provider),
    model: text(f.model),
    callerKeyId: text(f.callerKeyId),
    callerKeyName: text(f.callerKeyName),
    providerKeyId: text(f.providerKeyId),
    providerKeyName: text(f.providerKeyName),
    account: text(f.account),
    input: int(f.input),
    output: int(f.output),
    cacheRead: int(f.cacheRead),
    cacheWrite: int(f.cacheWrite),
    reasoning: int(f.reasoning),
    cost: f.cost == null ? null : Number(f.cost),
    failed: Boolean(f.failed),
    handedOn: Boolean(f.handedOn),
  };
}

// A row of `novadesk usage --csv`.
export function callFromCSV(row: Record<string, string>): Call | null {
  if (bool(row.rejected)) return null; // turned away by the gateway itself
  const t = new Date(row.time);
  if (Number.isNaN(t.getTime())) return null;
  const status = int(row.status);
  return call({
    t,
    agent: row.agent,
    provider: row.provider,
    model: row.model || row.served_model || row.requested_model,
    callerKeyId: row.caller_key_id,
    callerKeyName: row.caller_key_name,
    providerKeyId: row.provider_key_id,
    providerKeyName: row.provider_key_name,
    account: row.provider_account,
    input: int(row.input_tokens),
    output: int(row.output_tokens),
    cacheRead: int(row.cache_read_tokens),
    cacheWrite: int(row.cache_write_tokens),
    reasoning: int(row.reasoning_tokens),
    cost: num(row.cost_usd),
    failed: bool(row.error) || (status >= 400 && status !== 499),
    handedOn: bool(row.handed_on),
  });
}

// A line of usage.jsonl.
export function callFromRecord(rec: Record<string, unknown> | null): Call | null {
  if (!rec || typeof rec !== "object" || rec.rejected) return null;
  const t = new Date(String(rec.t));
  if (Number.isNaN(t.getTime())) return null;
  const status = int(rec.status);
  let account = text(rec.providerAccount);
  if (!account) {
    const host = text(rec.host);
    const at = host.lastIndexOf(" as ");
    if (at >= 0) account = host.slice(at + 4);
  }
  return call({
    t,
    agent: text(rec.agent),
    provider: text(rec.provider),
    model: text(rec.model),
    callerKeyId: text(rec.callerKeyId),
    callerKeyName: text(rec.callerKeyName),
    providerKeyId: text(rec.providerKeyId),
    providerKeyName: text(rec.providerKeyName),
    account,
    input: int(rec.in),
    output: int(rec.out),
    cacheRead: int(rec.cache_read),
    cacheWrite: int(rec.cache_write),
    reasoning: int(rec.reasoning),
    cost: typeof rec.cost === "number" ? rec.cost : null,
    failed: Boolean(rec.err) || (status >= 400 && status !== 499),
    handedOn: Boolean(rec.handed_on),
  });
}

// ---- finding novadesk ---------------------------------------------------------

export function novadeskCandidates(options: SourceOptions = {}): string[] {
  const out: string[] = [];
  const push = (v: unknown) => {
    const p = text(v);
    if (p && !out.includes(p)) out.push(p);
  };
  push(options.novadesk);
  push(process.env.NOVADESK_KEY_USAGE_BIN);
  push(process.env.NOVADESK_BIN);
  if (process.platform === "darwin") {
    push("/Applications/novadesk.app/Contents/MacOS/novadesk");
    push(join(homedir(), "Applications/novadesk.app/Contents/MacOS/novadesk"));
  }
  if (process.platform === "win32" && process.env.LOCALAPPDATA) {
    push(join(process.env.LOCALAPPDATA, "Programs", "novadesk", "novadesk.exe"));
    push(join(process.env.LOCALAPPDATA, "novadesk", "novadesk.exe"));
  }
  for (const dir of String(process.env.PATH || "").split(delimiter)) {
    if (dir) push(join(dir, process.platform === "win32" ? "novadesk.exe" : "novadesk"));
  }
  push(join(homedir(), ".local", "bin", "novadesk"));
  push("/usr/local/bin/novadesk");
  push("/usr/bin/novadesk");
  push("/opt/homebrew/bin/novadesk");
  return out.filter((p) => existsSync(p));
}

export function run(bin: string, args: string[], timeout = 60_000): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      bin,
      args,
      { timeout, maxBuffer: 512 * 1024 * 1024, windowsHide: true, env: { ...process.env, NO_COLOR: "1" } },
      (error, stdout, stderr) => {
        if (error) {
          reject(new Error(text(stderr).split("\n").slice(-2).join(" ") || error.message));
          return;
        }
        resolve(String(stdout));
      },
    );
  });
}

// The first novadesk that answers, remembered for the next read.
let working = "";
export async function withNovaDesk<T>(options: SourceOptions, fn: (bin: string) => Promise<T>): Promise<T> {
  const bins = novadeskCandidates(options);
  if (working && bins.includes(working)) bins.unshift(working);
  if (!bins.length) throw new Error("no novadesk executable found");
  let last: unknown = null;
  for (const bin of [...new Set(bins)]) {
    try {
      const out = await fn(bin);
      working = bin;
      return out;
    } catch (e) {
      last = e;
    }
  }
  throw last instanceof Error ? last : new Error(String(last));
}

export async function readFromCLI(days: number | "all", options: SourceOptions = {}): Promise<{ calls: Call[]; source: SourceInfo }> {
  return withNovaDesk(options, async (bin) => {
    const csv = await run(bin, days === "all" ? ["usage", "--csv", "all"] : ["usage", "--csv", "--days", String(days)], options.timeout);
    if (csv.trim() !== "" && !/^\uFEFF?time,/.test(csv)) throw new Error(`${bin} did not answer CSV`);
    const calls: Call[] = [];
    for (const row of parseCSVObjects(csv)) {
      const c = callFromCSV(row);
      if (c) calls.push(c);
    }
    return { calls, source: { kind: "cli" as const, detail: bin } };
  });
}

// ---- reading the ledger directly ------------------------------------------

export function configDirCandidates(options: SourceOptions = {}): string[] {
  const out: string[] = [];
  const push = (v: unknown) => {
    const p = text(v);
    if (p && !out.includes(p)) out.push(p);
  };
  push(options.dir);
  push(process.env.NOVADESK_KEY_USAGE_DIR);
  if (process.env.XDG_CONFIG_HOME) push(join(process.env.XDG_CONFIG_HOME, "novadesk"));
  push(join(homedir(), ".config", "novadesk"));
  if (process.platform === "win32" && process.env.APPDATA) push(join(process.env.APPDATA, "novadesk"));
  return out;
}

export function findLedger(options: SourceOptions = {}): string {
  for (const dir of configDirCandidates(options)) {
    const file = join(dir, "usage.jsonl");
    if (existsSync(file)) return file;
  }
  return "";
}

export async function readFromLedger(since: number, options: SourceOptions & { file?: string } = {}) {
  const file = options.file || findLedger(options);
  if (!file) throw new Error("usage.jsonl not found");
  const calls: Call[] = [];
  const lines = createInterface({ input: createReadStream(file, "utf8"), crlfDelay: Infinity });
  for await (const line of lines) {
    if (!line || line.length < 10) continue;
    let rec: Record<string, unknown>;
    try {
      rec = JSON.parse(line);
    } catch {
      continue;
    }
    const c = callFromRecord(rec);
    if (c && c.t.getTime() >= since) calls.push(c);
  }
  return { calls, source: { kind: "ledger" as const, detail: file } as SourceInfo };
}

// The calls since `since` ("all": every one), from the CLI when it can be
// run, else the ledger.
export async function loadCalls(since: number | "all", options: SourceOptions = {}): Promise<{ calls: Call[]; source: SourceInfo }> {
  // one day more than the span: --days counts back from now, and a day of
  // the span may start before that in another time zone
  const days = since === "all" ? ("all" as const) : Math.max(1, Math.ceil((Date.now() - since) / 86_400_000) + 1);
  const from = since === "all" ? -Infinity : since;
  const errors: string[] = [];
  if (options.source !== "ledger") {
    try {
      const got = await readFromCLI(days, options);
      got.calls = got.calls.filter((c) => c.t.getTime() >= from);
      return got;
    } catch (e) {
      errors.push(`novadesk CLI: ${(e as Error).message}`);
      if (options.source === "cli") throw e;
    }
  }
  try {
    const got = await readFromLedger(from, options);
    got.source.fallback = errors;
    return got;
  } catch (e) {
    errors.push(`ledger: ${(e as Error).message}`);
    throw new Error(errors.join("; "));
  }
}
