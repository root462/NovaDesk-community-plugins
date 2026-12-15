// The merge-point script drives pushes and tags, so its guards are tested with
// injected git/gh/bun instead of a live repository. Each guard has a test that
// breaks the condition and asserts the run stops before the destructive step.
import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  Stopped,
  checkVersionOnlyChange,
  isTransientNetworkError,
  needsRelease,
  nextPatch,
  parseArgs,
  planText,
  runMergeRelease,
  summarizeChecks,
  versionOf,
} from "../scripts/merge-release.mjs";

const MAIN = "dbdb7caafedcba00112233445566778899aabbcc";
const BUMP = "0f69cdb4e47434725fbfdf6972cd54a1f140b011";
const MERGED = "6accca8f32d595effed2ec455538f055275bbc5a";
const dirs = [];

function fixture(overrides = {}) {
  const worktreePath = mkdtempSync(join(tmpdir(), "cl-merge-release-test-"));
  dirs.push(worktreePath);
  writeFileSync(join(worktreePath, "package.json"), `{\n  "name": "fixture",\n  "version": "${overrides.manifestVersion ?? "0.1.91"}"\n}\n`);
  const calls = { gh: [], git: [], run: [], tags: [], merges: [] };
  let merged = false;
  let headPolls = 0;
  const checks = overrides.checks ?? [
    { name: "test", status: "completed", conclusion: "success" },
    { name: "version-bump", status: "completed", conclusion: "success" },
  ];
  const info = {
    state: "OPEN",
    headRefName: "cindy-xh2xyp/fixture",
    headRefOid: BUMP,
    mergeable: "MERGEABLE",
    mergeStateStatus: "CLEAN",
    baseRefOid: overrides.baseRefOid ?? MAIN,
    title: "fixture PR",
  };
  const deps = {
    log: () => {},
    sleep: async () => {},
    now: typeof overrides.now === "function" ? overrides.now : () => overrides.now ?? 1_000,
    pollMs: 1,
    timeoutMs: overrides.timeoutMs ?? 1_000,
    worktreePath,
    gitText: (args) => {
      const key = args.join(" ");
      if (key.startsWith("rev-parse origin/main")) return merged ? MERGED : MAIN;
      if (key.startsWith("show origin/main:package.json")) return '{"version":"0.1.91"}';
      if (key.startsWith("rev-parse HEAD")) return BUMP;
      if (key.startsWith("show --numstat")) return overrides.numstat ?? "1\t1\tpackage.json";
      if (key.startsWith("log --oneline")) return "51bcac6 author's CI fix";
      if (key.startsWith("status --porcelain")) return "";
      // The branch ref is what `git push` updates synchronously; the PR head
      // ref below can lag behind it.
      if (key.startsWith("ls-remote origin refs/heads/")) {
        return `${overrides.branchAfterBump ?? BUMP}\trefs/heads/${info.headRefName}`;
      }
      return "";
    },
    gitRun: (args) => {
      calls.git.push(args);
      if (args[0] === "push" && overrides.pushFails) return { code: 1, stdout: "", stderr: "rejected: non-fast-forward" };
      if (args[0] === "tag") calls.tags.push(args);
      return { code: 0, stdout: "", stderr: "" };
    },
    ghJson: (args) => {
      calls.gh.push(args);
      if (args[0] === "pr" && args[1] === "view" && args.at(-1).includes("headRefOid") && !args.at(-1).includes("state")) {
        headPolls += 1;
        const lagging = overrides.headLagPolls != null && headPolls <= overrides.headLagPolls;
        return { headRefOid: lagging ? (overrides.headAfterBump ?? MAIN) : BUMP };
      }
      if (args[0] === "pr" && args[1] === "merge") {
        calls.merges.push(args);
        merged = true;
        return null;
      }
      if (args[0] === "api") return overrides.checksPayload ?? { check_runs: checks };
      return info;
    },
    run: (kind) => {
      calls.run.push(kind);
      return { code: kind === "test" && overrides.testFails ? 1 : 0, summary: "996 pass / 0 fail" };
    },
  };
  return { deps, calls, worktreePath, info };
}

afterEach(() => {
  while (dirs.length) rmSync(dirs.pop(), { recursive: true, force: true });
});

test("nextPatch and versionOf handle the versions this repo uses", () => {
  expect(nextPatch("0.1.91")).toBe("0.1.92");
  expect(nextPatch("0.1.9")).toBe("0.1.10");
  expect(nextPatch("0.2.99")).toBe("0.2.100");
  expect(nextPatch("not-semver")).toBeNull();
  expect(nextPatch(null)).toBeNull();
  expect(versionOf('{"version":"0.1.91"}')).toBe("0.1.91");
  expect(versionOf("not json")).toBeNull();
});

test("summarizeChecks accepts both gh payload shapes and refuses red or pending sets", () => {
  const green = [
    { name: "test", status: "completed", conclusion: "success" },
    { name: "version-bump", status: "completed", conclusion: "success" },
  ];
  expect(summarizeChecks({ check_runs: green })).toEqual({ total: 2, failed: [], pending: [], green: true });
  expect(summarizeChecks(green)).toEqual({ total: 2, failed: [], pending: [], green: true });
  expect(summarizeChecks([]).green).toBe(false);
  expect(summarizeChecks([{ name: "test", status: "in_progress", conclusion: null }]).pending).toEqual(["test"]);
  expect(summarizeChecks([{ name: "test", status: "completed", conclusion: "failure" }]).failed).toEqual(["test"]);
  expect(summarizeChecks([{ name: "test", status: "completed", conclusion: "cancelled" }]).failed).toEqual(["test"]);
});

test("checkVersionOnlyChange accepts one line changed in package.json and nothing else", () => {
  expect(checkVersionOnlyChange("1\t1\tpackage.json\n")).toEqual({ ok: true });
  expect(checkVersionOnlyChange("1\t1\tpackage.json\n3\t0\tlib/server.mjs\n").ok).toBe(false);
  expect(checkVersionOnlyChange("2\t2\tpackage.json\n").ok).toBe(false);
  expect(checkVersionOnlyChange("1\t1\tREADME.md\n").ok).toBe(false);
  expect(checkVersionOnlyChange("").ok).toBe(false);
});

test("the release patterns stay in sync with check-version-bump.mjs", () => {
  const repoRoot = join(import.meta.dir, "..");
  const gate = readFileSync(join(repoRoot, "scripts", "check-version-bump.mjs"), "utf8");
  const runner = readFileSync(join(repoRoot, "scripts", "merge-release.mjs"), "utf8");
  const patternLine = /const RELEASE_PATTERNS = (\[[^\n]+\]);/.exec(gate)?.[1];
  expect(patternLine).toBeTruthy();
  expect(runner).toContain(`const RELEASE_PATTERNS = ${patternLine};`);
});

test("planText states that a rejected push stops instead of forcing", () => {
  const plan = planText({ pr: 64, version: "0.1.92", tag: true, worktreePath: "/tmp/wt", timeoutMs: 900_000 });
  expect(plan).toContain("PR #64");
  expect(plan).toContain("never forces");
  expect(plan).toContain("bun install");
  expect(plan).toContain("tag v0.1.92 on the new main tip");
});

test("needsRelease matches the version gate's release patterns", () => {
  expect(needsRelease([])).toBe(false);
  expect(needsRelease([{ path: "docs/releasing.md" }, { path: "test/a.test.mjs" }])).toBe(false);
  expect(needsRelease([{ path: "scripts/merge-release.mjs" }])).toBe(false);
  expect(needsRelease([{ path: "lib/server.mjs" }])).toBe(true);
  expect(needsRelease([{ path: "ui/app.js" }])).toBe(true);
  expect(needsRelease([{ path: "page/boot.js" }])).toBe(true);
  expect(needsRelease([{ path: "index.mjs" }])).toBe(true);
  expect(needsRelease(["lib/a.mjs"])).toBe(true);
  // An unreadable list must not silently skip a release.
  expect(needsRelease(undefined)).toBe(true);
  expect(needsRelease(null)).toBe(true);
});

test("planText for a no-release PR has no version, no push and no tag", () => {
  const plan = planText({ pr: 65, version: null, tag: true, release: false, worktreePath: "/tmp/wt", timeoutMs: 900_000 });
  expect(plan).toContain("no release");
  expect(plan).toContain("leave the version alone");
  expect(plan).toContain("no branch push");
  expect(plan).toContain("no tag");
  expect(plan).not.toContain("tag v");
});

test("a docs-only PR merges without a version commit, push or tag", async () => {
  const { deps, calls, worktreePath } = fixture();
  deps.ghJson = ((original) => (args) => {
    if (args[0] === "pr" && args[1] === "view" && args.at(-1).includes("state")) {
      return {
        state: "OPEN", headRefName: "cindy-default/tooling", headRefOid: BUMP, mergeable: "MERGEABLE",
        mergeStateStatus: "CLEAN", baseRefOid: MAIN, title: "tooling PR",
        files: [{ path: "docs/releasing.md" }, { path: "scripts/tooling.mjs" }, { path: "test/tooling.test.mjs" }],
      };
    }
    return original(args);
  })(deps.ghJson);
  const result = await runMergeRelease({ pr: 65 }, deps);
  expect(result.release).toBe(false);
  expect(result.version).toBeNull();
  expect(result.tag).toBeNull();
  expect(result.mergeCommit).toBe(MERGED);
  expect(JSON.parse(readFileSync(join(worktreePath, "package.json"), "utf8")).version).toBe("0.1.91");
  expect(calls.run).toEqual(["install", "test"]);
  expect(calls.git.filter((a) => a[0] === "commit").length).toBe(0);
  expect(calls.git.filter((a) => a[0] === "push").length).toBe(0);
  expect(calls.tags.length).toBe(0);
  expect(calls.merges.length).toBe(1);
  expect(result.stages).toContain("version-skipped");
  expect(result.stages).toContain("push-skipped");
  expect(result.stages).toContain("tag-skipped");
});

test("--release forces a bump even when the PR ships no code", async () => {
  const { deps, calls } = fixture();
  deps.ghJson = ((original) => (args) => {
    if (args[0] === "pr" && args[1] === "view" && args.at(-1).includes("state")) {
      return {
        state: "OPEN", headRefName: "cindy-default/tooling", headRefOid: BUMP, mergeable: "MERGEABLE",
        mergeStateStatus: "CLEAN", baseRefOid: MAIN, title: "tooling PR", files: [{ path: "docs/releasing.md" }],
      };
    }
    return original(args);
  })(deps.ghJson);
  const result = await runMergeRelease({ pr: 65, release: true }, deps);
  expect(result.release).toBe(true);
  expect(result.version).toBe("0.1.92");
  expect(calls.tags.length).toBe(1);
});

test("an unreadable PR file list fails closed and still releases", async () => {
  const { deps, calls } = fixture();
  deps.ghJson = ((original) => (args) => {
    if (args[0] === "pr" && args[1] === "view" && args.at(-1).includes("state")) {
      return {
        state: "OPEN", headRefName: "cindy-default/tooling", headRefOid: BUMP, mergeable: "MERGEABLE",
        mergeStateStatus: "CLEAN", baseRefOid: MAIN, title: "tooling PR",
      };
    }
    return original(args);
  })(deps.ghJson);
  const result = await runMergeRelease({ pr: 65 }, deps);
  expect(result.release).toBe(true);
  expect(result.version).toBe("0.1.92");
  expect(calls.tags.length).toBe(1);
});

test("the happy path bumps one line, tests the final head, merges, then tags", async () => {
  const { deps, calls, worktreePath } = fixture();
  const result = await runMergeRelease({ pr: 64, tag: true }, deps);
  expect(result.version).toBe("0.1.92");
  expect(result.mergeCommit).toBe(MERGED);
  expect(result.tag).toBe("v0.1.92");
  expect(JSON.parse(readFileSync(join(worktreePath, "package.json"), "utf8")).version).toBe("0.1.92");
  expect(calls.run).toEqual(["install", "test"]);
  expect(calls.merges).toEqual([["pr", "merge", "64", "--rebase", "--delete-branch"]]);
  expect(calls.tags).toEqual([["tag", "-a", "v0.1.92", "-m", "v0.1.92", MERGED]]);
  expect(result.stages.indexOf("merge")).toBeLessThan(result.stages.indexOf("tag"));
  expect(result.stages.indexOf("tests")).toBeLessThan(result.stages.indexOf("push"));
  // No force push, ever.
  expect(calls.git.filter((a) => a[0] === "push" && a.includes("--force")).length).toBe(0);
  expect(calls.git.filter((a) => a[0] === "push" && a.includes("-f")).length).toBe(0);
});

test("a PR based on an older main stops before anything is pushed", async () => {
  const { deps, calls } = fixture({ baseRefOid: "0000000000000000000000000000000000000000" });
  await expect(runMergeRelease({ pr: 64 }, deps)).rejects.toBeInstanceOf(Stopped);
  expect(calls.merges.length).toBe(0);
  expect(calls.tags.length).toBe(0);
  expect(calls.git.filter((a) => a[0] === "push").length).toBe(0);
});

test("a red check stops the merge", async () => {
  const { deps, calls } = fixture({ checks: [{ name: "test", status: "completed", conclusion: "failure" }] });
  const error = await runMergeRelease({ pr: 64 }, deps).catch((e) => e);
  expect(error).toBeInstanceOf(Stopped);
  expect(error.stage).toBe("wait-for-ci");
  expect(calls.merges.length).toBe(0);
  expect(calls.tags.length).toBe(0);
});

test("a pending check that never turns green times out instead of merging", async () => {
  let clock = 0;
  const { deps, calls } = fixture({
    checks: [{ name: "test", status: "in_progress", conclusion: null }],
    now: () => (clock += 2_000),
  });
  const error = await runMergeRelease({ pr: 64 }, deps).catch((e) => e);
  expect(error).toBeInstanceOf(Stopped);
  expect(error.stage).toBe("wait-for-ci");
  expect(calls.merges.length).toBe(0);
});

test("a rejected push stops and reports the author's new commits; it never forces", async () => {
  const { deps, calls } = fixture({ pushFails: true });
  const error = await runMergeRelease({ pr: 64 }, deps).catch((e) => e);
  expect(error).toBeInstanceOf(Stopped);
  expect(error.stage).toBe("push");
  expect(error.message).toContain("Never forced");
  expect(error.message).toContain("51bcac6 author's CI fix");
  expect(calls.merges.length).toBe(0);
  expect(calls.git.filter((a) => a[0] === "push" && (a.includes("--force") || a.includes("-f"))).length).toBe(0);
});

test("someone pushing after the bump is detected before the merge", async () => {
  const { deps, calls } = fixture({ branchAfterBump: "1111111111111111111111111111111111111111" });
  const error = await runMergeRelease({ pr: 64 }, deps).catch((e) => e);
  expect(error).toBeInstanceOf(Stopped);
  expect(error.stage).toBe("wait-for-ci");
  expect(error.message).toContain("someone pushed while this ran");
  expect(calls.merges.length).toBe(0);
});

test("a lagging PR head is waited out, not mistaken for someone pushing", async () => {
  // This is the real failure this guard was written for: the push succeeded,
  // the branch ref already carried the bump, but `gh pr view` still answered
  // with the pre-bump head. The old code stopped and called it a foreign push.
  const { deps, calls } = fixture({ headLagPolls: 2, headAfterBump: MAIN });
  const result = await runMergeRelease({ pr: 64 }, deps);
  expect(result.mergeCommit).toBe(MERGED);
  expect(result.tag).toBe("v0.1.92");
  expect(calls.merges.length).toBe(1);
});

test("a PR head that never catches up stops before merging a head without the version", async () => {
  let clock = 0;
  const { deps, calls } = fixture({ headLagPolls: Number.MAX_SAFE_INTEGER, headAfterBump: MAIN, now: () => (clock += 2_000) });
  const error = await runMergeRelease({ pr: 64 }, deps).catch((e) => e);
  expect(error).toBeInstanceOf(Stopped);
  expect(error.stage).toBe("wait-for-ci");
  expect(error.message).toContain("refusing to merge a head without the version");
  expect(calls.merges.length).toBe(0);
  expect(calls.tags.length).toBe(0);
});

test("a rerun reuses a head that already carries the assigned version", async () => {
  // The previous run pushed 0.1.92 and then stopped while waiting for CI.
  // Replacing the version line with itself would leave nothing to commit.
  const { deps, calls, worktreePath } = fixture({ manifestVersion: "0.1.92" });
  const result = await runMergeRelease({ pr: 64 }, deps);
  expect(result.version).toBe("0.1.92");
  expect(result.mergeCommit).toBe(MERGED);
  expect(calls.git.filter((a) => a[0] === "commit").length).toBe(0);
  expect(JSON.parse(readFileSync(join(worktreePath, "package.json"), "utf8")).version).toBe("0.1.92");
  expect(calls.run).toEqual(["install", "test"]);
  expect(calls.merges.length).toBe(1);
});

test("the foreign-push decision reads the branch ref, not the lagging PR head", () => {
  const runner = readFileSync(join(import.meta.dir, "..", "scripts", "merge-release.mjs"), "utf8");
  expect(runner).toContain('gitText(["ls-remote", "origin", `refs/heads/${info.headRefName}`])');
  expect(runner).toContain("refusing to merge a head without the version");
});

test("a failed gh call names the real repository, not the __REPO__ placeholder", () => {
  const runner = readFileSync(join(import.meta.dir, "..", "scripts", "merge-release.mjs"), "utf8");
  // ghJson expands the placeholder into `expanded`; the error message has to
  // describe that command, or a stalled wait-for-ci reports repos/__REPO__/...
  // and sends the reader to a path that does not exist.
  expect(runner).toContain('gh ${expanded.join(" ")} failed:');
  expect(runner).not.toContain('gh ${args.join(" ")} failed:');
});

test("a merge-point commit that touches more than package.json is refused", async () => {
  const { deps, calls } = fixture({ numstat: "1\t1\tpackage.json\n2\t0\tlib/server.mjs\n" });
  const error = await runMergeRelease({ pr: 64 }, deps).catch((e) => e);
  expect(error).toBeInstanceOf(Stopped);
  expect(error.stage).toBe("version");
  expect(calls.git.filter((a) => a[0] === "push").length).toBe(0);
  expect(calls.merges.length).toBe(0);
});

test("a failing test suite stops the push", async () => {
  const { deps, calls } = fixture({ testFails: true });
  const error = await runMergeRelease({ pr: 64 }, deps).catch((e) => e);
  expect(error).toBeInstanceOf(Stopped);
  expect(error.stage).toBe("tests");
  expect(calls.git.filter((a) => a[0] === "push").length).toBe(0);
});

test("--no-tag merges but creates no tag and does not wait on main CI", async () => {
  const { deps, calls } = fixture();
  const result = await runMergeRelease({ pr: 64, tag: false }, deps);
  expect(result.tag).toBeNull();
  expect(calls.tags.length).toBe(0);
  expect(result.stages).toContain("tag-skipped");
  expect(result.stages).not.toContain("wait-for-main-ci");
});

test("an explicit version is used instead of main's next patch", async () => {
  const { deps, worktreePath } = fixture();
  const result = await runMergeRelease({ pr: 64, version: "0.2.0", tag: true }, deps);
  expect(result.version).toBe("0.2.0");
  expect(JSON.parse(readFileSync(join(worktreePath, "package.json"), "utf8")).version).toBe("0.2.0");
});

test("a tag that already exists on origin stops before creating it", async () => {
  const { deps, calls } = fixture();
  deps.gitText = ((original) => (args) =>
    args.join(" ").startsWith("ls-remote --tags") ? "91195edc3541 refs/tags/v0.1.92" : original(args))(deps.gitText);
  const error = await runMergeRelease({ pr: 64 }, deps).catch((e) => e);
  expect(error).toBeInstanceOf(Stopped);
  expect(error.stage).toBe("tag");
  expect(calls.tags.length).toBe(0);
});

test("a failing bun install stops before the version commit", async () => {
  const { deps, calls } = fixture();
  deps.run = (kind) => {
    calls.run.push(kind);
    return { code: kind === "install" ? 1 : 0 };
  };
  const error = await runMergeRelease({ pr: 64 }, deps).catch((e) => e);
  expect(error).toBeInstanceOf(Stopped);
  expect(error.stage).toBe("install");
  expect(calls.git.filter((a) => a[0] === "commit").length).toBe(0);
});

test("a git failure is reported with the stage it happened in", async () => {
  const { deps } = fixture();
  deps.gitRun = (args) => (args[0] === "add" ? { code: 1, stdout: "", stderr: "cannot add" } : { code: 0 });
  const error = await runMergeRelease({ pr: 64 }, deps).catch((e) => e);
  expect(error).toBeInstanceOf(Stopped);
  expect(error.stage).toBe("version");
  expect(error.message).toContain("cannot add");
});

test("a previous failed run's worktree is cleared before checkout", async () => {
  const { deps, calls, worktreePath } = fixture();
  await runMergeRelease({ pr: 64, keepWorktree: true }, deps);
  const removes = calls.git.filter((a) => a[0] === "worktree" && a[1] === "remove");
  expect(removes.length).toBe(1);
  expect(removes[0]).toContain(worktreePath);
  expect(calls.git.some((a) => a[0] === "worktree" && a[1] === "add")).toBe(true);
});

test("isTransientNetworkError classifies transient TLS/HTTP/network errors and excludes non-transient errors", () => {
  for (const msg of [
    "TLS handshake timeout",
    "unexpected EOF",
    "read: EOF",
    "ECONNRESET",
    "connect ETIMEDOUT",
    "getaddrinfo EAI_AGAIN api.github.com",
    "socket hang up",
    "connection reset by peer",
    "Could not resolve host: github.com",
    "HTTP 502 Bad Gateway",
    "HTTP 503 Service Unavailable",
    "HTTP 504 Gateway Timeout",
    "stream error: INTERNAL_ERROR",
    "net/http: timeout awaiting response headers",
  ]) {
    expect(isTransientNetworkError(msg)).toBe(true);
  }
  for (const msg of ["HTTP 401 Unauthorized", "HTTP 404 Not Found", "permission denied", ""]) {
    expect(isTransientNetworkError(msg)).toBe(false);
  }
});

test("parseArgs validates --timeout requires a positive finite number", () => {
  expect(parseArgs(["64", "--timeout", "120"]).timeoutMs).toBe(120_000);
  for (const bad of [["64", "--timeout"], ["64", "--timeout", "0"], ["64", "--timeout", "-5"], ["64", "--timeout", "abc"], ["64", "--timeout", "Infinity"], ["64", "--timeout", ""]]) {
    const err = (() => {
      try {
        parseArgs(bad);
        return null;
      } catch (e) {
        return e;
      }
    })();
    expect(err).toBeInstanceOf(Stopped);
    expect(err.stage).toBe("args");
  }
});

test("runMergeRelease honors options.timeoutMs and options.pollMs when deps omits them", async () => {
  let clock = 0;
  let apiCalls = 0;
  const sleeps = [];
  const { deps, calls } = fixture({
    now: () => clock,
  });
  const depsWithoutTimeoutOrPoll = { ...deps };
  delete depsWithoutTimeoutOrPoll.timeoutMs;
  delete depsWithoutTimeoutOrPoll.pollMs;
  depsWithoutTimeoutOrPoll.sleep = async (ms) => {
    sleeps.push(ms);
    clock += 2_000;
  };
  const originalGhJson = depsWithoutTimeoutOrPoll.ghJson;
  depsWithoutTimeoutOrPoll.ghJson = (args) => {
    if (args[0] === "api") {
      apiCalls += 1;
      // Stay pending past 1000ms (2000ms), succeed at 4000ms (< 5000ms).
      if (apiCalls < 3) {
        return { check_runs: [{ name: "test", status: "in_progress", conclusion: null }] };
      }
    }
    return originalGhJson(args);
  };

  const result = await runMergeRelease({ pr: 64, timeoutMs: 5_000, pollMs: 10 }, depsWithoutTimeoutOrPoll);
  expect(result.mergeCommit).toBe(MERGED);
  expect(sleeps).toEqual([10, 10]);
  expect(calls.merges.length).toBe(1);

  // Also verify timeout at options.timeoutMs (5000ms) when checks remain pending.
  let clock2 = 0;
  const sleeps2 = [];
  const f2 = fixture({
    checks: [{ name: "test", status: "in_progress", conclusion: null }],
    now: () => clock2,
  });
  const deps2 = { ...f2.deps };
  delete deps2.timeoutMs;
  delete deps2.pollMs;
  deps2.sleep = async (ms) => {
    sleeps2.push(ms);
    clock2 += 2_500;
  };
  const err = await runMergeRelease({ pr: 64, timeoutMs: 5_000, pollMs: 10 }, deps2).catch((e) => e);
  expect(err).toBeInstanceOf(Stopped);
  expect(err.stage).toBe("wait-for-ci");
  expect(sleeps2).toEqual([10, 10]);
});

test("wait-for-ci and wait-for-main-ci recover from transient TLS and HTTP 502 errors", async () => {
  const sleeps = [];
  const logs = [];
  const { deps, calls } = fixture();
  deps.sleep = async (ms) => {
    sleeps.push(ms);
  };
  deps.log = (line) => {
    logs.push(line);
  };

  let lsRemoteFailures = 1;
  const origGitText = deps.gitText;
  deps.gitText = (args) => {
    if (args[0] === "ls-remote" && args[1] === "origin" && lsRemoteFailures > 0) {
      lsRemoteFailures -= 1;
      throw new Error("fatal: unable to access '...': gnutls_handshake() failed: TLS connection was non-properly terminated");
    }
    return origGitText(args);
  };

  let prCheckFailures = 1;
  let prViewFailures = 1;
  let mainCheckFailures = 1;
  const origGhJson = deps.ghJson;
  deps.ghJson = (args) => {
    if (args[0] === "api" && args[1].includes(BUMP) && prCheckFailures > 0) {
      prCheckFailures -= 1;
      throw new Error("gh api failed: HTTP 502 Bad Gateway");
    }
    if (args[0] === "pr" && args[1] === "view" && args.at(-1) === "headRefOid" && prViewFailures > 0) {
      prViewFailures -= 1;
      throw new Error("gh pr view failed: unexpected EOF");
    }
    if (args[0] === "api" && args[1].includes(MERGED) && mainCheckFailures > 0) {
      mainCheckFailures -= 1;
      throw new Error("gh api failed: HTTP 502 (TLS timeout awaiting response headers)");
    }
    return origGhJson(args);
  };

  const result = await runMergeRelease({ pr: 64, tag: true }, deps);
  expect(result.mergeCommit).toBe(MERGED);
  expect(result.tag).toBe("v0.1.92");
  expect(calls.merges.length).toBe(1);
  expect(sleeps).toEqual([1, 1, 1, 1]);
  expect(logs.filter((l) => l.includes("transient network error")).length).toBe(4);
});

test("wait-for-ci and wait-for-main-ci stop immediately on non-transient errors like HTTP 401", async () => {
  // 1. Non-transient error in wait-for-ci stops immediately without sleeping/retrying.
  const sleeps1 = [];
  const f1 = fixture();
  f1.deps.sleep = async (ms) => {
    sleeps1.push(ms);
  };
  let ciApiCalls = 0;
  const origGh1 = f1.deps.ghJson;
  f1.deps.ghJson = (args) => {
    if (args[0] === "api" && args[1].includes(BUMP)) {
      ciApiCalls += 1;
      throw new Error("gh api failed: HTTP 401 Unauthorized");
    }
    return origGh1(args);
  };
  const err1 = await runMergeRelease({ pr: 64, tag: true }, f1.deps).catch((e) => e);
  expect(err1).toBeInstanceOf(Stopped);
  expect(err1.stage).toBe("wait-for-ci");
  expect(err1.message).toContain("HTTP 401");
  expect(ciApiCalls).toBe(1);
  expect(sleeps1).toEqual([]);
  expect(f1.calls.merges.length).toBe(0);

  // 2. Non-transient error in wait-for-main-ci stops immediately without sleeping/retrying.
  const sleeps2 = [];
  const f2 = fixture();
  f2.deps.sleep = async (ms) => {
    sleeps2.push(ms);
  };
  let mainApiCalls = 0;
  const origGh2 = f2.deps.ghJson;
  f2.deps.ghJson = (args) => {
    if (args[0] === "api" && args[1].includes(MERGED)) {
      mainApiCalls += 1;
      throw new Error("gh api failed: HTTP 401 Unauthorized");
    }
    return origGh2(args);
  };
  const err2 = await runMergeRelease({ pr: 64, tag: true }, f2.deps).catch((e) => e);
  expect(err2).toBeInstanceOf(Stopped);
  expect(err2.stage).toBe("wait-for-main-ci");
  expect(err2.message).toContain("HTTP 401");
  expect(mainApiCalls).toBe(1);
  expect(sleeps2).toEqual([]);
});

