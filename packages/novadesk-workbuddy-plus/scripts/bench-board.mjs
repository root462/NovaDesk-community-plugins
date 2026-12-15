// Usage: node scripts/bench-board.mjs [/absolute/path/to/source]
// Offline: same 31 virtual minutes and read-only WorkBuddy responses for either source tree.
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";

const source = process.argv[2] ? pathToFileURL(resolve(process.argv[2], "runner.mjs")) : new URL("../runner.mjs", import.meta.url);
const { Runner } = await import(source.href);
const { defaults } = await import(new URL("./storage.mjs", source).href);
const DateOriginal = Date, start = DateOriginal.parse("2026-10-29T04:00:00Z");
let now = start;
globalThis.Date = class extends DateOriginal {
  constructor(...args) { super(...(args.length ? args : [now])); }
  static now() { return now; }
};

const dir = mkdtempSync(join(tmpdir(), "wb-plus-board-bench-"));
try {
  const novadeskDir = join(dir, "novadesk");
  mkdirSync(novadeskDir);
  const account = (i, extra = {}) => ({ type: "oauth", uid: `bench-${i}`, access: "mock-only", ...extra });
  const logins = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`workbuddy#${i}`, account(i)]));
  logins["workbuddy-ai"] = account(8);
  logins["workbuddy#enterprise"] = account(9, { enterpriseId: "mock-team" });
  writeFileSync(join(novadeskDir, "plugin-auth.json"), JSON.stringify(logins));
  writeFileSync(join(dir, "config.json"), JSON.stringify({ ...defaults, novadeskDir, timezone: "Asia/Shanghai" }));
  const counts = { balance: 0, deductions: 0, historyPages: 0, teamHistory: 0, catalog: 0, other: 0 };
  const rows = Array.from({ length: 6100 }, (_, i) => ({
    requestId: `r-${i}`, model: "mock-model", credit: i % 5 ? 1 : 0,
    requestTime: new Date(start - 86400_000 + i * 1000 + 8 * 3600_000).toISOString().slice(0, 19).replace("T", " ")
  }));
  const ok = data => Response.json({ code: 0, data });
  const runner = new Runner(dir, { gap: 0, fetcher: async (url, init) => {
    const { pathname } = new URL(url);
    if (pathname.endsWith("/get-user-resource")) { counts.balance++; return ok({ Accounts: [] }); }
    if (pathname.endsWith("/get-enterprise-user-usage")) { counts.balance++; return ok({ credit: 10, limitNum: 100 }); }
    if (pathname.endsWith("/get-user-daily-usage")) { counts.teamHistory++; return ok({ data: [] }); }
    if (pathname.endsWith("/get-user-request-usage")) {
      const { startTime, endTime, pageSize } = JSON.parse(init.body);
      counts[pageSize === 200 ? "deductions" : "historyPages"]++;
      return ok({ data: rows.filter(r => r.requestTime >= startTime && r.requestTime <= endTime).slice(0, pageSize) });
    }
    if (pathname === "/v3/config" || pathname.endsWith("/get-user-resource-summary")) counts.catalog++;
    else counts.other++;
    return ok({});
  } });
  for (let minute = 0; minute <= 30; minute++) {
    now = start + minute * 60_000;
    // Keep the same overlap rule as the service: the heartbeat skips when a board refresh is in flight.
    if (minute % 3 === 0) await Promise.all([runner.refreshBoard(3 * 60_000), runner.heartbeat()]);
    else await runner.heartbeat();
  }
  console.log(JSON.stringify({ source: fileURLToPath(source), accounts: 10, requestsInHistoryPerAccount: rows.length, ...counts, total: Object.values(counts).reduce((a, b) => a + b, 0) }, null, 2));
} finally {
  globalThis.Date = DateOriginal;
  rmSync(dir, { recursive: true, force: true });
}
