// The identity-check controller, driven entirely through injected pieces: a
// temporary account directory, a stubbed identity reader, a stubbed launcher
// and a stubbed clock/executable resolver. No browser is opened and no network
// request is made.
import { afterEach, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { accountDir, writeAccountMeta } from "../lib/account-identity.mjs";
import {
  IdentityCheckError,
  checkProfileDir,
  createIdentityCheck,
  parseWhoVerdict,
} from "../lib/identity-check.mjs";

const tempDirs = [];
const CHECKED_AT = "2026-11-04T12:00:00.000Z";
const VERDICT_TEXT = [
  "网站眼中的你",
  "你多半是中国人",
  "你手上这台是电脑",
  "浏览器指纹 ID",
  "60fcf071·b5edbc6e",
  "2 处可能暴露你",
  "评分 B",
].join("\n");

const FULL_PROXY = {
  id: "p-01",
  name: "Hong Kong 01",
  region: "香港",
  type: "socks5",
  host: "10.0.0.7",
  port: 1080,
  username: "secret-user",
  password: "secret-pass",
};

async function tempDir() {
  const dir = await mkdtemp(join(tmpdir(), "clean-login-identity-check-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  // The controller attaches handlers later; keep an unhandled rejection from
  // turning a deliberately delayed failure into a test-runner error.
  promise.catch(() => {});
  return { promise, resolve, reject };
}

async function harness(overrides = {}) {
  const dir = await tempDir();
  const env = { NOVADESK_CLEAN_LOGIN_DATA: dir, ...(overrides.env ?? {}) };
  const accountPath = accountDir(env, "workbuddy", "workbuddy");
  await mkdir(accountPath, { recursive: true });
  if (overrides.withLedger !== false) {
    await writeAccountMeta(accountPath, {
      version: 1,
      provider: "workbuddy",
      key: "workbuddy",
      accountId: "me",
      uid: "u-1",
      signedInAt: CHECKED_AT,
    });
  }
  if (overrides.withIdentity !== false) {
    await writeFile(join(accountPath, "identity.json"), JSON.stringify({ tag: "pinned" }));
  }

  const checks = [];
  const launches = [];
  const closed = { count: 0 };
  const pending = deferred();
  const controller = createIdentityCheck({
    env,
    dataDir: dir,
    resolveExecutable: overrides.resolveExecutable ?? (async () => "/fake/browser"),
    readIdentity: overrides.readIdentity ?? (async (d) => ({ dir: d, tag: "pinned" })),
    onCheck: async (check) => {
      checks.push(check);
    },
    timeoutMs: overrides.timeoutMs ?? 5000,
    now: () => CHECKED_AT,
    // Pin the platform so the default-headless assertions below hold on any
    // host OS: linux without DISPLAY/WAYLAND_DISPLAY is the only combination
    // that defaults to headless.
    platform: overrides.platform ?? "linux",
    launchBrowser:
      overrides.launchBrowser ??
      (async (args) => {
        launches.push(args);
        return {
          pid: 111,
          result: pending.promise,
          close: async () => {
            closed.count += 1;
          },
        };
      }),
  });
  return { dir, env, accountPath, controller, checks, launches, closed, pending };
}

test("a successful verdict calls onCheck exactly once with whitelisted fields", async () => {
  const { controller, checks, launches, accountPath, pending } = await harness();
  const started = await controller.start({ provider: "workbuddy", key: "workbuddy", proxy: FULL_PROXY });
  expect(started.state).toBe("checking");
  expect(launches).toHaveLength(1);
  expect(launches[0].headless).toBe(true);
  expect(launches[0].url).toBe("https://who.1ms.dog/zh-cn/");
  expect(launches[0].profileDir).toBe(checkProfileDir(accountPath));
  expect(launches[0].identity).toEqual({ dir: accountPath, tag: "pinned" });

  pending.resolve({ text: VERDICT_TEXT });
  await controller.whenSettled();
  const job = controller.status().job;
  expect(job.state).toBe("done");
  expect(job.grade).toBe("B");
  expect(job.exposure).toBe(2);
  expect(job.summary).toEqual(["你多半是中国人", "你手上这台是电脑"]);
  expect(job.fingerprintId).toBe("60fcf071·b5edbc6e");
  expect(job.finishedAt).toBe(CHECKED_AT);
  expect(job.error).toBe("");
  expect(job.errorCode).toBe("");

  expect(checks).toHaveLength(1);
  expect(checks[0]).toEqual({
    ok: true,
    provider: "workbuddy",
    key: "workbuddy",
    proxyId: "p-01",
    proxyName: "Hong Kong 01",
    region: "香港",
    type: "socks5",
    grade: "B",
    exposure: 2,
    summary: ["你多半是中国人", "你手上这台是电脑"],
    fingerprintId: "60fcf071·b5edbc6e",
    checkedAt: CHECKED_AT,
  });
  // A credential may reach the launcher (it must connect), but never the job
  // nor the persistence payload.
  const publicText = JSON.stringify(job) + JSON.stringify(checks);
  for (const secret of ["secret-user", "secret-pass", "10.0.0.7", "1080"]) {
    expect(publicText).not.toContain(secret);
  }
});

test("a direct check reports proxyId null", async () => {
  const { controller, checks, pending } = await harness();
  await controller.start({ provider: "workbuddy", key: "workbuddy", proxy: null });
  expect(controller.status().job.proxyId).toBeNull();
  expect(controller.status().job.type).toBeNull();
  pending.resolve({ text: VERDICT_TEXT });
  await controller.whenSettled();
  expect(checks[0].proxyId).toBeNull();
  expect(checks[0].proxyName).toBe("");
});

test("a failed launch writes no history and preserves runtime_missing with 503", async () => {
  const { controller, checks } = await harness({
    launchBrowser: async () => {
      const error = new Error("no browser");
      error.code = "runtime_missing";
      error.status = 502;
      throw error;
    },
  });
  await expect(
    controller.start({ provider: "workbuddy", key: "workbuddy", proxy: null }),
  ).rejects.toMatchObject({ code: "runtime_missing", status: 503 });
  expect(controller.status().job.state).toBe("error");
  expect(controller.status().job.errorCode).toBe("runtime_missing");
  expect(controller.status().browserOpen).toBe(false);
  expect(checks).toHaveLength(0);
});

test("impit_* launch errors preserve their code and HTTP 503 status", async () => {
  for (const code of [
    "impit_registry_unreachable",
    "impit_download_failed",
    "impit_integrity_mismatch",
  ]) {
    const { controller, checks } = await harness({
      launchBrowser: async () => {
        const error = new Error(`impit failed: ${code}`);
        error.code = code;
        // Even if the launcher attached 502 or omitted status, impit_* stays 503.
        error.status = 502;
        throw error;
      },
    });
    await expect(
      controller.start({ provider: "workbuddy", key: "workbuddy", proxy: null }),
    ).rejects.toMatchObject({ code, status: 503 });
    expect(controller.status().job.state).toBe("error");
    expect(controller.status().job.errorCode).toBe(code);
    expect(controller.status().browserOpen).toBe(false);
    expect(checks).toHaveLength(0);
  }
});

test("a missing executable maps to executable_missing", async () => {
  const { controller } = await harness({
    launchBrowser: async () => {
      const error = new Error("exe gone");
      error.code = "executable_missing";
      throw error;
    },
  });
  await expect(
    controller.start({ provider: "workbuddy", key: "workbuddy" }),
  ).rejects.toMatchObject({ code: "executable_missing" });
});

test("an unknown launch code maps to launch_failed", async () => {
  const { controller } = await harness({
    launchBrowser: async () => {
      throw new Error("who knows");
    },
  });
  await expect(
    controller.start({ provider: "workbuddy", key: "workbuddy" }),
  ).rejects.toMatchObject({ code: "launch_failed" });
});

test("a page timeout writes no history", async () => {
  const { controller, checks, pending } = await harness({ timeoutMs: 5 });
  await controller.start({ provider: "workbuddy", key: "workbuddy" });
  // Never resolve the launcher result: the withTimeout guard fires after
  // effectiveTimeout + HOST_REPORT_GRACE_MS of real time.
  await controller.whenSettled();
  expect(controller.status().job.state).toBe("error");
  expect(controller.status().job.errorCode).toBe("page_timeout");
  expect(checks).toHaveLength(0);
  pending.resolve({ text: VERDICT_TEXT });
}, 10_000);

test("a launcher rejection writes no history", async () => {
  const { controller, checks, pending } = await harness();
  await controller.start({ provider: "workbuddy", key: "workbuddy" });
  pending.reject(Object.assign(new Error("page died"), { code: "page_timeout" }));
  await controller.whenSettled();
  expect(controller.status().job.errorCode).toBe("page_timeout");
  expect(checks).toHaveLength(0);
});

test("an unreadable verdict writes no history", async () => {
  const { controller, checks, pending } = await harness();
  await controller.start({ provider: "workbuddy", key: "workbuddy" });
  pending.resolve({ text: "the page is still drawing" });
  await controller.whenSettled();
  expect(controller.status().job.state).toBe("error");
  expect(controller.status().job.errorCode).toBe("verdict_missing");
  expect(checks).toHaveLength(0);
});

test("cancel closes the window and writes no history", async () => {
  const { controller, checks, closed, pending } = await harness();
  await controller.start({ provider: "workbuddy", key: "workbuddy" });
  const result = await controller.cancel();
  expect(result.cancelled).toBe(true);
  expect(result.job.state).toBe("cancelled");
  expect(result.job.errorCode).toBe("cancelled");
  expect(closed.count).toBe(1);
  pending.resolve({ text: VERDICT_TEXT });
  await controller.whenSettled();
  expect(checks).toHaveLength(0);
  expect(controller.status().job.state).toBe("cancelled");
});

test("a second start is refused while one is running", async () => {
  const { controller, pending } = await harness();
  await controller.start({ provider: "workbuddy", key: "workbuddy" });
  await expect(
    controller.start({ provider: "workbuddy", key: "workbuddy" }),
  ).rejects.toBeInstanceOf(IdentityCheckError);
  await expect(
    controller.start({ provider: "workbuddy", key: "workbuddy" }),
  ).rejects.toMatchObject({ code: "check_busy", status: 409 });
  pending.resolve({ text: VERDICT_TEXT });
  await controller.whenSettled();
  // A terminal state frees the slot.
  expect(controller.status().job.state).toBe("done");
  await controller.start({ provider: "workbuddy", key: "workbuddy" });
  await controller.cancel();
});

test("a missing ledger is a 404 and never opens a browser", async () => {
  const { controller, launches } = await harness({ withLedger: false });
  await expect(
    controller.start({ provider: "workbuddy", key: "workbuddy" }),
  ).rejects.toMatchObject({ code: "account_not_found", status: 404 });
  expect(launches).toHaveLength(0);
});

test("a missing pinned identity is a 409 and never opens a browser", async () => {
  const { controller, launches } = await harness({ readIdentity: async () => null });
  await expect(
    controller.start({ provider: "workbuddy", key: "workbuddy" }),
  ).rejects.toMatchObject({ code: "identity_missing", status: 409 });
  expect(launches).toHaveLength(0);
});

test("a missing browser executable is a 503 before any launch", async () => {
  const { controller, launches } = await harness({ resolveExecutable: async () => null });
  await expect(
    controller.start({ provider: "workbuddy", key: "workbuddy" }),
  ).rejects.toMatchObject({ code: "browser_missing", status: 503 });
  expect(launches).toHaveLength(0);
});

test("readIdentity is read-only: it never generates a fingerprint", async () => {
  const { controller, launches } = await harness({
    withIdentity: false,
    readIdentity: async () => null,
  });
  await expect(
    controller.start({ provider: "workbuddy", key: "workbuddy" }),
  ).rejects.toMatchObject({ code: "identity_missing" });
  expect(launches).toHaveLength(0);
});

test("status starts idle and reports whether a window is open", async () => {
  const { controller, pending } = await harness();
  expect(controller.status()).toEqual({ job: expect.objectContaining({ state: "idle" }), browserOpen: false });
  await controller.start({ provider: "workbuddy", key: "workbuddy" });
  expect(controller.status().browserOpen).toBe(true);
  await controller.cancel();
  expect(controller.status().browserOpen).toBe(false);
  pending.resolve({ text: VERDICT_TEXT });
});

test("a window the host closed itself stops reporting browserOpen", async () => {
  // The check host exits after reporting its verdict; the handle's `closed`
  // promise is what clears the window flag without touching the recorded
  // job.
  let resolveClosed;
  const closedPromise = new Promise((resolve) => {
    resolveClosed = resolve;
  });
  const { controller } = await harness({
    launchBrowser: async () => ({
      pid: 222,
      // The verdict never arrives in this test; only the window's exit
      // matters.
      result: new Promise(() => {}),
      closed: closedPromise,
      close: async () => {},
    }),
  });
  await controller.start({ provider: "workbuddy", key: "workbuddy" });
  expect(controller.status().browserOpen).toBe(true);
  resolveClosed();
  await Bun.sleep(0);
  expect(controller.status().browserOpen).toBe(false);
  // The job itself is untouched: it is still mid-check.
  expect(controller.status().job.state).toBe("checking");
  await controller.cancel();
});

test("a swallowed onCheck failure does not turn a verdict into an error", async () => {
  const dir = await tempDir();
  const env = { NOVADESK_CLEAN_LOGIN_DATA: dir };
  const accountPath = accountDir(env, "workbuddy", "workbuddy");
  await mkdir(accountPath, { recursive: true });
  await writeAccountMeta(accountPath, { version: 1, provider: "workbuddy", key: "workbuddy" });
  const controller = createIdentityCheck({
    env,
    resolveExecutable: async () => "/fake/browser",
    readIdentity: async () => ({ tag: "pinned" }),
    onCheck: async () => {
      throw new Error("disk full");
    },
    now: () => CHECKED_AT,
    launchBrowser: async () => ({
      pid: 1,
      result: Promise.resolve({ text: VERDICT_TEXT }),
      close: async () => {},
    }),
  });
  await controller.start({ provider: "workbuddy", key: "workbuddy" });
  await controller.whenSettled();
  expect(controller.status().job.state).toBe("done");
  expect(controller.status().job.grade).toBe("B");
});

test("close marks a pending run cancelled and closes the window", async () => {
  const { controller, checks, closed, pending } = await harness();
  await controller.start({ provider: "workbuddy", key: "workbuddy" });
  await controller.close();
  expect(closed.count).toBe(1);
  pending.resolve({ text: VERDICT_TEXT });
  await controller.whenSettled();
  expect(checks).toHaveLength(0);
});

test("the headless default follows the platform and explicit values always win", async () => {
  // 1. Explicit headless: false reaches the launcher verbatim.
  {
    const { controller, launches, pending } = await harness();
    await controller.start({ provider: "workbuddy", key: "workbuddy", headless: false });
    expect(launches[0].headless).toBe(false);
    pending.resolve({ text: VERDICT_TEXT });
    await controller.whenSettled();
  }

  // 2. Explicit headless: true reaches the launcher even on win32.
  {
    const { controller, launches, pending } = await harness({ platform: "win32" });
    await controller.start({ provider: "workbuddy", key: "workbuddy", headless: true });
    expect(launches[0].headless).toBe(true);
    pending.resolve({ text: VERDICT_TEXT });
    await controller.whenSettled();
  }

  // 3. Windows without an explicit value opens a headed window.
  {
    const { controller, launches, pending } = await harness({ platform: "win32" });
    await controller.start({ provider: "workbuddy", key: "workbuddy" });
    expect(launches[0].headless).toBe(false);
    pending.resolve({ text: VERDICT_TEXT });
    await controller.whenSettled();
  }

  // 4. Linux with a display also opens a headed window.
  {
    const { controller, launches, env, pending } = await harness();
    env.DISPLAY = ":0";
    await controller.start({ provider: "workbuddy", key: "workbuddy" });
    expect(launches[0].headless).toBe(false);
    pending.resolve({ text: VERDICT_TEXT });
    await controller.whenSettled();
  }

  // 5. Linux without any display stays headless (the harness default).
  {
    const { controller, launches, pending } = await harness();
    await controller.start({ provider: "workbuddy", key: "workbuddy" });
    expect(launches[0].headless).toBe(true);
    pending.resolve({ text: VERDICT_TEXT });
    await controller.whenSettled();
  }
});

test("a headless_detected launcher rejection writes no history and closes the browser", async () => {
  const { controller, checks, closed, pending } = await harness();
  await controller.start({ provider: "workbuddy", key: "workbuddy" });
  pending.reject(
    Object.assign(new Error("The identity page detected a headless browser."), {
      code: "headless_detected",
      status: 502,
    }),
  );
  await controller.whenSettled();
  const job = controller.status().job;
  expect(job.state).toBe("error");
  expect(job.errorCode).toBe("headless_detected");
  expect(checks).toHaveLength(0);
  expect(closed.count).toBe(1);
  expect(controller.status().browserOpen).toBe(false);
});

test("a completed check always closes its headless browser and clears browserOpen", async () => {
  // Reproduces P0-4: previously measure() never closed handle on success,
  // leaving status().browserOpen === true and causing renew-hosting to fail
  // permanently with 409 check_busy.
  const { controller, closed, pending } = await harness();
  await controller.start({ provider: "workbuddy", key: "workbuddy" });
  expect(controller.status().browserOpen).toBe(true);

  pending.resolve({ text: VERDICT_TEXT });
  await controller.whenSettled();

  expect(controller.status().job.state).toBe("done");
  expect(closed.count).toBe(1);
  expect(controller.status().browserOpen).toBe(false);
});

test("error, timeout, and unreadable verdict all close the headless browser and clear browserOpen", async () => {
  // 1. Timeout (real clock: effectiveTimeout + HOST_REPORT_GRACE_MS)
  const timedOut = await harness({ timeoutMs: 5 });
  await timedOut.controller.start({ provider: "workbuddy", key: "workbuddy" });
  await timedOut.controller.whenSettled();
  expect(timedOut.controller.status().job.errorCode).toBe("page_timeout");
  expect(timedOut.closed.count).toBe(1);
  expect(timedOut.controller.status().browserOpen).toBe(false);

  // 2. Launcher rejection
  const rejected = await harness();
  await rejected.controller.start({ provider: "workbuddy", key: "workbuddy" });
  rejected.pending.reject(Object.assign(new Error("host crashed"), { code: "page_timeout" }));
  await rejected.controller.whenSettled();
  expect(rejected.controller.status().job.errorCode).toBe("page_timeout");
  expect(rejected.closed.count).toBe(1);
  expect(rejected.controller.status().browserOpen).toBe(false);

  // 3. Unreadable verdict
  const unreadable = await harness();
  await unreadable.controller.start({ provider: "workbuddy", key: "workbuddy" });
  unreadable.pending.resolve({ text: "still drawing" });
  await unreadable.controller.whenSettled();
  expect(unreadable.controller.status().job.errorCode).toBe("verdict_missing");
  expect(unreadable.closed.count).toBe(1);
  expect(unreadable.controller.status().browserOpen).toBe(false);
});

test("late cleanup from an older run never closes or clears a newer run's browser", async () => {
  const firstPending = deferred();
  const secondPending = deferred();
  let firstCloses = 0;
  let secondCloses = 0;
  const handles = [
    {
      pid: 101,
      result: firstPending.promise,
      close: async () => {
        firstCloses += 1;
      },
    },
    {
      pid: 202,
      result: secondPending.promise,
      close: async () => {
        secondCloses += 1;
      },
    },
  ];
  const { controller } = await harness({
    launchBrowser: async () => handles.shift(),
  });

  await controller.start({ provider: "workbuddy", key: "workbuddy" });
  await controller.cancel();
  expect(firstCloses).toBe(1);

  await controller.start({ provider: "workbuddy", key: "workbuddy" });
  expect(controller.status().browserOpen).toBe(true);

  // Resolve the superseded first run; its finally block must not touch run 2.
  firstPending.resolve({ text: VERDICT_TEXT });
  await Bun.sleep(10);
  expect(firstCloses).toBe(1);
  expect(secondCloses).toBe(0);
  expect(controller.status().browserOpen).toBe(true);
  expect(controller.status().job.state).toBe("checking");

  secondPending.resolve({ text: VERDICT_TEXT });
  await controller.whenSettled();
  expect(secondCloses).toBe(1);
  expect(controller.status().browserOpen).toBe(false);
  expect(controller.status().job.state).toBe("done");
});

test("grades E and F parse cleanly without timing out", async () => {
  for (const grade of ["A", "B", "C", "D", "E", "F"]) {
    const text = [
      "网站眼中的你",
      "你多半是中国人",
      "浏览器指纹 ID",
      "deadbeef·cafebabe",
      "5 处可能暴露你",
      `评分 ${grade}`,
    ].join("\n");
    const parsed = parseWhoVerdict(text);
    expect(parsed).not.toBeNull();
    expect(parsed.grade).toBe(grade);
    expect(parsed.exposure).toBe(5);
  }
  expect(parseWhoVerdict("网站眼中的你\n评分 G")).toBeNull();

  for (const grade of ["E", "F"]) {
    const { controller, checks, closed, pending } = await harness({ timeoutMs: 200 });
    await controller.start({ provider: "workbuddy", key: "workbuddy" });
    pending.resolve({
      text: [
        "网站眼中的你",
        "你多半是美国人",
        "浏览器指纹 ID",
        "11223344·55667788",
        "6 处可能暴露你",
        `评分 ${grade}`,
      ].join("\n"),
    });
    await controller.whenSettled();
    expect(controller.status().job.state).toBe("done");
    expect(controller.status().job.grade).toBe(grade);
    expect(controller.status().browserOpen).toBe(false);
    expect(closed.count).toBe(1);
    expect(checks).toHaveLength(1);
    expect(checks[0].grade).toBe(grade);
  }
});

test("env is forwarded into launchBrowser", async () => {
  const customEnv = {
    CLEAN_LOGIN_IMPIT_REGISTRY: "https://mirror.example.test",
    CLEAN_LOGIN_TEST_FLAG: "isolated",
  };
  const { controller, env, launches, pending } = await harness({ env: customEnv });
  await controller.start({ provider: "workbuddy", key: "workbuddy" });
  expect(launches).toHaveLength(1);
  expect(launches[0].env).toBe(env);
  expect(launches[0].env.NOVADESK_CLEAN_LOGIN_DATA).toBe(env.NOVADESK_CLEAN_LOGIN_DATA);
  expect(launches[0].env.CLEAN_LOGIN_IMPIT_REGISTRY).toBe("https://mirror.example.test");
  expect(launches[0].env.CLEAN_LOGIN_TEST_FLAG).toBe("isolated");
  pending.resolve({ text: VERDICT_TEXT });
  await controller.whenSettled();
});
