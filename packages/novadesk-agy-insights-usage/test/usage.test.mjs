import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { COMPLIANCE, TERMS_REFERENCES } from "../compliance.mjs";
import * as pluginModule from "../index.mjs";
import {
  AgyNotFoundError,
  createUsageFetcher,
  execOfficialAgyUsage,
  parseAgyUsage,
  resolveBinaryCandidates,
  toNovaDeskUsage,
} from "../usage.mjs";

const SAMPLE_STDOUT = JSON.stringify({
  status: "SUCCESS",
  command: {
    name: "usage",
    data: {
      groups: [
        {
          name: "Gemini Models",
          buckets: [
            {
              id: "gemini-weekly",
              name: "Weekly Limit Remaining",
              window: "weekly",
              remaining_fraction: 0.6,
              reset_time: "2026-12-13T03:26:46Z",
            },
            {
              id: "gemini-5h",
              name: "Five Hour Limit Remaining",
              window: "5h",
              remaining_fraction: 0.9793,
              reset_time: "2026-12-09T11:53:55Z",
            },
          ],
        },
        {
          name: "Claude and GPT models",
          buckets: [
            {
              id: "3p-weekly",
              name: "Weekly Limit Remaining",
              window: "weekly",
              remaining_fraction: 0.5,
              reset_time: "2026-12-11T18:51:47Z",
            },
            {
              id: "3p-5h",
              name: "Five Hour Limit Remaining",
              window: "5h",
              remaining_fraction: 1,
            },
          ],
        },
      ],
    },
  },
});

describe("hardcoded compliance policy", () => {
  it("freezes all policy constants and official ToS links", () => {
    assert.equal(Object.isFrozen(COMPLIANCE), true);
    assert.equal(Object.isFrozen(COMPLIANCE.allowedArgs), true);
    assert.equal(Object.isFrozen(COMPLIANCE.emptyModels), true);
    assert.equal(Object.isFrozen(TERMS_REFERENCES), true);

    assert.deepEqual([...COMPLIANCE.allowedArgs], ["usage", "--json"]);
    assert.ok(COMPLIANCE.minRefreshIntervalMs >= 120_000);
    assert.equal(TERMS_REFERENCES.antigravityAdditionalTerms, "https://antigravity.google/terms");
    assert.deepEqual(COMPLIANCE.emptyModels, {});
  });

  it("exports exactly one plugin function and zero proxy/model capabilities", async () => {
    const exportedFunctions = Object.entries(pluginModule).filter(([, v]) => typeof v === "function");
    assert.deepEqual(
      exportedFunctions.map(([k]) => k),
      ["AgyUsagePlugin"],
    );

    const hooks = await pluginModule.AgyUsagePlugin();
    const cfg = {};
    await hooks.config(cfg);

    assert.deepEqual(cfg.provider[COMPLIANCE.providerId].models, {});
    assert.deepEqual(await hooks.provider.models(), {});
    assert.deepEqual(await hooks.auth.loader(async () => ({ key: COMPLIANCE.localSentinelKey })), {});
  });
});

describe("agy usage parsing and mapping", () => {
  it("maps official agy usage --json groups into NovaDesk overview windows", () => {
    const parsed = parseAgyUsage(SAMPLE_STDOUT);
    const usage = toNovaDeskUsage(parsed);

    assert.equal(usage.plan, "CLI");
    assert.equal(usage.user, "本机 agy CLI");
    assert.deepEqual(usage.windows, [
      {
        name: "Gemini 7天",
        used: 40,
        resetsAt: "2026-12-13T03:26:46Z",
        span: 7 * 86400,
      },
      {
        name: "Gemini 5小时",
        used: 2.1,
        resetsAt: "2026-12-09T11:53:55Z",
        span: 5 * 3600,
      },
      {
        name: "Claude & GPT 7天",
        used: 50,
        resetsAt: "2026-12-11T18:51:47Z",
        span: 7 * 86400,
      },
      {
        name: "Claude & GPT 5小时",
        used: 0,
        span: 5 * 3600,
      },
    ]);
  });
});

describe("rate-limit floor, deduplication, and failure backoff", () => {
  it("enforces minRefreshIntervalMs even under rapid 5s overview polling", async () => {
    const dir = mkdtempSync(join(tmpdir(), "novadesk-agy-insights-usage-test-"));
    try {
      let clock = 1_000_000;
      let calls = 0;
      const fetcher = createUsageFetcher({
        cachePath: join(dir, "cache.json"),
        now: () => clock,
        execUsage: async () => {
          calls += 1;
          return SAMPLE_STDOUT;
        },
      });

      const first = await fetcher.getUsage();
      assert.equal(calls, 1);
      assert.equal(first.windows.length, 4);

      clock += 5_000;
      await fetcher.getUsage();
      clock += 60_000;
      await fetcher.getUsage();
      assert.equal(calls, 1);

      clock += 60_000;
      await fetcher.getUsage();
      assert.equal(calls, 2);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("deduplicates concurrent calls into a single CLI execution", async () => {
    const dir = mkdtempSync(join(tmpdir(), "novadesk-agy-insights-usage-test-"));
    try {
      let calls = 0;
      let release;
      const gate = new Promise((resolve) => {
        release = resolve;
      });
      const fetcher = createUsageFetcher({
        cachePath: join(dir, "cache.json"),
        now: () => 2_000_000,
        execUsage: async () => {
          calls += 1;
          await gate;
          return SAMPLE_STDOUT;
        },
      });

      const p1 = fetcher.getUsage();
      const p2 = fetcher.getUsage();
      const p3 = fetcher.getUsage();
      release();

      const results = await Promise.all([p1, p2, p3]);
      assert.equal(calls, 1);
      assert.equal(results[0].windows.length, 4);
      assert.deepEqual(results[1], results[0]);
      assert.deepEqual(results[2], results[0]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("backs off on failure and falls back to stale cache without re-running CLI", async () => {
    const dir = mkdtempSync(join(tmpdir(), "novadesk-agy-insights-usage-test-"));
    try {
      let clock = 3_000_000;
      let calls = 0;
      let shouldFail = false;
      const fetcher = createUsageFetcher({
        cachePath: join(dir, "cache.json"),
        now: () => clock,
        execUsage: async () => {
          calls += 1;
          if (shouldFail) throw new Error("network down");
          return SAMPLE_STDOUT;
        },
      });

      await fetcher.getUsage();
      assert.equal(calls, 1);

      shouldFail = true;
      clock += COMPLIANCE.minRefreshIntervalMs + 1;
      const failed = await fetcher.getUsage();
      assert.equal(calls, 2);
      assert.equal(failed.windows.length, 4);
      assert.match(failed.error, /network down/);

      clock += 30_000;
      const duringBackoff = await fetcher.getUsage();
      assert.equal(calls, 2);
      assert.equal(duringBackoff.windows.length, 4);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("does not apply backoff on AGY_NOT_FOUND so immediate retry works after install", async () => {
    const dir = mkdtempSync(join(tmpdir(), "novadesk-agy-insights-usage-test-"));
    try {
      let clock = 4_000_000;
      let calls = 0;
      let installed = false;
      const fetcher = createUsageFetcher({
        cachePath: join(dir, "cache.json"),
        now: () => clock,
        execUsage: async () => {
          calls += 1;
          if (!installed) {
            throw new AgyNotFoundError("未找到 agy CLI");
          }
          return SAMPLE_STDOUT;
        },
      });

      const missing = await fetcher.getUsage();
      assert.equal(calls, 1);
      assert.deepEqual(missing.windows, []);
      assert.match(missing.error, /未找到 agy CLI/);

      installed = true;
      clock += 1_000;
      const retried = await fetcher.getUsage();
      assert.equal(calls, 2);
      assert.equal(retried.windows.length, 4);
      assert.equal(retried.error, undefined);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("agy binary resolution and missing-CLI guidance", () => {
  it("includes official Windows %LOCALAPPDATA%\\agy\\bin\\agy.exe fallback when present", () => {
    const officialWin = "C:\\Users\\demo\\AppData\\Local\\agy\\bin\\agy.exe";
    const candidates = resolveBinaryCandidates({
      platform: "win32",
      env: { LOCALAPPDATA: "C:\\Users\\demo\\AppData\\Local" },
      home: "C:\\Users\\demo",
      fileExists: (p) => p === officialWin,
    });
    assert.deepEqual(candidates, ["agy.exe", "agy", officialWin]);
  });

  it("falls back to <home>\\AppData\\Local\\agy\\bin\\agy.exe when LOCALAPPDATA is unset on Windows", () => {
    const officialWin = "C:\\Users\\demo\\AppData\\Local\\agy\\bin\\agy.exe";
    const candidates = resolveBinaryCandidates({
      platform: "win32",
      env: {},
      home: "C:\\Users\\demo",
      fileExists: (p) => p === officialWin,
    });
    assert.deepEqual(candidates, ["agy.exe", "agy", officialWin]);
  });

  it("includes ~/.local/bin/agy on POSIX platforms when present", () => {
    const posixBin = "/Users/demo/.local/bin/agy";
    const candidates = resolveBinaryCandidates({
      platform: "darwin",
      env: {},
      home: "/Users/demo",
      fileExists: (p) => p === posixBin,
    });
    assert.deepEqual(candidates, ["agy", posixBin]);
  });

  it("falls through PATH ENOENT to official Windows install path with fixed read-only flags", async () => {
    const officialWin = "C:\\Users\\demo\\AppData\\Local\\agy\\bin\\agy.exe";
    const attempted = [];
    const stdout = await execOfficialAgyUsage({
      platform: "win32",
      env: { LOCALAPPDATA: "C:\\Users\\demo\\AppData\\Local" },
      home: "C:\\Users\\demo",
      fileExists: (p) => p === officialWin,
      runExecFile: (bin, args, opts, cb) => {
        attempted.push({ bin, args, shell: opts.shell });
        if (bin !== officialWin) {
          const err = new Error(`spawn ${bin} ENOENT`);
          err.code = "ENOENT";
          cb(err, "", "");
          return;
        }
        cb(null, SAMPLE_STDOUT, "");
      },
    });

    assert.equal(stdout, SAMPLE_STDOUT);
    assert.deepEqual(attempted, [
      { bin: "agy.exe", args: ["usage", "--json"], shell: false },
      { bin: "agy", args: ["usage", "--json"], shell: false },
      { bin: officialWin, args: ["usage", "--json"], shell: false },
    ]);
  });

  it("rejects with AgyNotFoundError and platform-specific install command when all candidates are ENOENT", async () => {
    const enoentExec = (_bin, _args, _opts, cb) => {
      const err = new Error("spawn agy ENOENT");
      err.code = "ENOENT";
      cb(err, "", "");
    };

    await assert.rejects(
      () =>
        execOfficialAgyUsage({
          platform: "win32",
          env: {},
          home: "C:\\Users\\demo",
          fileExists: () => false,
          runExecFile: enoentExec,
        }),
      (err) => {
        assert.equal(err instanceof AgyNotFoundError, true);
        assert.equal(err.code, "AGY_NOT_FOUND");
        assert.match(err.message, /irm https:\/\/antigravity\.google\/cli\/install\.ps1 \| iex/);
        return true;
      },
    );

    await assert.rejects(
      () =>
        execOfficialAgyUsage({
          platform: "darwin",
          env: {},
          home: "/Users/demo",
          fileExists: () => false,
          runExecFile: enoentExec,
        }),
      (err) => {
        assert.equal(err instanceof AgyNotFoundError, true);
        assert.equal(err.code, "AGY_NOT_FOUND");
        assert.match(err.message, /curl -fsSL https:\/\/antigravity\.google\/cli\/install\.sh \| bash/);
        return true;
      },
    );
  });
});
