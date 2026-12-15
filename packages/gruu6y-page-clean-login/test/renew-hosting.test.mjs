// Hosted renewal. Every test runs against a temporary data directory and an
// injected credential reader, so nothing here touches the real ~/.config/novadesk
// and no test ever opens a browser: the sign-in controller is a fake that
// records what it was asked to do.
import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  HOSTING_LEAD_MAX_MS,
  HOSTING_LEAD_MS,
  HOSTING_LONG_LEAD_MS,
  HOSTING_LONG_LIFETIME_MS,
  HOSTING_MIN_GAP_MS,
  RENEW_HOSTING_FILE,
  RenewHostingError,
  createRenewHosting,
  leadForLifetime,
  offView,
} from "../lib/renew-hosting.mjs";
import { accountDir, writeAccountMeta } from "../lib/account-identity.mjs";
import { createSignInFlow } from "../lib/signin-flow.mjs";

const PROVIDER = "workbuddy";
const KEY = "workbuddy";
const BASE = Date.parse("2026-11-08T12:00:00.000Z");

// A fake sign-in controller that settles immediately with whatever state the
// test asked for, and records the exact arguments hosting passed it.
function fakeSignIn({ state = "done", error = null, onStart = null } = {}) {
  const calls = [];
  let current = { state: "idle" };
  return {
    calls,
    status: () => current,
    async startSignIn(input) {
      calls.push(input);
      current = { state: "waiting-login" };
      onStart?.(input);
      current = error ? { state: "error", error } : { state };
    },
    whenSettled: () => Promise.resolve(),
    async cancel() {
      current = { state: "cancelled" };
    },
  };
}

// Builds an account on disk (ledger + pinned identity) and a hosting controller
// whose credential reads are injected, so expiry/type/sign-in state are exactly
// what each test wants without writing a real plugin-auth.json.
async function setup({
  expiresAt = BASE - 10 * 60 * 1000,
  signedIn = true,
  type = "oauth",
  withIdentity = true,
  withLedger = true,
  signedInAt = "2026-11-08T10:00:00.000Z",
  lastLogin = { at: "2026-11-08T10:00:00.000Z", proxyId: null },
  currentExit = null,
  proxyRecord = null,
  ledgerMethod = null,
  signIn = fakeSignIn(),
  now = () => BASE,
  ...options
} = {}) {
  const tmp = mkdtempSync(join(tmpdir(), "cl-hosting-"));
  const dataDir = join(tmp, "data");
  const env = { NOVADESK_CLEAN_LOGIN_DATA: dataDir, NOVADESK_CONFIG_DIR: join(tmp, "config") };
  const dir = accountDir(env, PROVIDER, KEY);
  if (withLedger) {
    await writeAccountMeta(dir, {
      version: 1,
      provider: PROVIDER,
      key: KEY,
      accountId: "acct-1",
      uid: "u-1",
      signedInAt,
      ...(lastLogin ? { lastLogin } : {}),
      ...(currentExit ? { exit: currentExit } : {}),
      ...(ledgerMethod ? { methodLabel: ledgerMethod } : {}),
    });
  }
  if (withIdentity) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "identity.json"), JSON.stringify({ fingerprint: { os: "linux" } }));
  }
  const store = {
    async get(id) {
      return proxyRecord && proxyRecord.id === id ? proxyRecord : null;
    },
  };
  const hosting = createRenewHosting({
    dataDir,
    env,
    signIn,
    store,
    now,
    readKeys: () => new Set(signedIn ? [KEY] : []),
    readEntries: () => ({ [KEY]: { type } }),
    readExpiries: () => (expiresAt === null ? {} : { [KEY]: expiresAt }),
    ...options,
  });
  return { tmp, dataDir, env, dir, hosting, signIn, store, file: join(dataDir, RENEW_HOSTING_FILE) };
}

async function cleanup(ctx) {
  await ctx.hosting.whenIdle();
  rmSync(ctx.tmp, { recursive: true, force: true });
}

test("offView is off and carries no history", () => {
  const view = offView(PROVIDER, KEY);
  expect(view.enabled).toBe(false);
  expect(view.state).toBe("off");
  expect(view.history).toEqual([]);
  expect(view.pausedReason).toBeNull();
});

test("an account with no policy reads as off, and nothing is enabled by default", async () => {
  const ctx = await setup();
  try {
    const inspect = await ctx.hosting.inspect(PROVIDER, KEY);
    expect(inspect.hosting.enabled).toBe(false);
    expect(inspect.hosting.state).toBe("off");
    expect(inspect.eligible).toBe(true);
    expect(inspect.reason).toBeNull();
    const snapshot = await ctx.hosting.snapshot();
    expect(snapshot.accounts).toEqual([]);
    expect(ctx.signIn.calls).toEqual([]);
  } finally {
    await cleanup(ctx);
  }
});

test("enable refuses an account with no ownership ledger", async () => {
  const ctx = await setup({ withLedger: false, withIdentity: false });
  try {
    await expect(ctx.hosting.enable(PROVIDER, KEY)).rejects.toMatchObject({
      code: "account_not_found",
      status: 404,
    });
  } finally {
    await cleanup(ctx);
  }
});

test("enable refuses a signed-out account", async () => {
  const ctx = await setup({ signedIn: false });
  try {
    await expect(ctx.hosting.enable(PROVIDER, KEY)).rejects.toMatchObject({
      code: "not_signed_in",
      status: 409,
    });
  } finally {
    await cleanup(ctx);
  }
});

test("enable refuses an API-key credential", async () => {
  const ctx = await setup({ type: "api" });
  try {
    await expect(ctx.hosting.enable(PROVIDER, KEY)).rejects.toMatchObject({
      code: "not_renewable",
    });
  } finally {
    await cleanup(ctx);
  }
});

test("enable refuses a credential with no expiry", async () => {
  const ctx = await setup({ expiresAt: null });
  try {
    await expect(ctx.hosting.enable(PROVIDER, KEY)).rejects.toMatchObject({ code: "no_expiry" });
  } finally {
    await cleanup(ctx);
  }
});

test("enable refuses an account with no pinned fingerprint", async () => {
  const ctx = await setup({ withIdentity: false });
  try {
    await expect(ctx.hosting.enable(PROVIDER, KEY)).rejects.toMatchObject({
      code: "identity_missing",
    });
  } finally {
    await cleanup(ctx);
  }
});

test("enable refuses an account whose login exit was never recorded", async () => {
  const ctx = await setup({ lastLogin: null });
  try {
    await expect(ctx.hosting.enable(PROVIDER, KEY)).rejects.toMatchObject({ code: "exit_unknown" });
  } finally {
    await cleanup(ctx);
  }
});

test("enable refuses when the recorded login exit is gone from the proxy list", async () => {
  const ctx = await setup({
    lastLogin: { at: "2026-11-08T10:00:00.000Z", proxyId: "px-gone" },
    proxyRecord: null,
  });
  try {
    await expect(ctx.hosting.enable(PROVIDER, KEY)).rejects.toMatchObject({ code: "exit_missing" });
  } finally {
    await cleanup(ctx);
  }
});

test("enable persists one account and leaves every other account off", async () => {
  const ctx = await setup();
  try {
    const view = await ctx.hosting.enable(PROVIDER, KEY);
    expect(view.enabled).toBe(true);
    expect(view.state).toBe("watching");
    expect(view.expiresAt).toBe(BASE - 10 * 60 * 1000);
    const stored = JSON.parse(readFileSync(ctx.file, "utf8"));
    expect(stored.accounts).toHaveLength(1);
    expect(stored.accounts[0].provider).toBe(PROVIDER);
    expect(stored.accounts[0].enabled).toBe(true);
    // A second account with no policy still reads as off.
    const other = await ctx.hosting.viewOf("other", "other");
    expect(other.enabled).toBe(false);
    expect(other.state).toBe("off");
  } finally {
    await cleanup(ctx);
  }
});

test("enable resolves the recorded exit and keeps credentials out of the ledger meta", async () => {
  const proxyRecord = {
    id: "px-1",
    name: "HK · 01",
    region: "HK",
    type: "http",
    server: "http://127.0.0.1:8080",
    username: "secret-user",
    password: "secret-pass",
  };
  const ctx = await setup({
    lastLogin: { at: "2026-11-08T10:00:00.000Z", proxyId: "px-1" },
    proxyRecord,
  });
  try {
    await ctx.hosting.enable(PROVIDER, KEY);
    await ctx.hosting.runNow(PROVIDER, KEY);
    await ctx.hosting.whenIdle();
    expect(ctx.signIn.calls).toHaveLength(1);
    const call = ctx.signIn.calls[0];
    expect(call.silent).toBe(true);
    expect(call.account).toEqual({ key: KEY });
    expect(call.proxy).toBe(proxyRecord);
    expect(call.proxyMeta).toEqual({ id: "px-1", name: "HK · 01", region: "HK", type: "http" });
    expect(JSON.stringify(call.proxyMeta)).not.toContain("secret");
  } finally {
    await cleanup(ctx);
  }
});

test("a renewal replays the method the ledger says the account signed in through", async () => {
  // On a multi-method plugin the default pick is the first browser method;
  // the ledger's own record is what keeps the renewal on the same one.
  const ctx = await setup({ ledgerMethod: "ZCode EU (browser)" });
  try {
    await ctx.hosting.enable(PROVIDER, KEY);
    await ctx.hosting.runNow(PROVIDER, KEY);
    await ctx.hosting.whenIdle();
    expect(ctx.signIn.calls[0].methodLabel).toBe("ZCode EU (browser)");
  } finally {
    await cleanup(ctx);
  }
});

test("a renewal with no recorded method asks for the default pick", async () => {
  const ctx = await setup();
  try {
    await ctx.hosting.enable(PROVIDER, KEY);
    await ctx.hosting.runNow(PROVIDER, KEY);
    await ctx.hosting.whenIdle();
    expect(ctx.signIn.calls[0].methodLabel).toBeNull();
  } finally {
    await cleanup(ctx);
  }
});

test("a direct login stays a direct renewal", async () => {
  const ctx = await setup({ lastLogin: { at: "2026-11-08T10:00:00.000Z", proxyId: null } });
  try {
    await ctx.hosting.enable(PROVIDER, KEY);
    await ctx.hosting.runNow(PROVIDER, KEY);
    await ctx.hosting.whenIdle();
    expect(ctx.signIn.calls[0].proxy).toBeNull();
    expect(ctx.signIn.calls[0].proxyMeta).toBeNull();
  } finally {
    await cleanup(ctx);
  }
});

// The account's current exit (the `exit` the detail dialog writes) drives
// hosting; the login exit is only the fallback when no current exit is set.
test("the ledger's current exit wins over the last login exit", async () => {
  const proxyA = {
    id: "px-a",
    name: "Exit A",
    region: "HK",
    type: "http",
    server: "http://127.0.0.1:8080",
  };
  // Only A exists in the proxy list; B is deliberately gone. If hosting fell
  // back to lastLogin it would refuse with exit_missing instead of reaching A.
  const ctx = await setup({
    currentExit: {
      at: "2026-11-08T11:00:00.000Z",
      proxyId: "px-a",
      proxyName: "Exit A",
      region: "HK",
      type: "http",
    },
    lastLogin: { at: "2026-11-08T10:00:00.000Z", proxyId: "px-b" },
    proxyRecord: proxyA,
  });
  try {
    const view = await ctx.hosting.enable(PROVIDER, KEY);
    expect(view.enabled).toBe(true);
    await ctx.hosting.runNow(PROVIDER, KEY);
    await ctx.hosting.whenIdle();
    expect(ctx.signIn.calls).toHaveLength(1);
    expect(ctx.signIn.calls[0].proxy).toBe(proxyA);
    expect(ctx.signIn.calls[0].proxyMeta).toEqual({
      id: "px-a",
      name: "Exit A",
      region: "HK",
      type: "http",
    });
  } finally {
    await cleanup(ctx);
  }
});

test("with no current exit the last login exit is still used", async () => {
  const proxyB = {
    id: "px-b",
    name: "Exit B",
    region: "US",
    type: "socks5",
    server: "socks5://127.0.0.1:1080",
  };
  const ctx = await setup({
    currentExit: null,
    lastLogin: { at: "2026-11-08T10:00:00.000Z", proxyId: "px-b" },
    proxyRecord: proxyB,
  });
  try {
    await ctx.hosting.enable(PROVIDER, KEY);
    await ctx.hosting.runNow(PROVIDER, KEY);
    await ctx.hosting.whenIdle();
    expect(ctx.signIn.calls[0].proxy).toBe(proxyB);
    expect(ctx.signIn.calls[0].proxyMeta).toEqual({
      id: "px-b",
      name: "Exit B",
      region: "US",
      type: "socks5",
    });
  } finally {
    await cleanup(ctx);
  }
});

test("disable turns the policy off and keeps the history", async () => {
  const ctx = await setup();
  try {
    await ctx.hosting.enable(PROVIDER, KEY);
    await ctx.hosting.runNow(PROVIDER, KEY);
    await ctx.hosting.whenIdle();
    const view = await ctx.hosting.disable(PROVIDER, KEY);
    expect(view.enabled).toBe(false);
    expect(view.state).toBe("off");
    expect(view.history).toHaveLength(1);
    const stored = JSON.parse(readFileSync(ctx.file, "utf8"));
    expect(stored.accounts[0].enabled).toBe(false);
  } finally {
    await cleanup(ctx);
  }
});

test("runNow refuses an account that was never enabled", async () => {
  const ctx = await setup();
  try {
    await expect(ctx.hosting.runNow(PROVIDER, KEY)).rejects.toMatchObject({
      code: "not_enabled",
      status: 409,
    });
    expect(ctx.signIn.calls).toEqual([]);
  } finally {
    await cleanup(ctx);
  }
});

test("a successful renewal clears the failure streak and records ok", async () => {
  const ctx = await setup();
  try {
    await ctx.hosting.enable(PROVIDER, KEY);
    await ctx.hosting.runNow(PROVIDER, KEY);
    await ctx.hosting.whenIdle();
    const view = await ctx.hosting.viewOf(PROVIDER, KEY);
    expect(view.lastOutcome).toBe("ok");
    expect(view.failStreak).toBe(0);
    expect(view.nextDueAt).toBeNull();
    expect(view.history[0].outcome).toBe("ok");
    expect(view.state).toBe("watching");
  } finally {
    await cleanup(ctx);
  }
});

test("a renewal that needs a person switches hosting off and says why", async () => {
  const ctx = await setup({
    signIn: fakeSignIn({ state: "error", error: { code: "not_hostable", message: "needs a code" } }),
  });
  try {
    await ctx.hosting.enable(PROVIDER, KEY);
    await ctx.hosting.runNow(PROVIDER, KEY);
    await ctx.hosting.whenIdle();
    const view = await ctx.hosting.viewOf(PROVIDER, KEY);
    expect(view.enabled).toBe(false);
    expect(view.state).toBe("paused");
    expect(view.pausedReason).toBe("not_hostable");
    expect(view.lastOutcome).toBe("error");
  } finally {
    await cleanup(ctx);
  }
});

test("an identity mismatch pauses hosting instead of retrying", async () => {
  const ctx = await setup({
    signIn: fakeSignIn({
      state: "error",
      error: { code: "identity_mismatch", message: "different account" },
    }),
  });
  try {
    await ctx.hosting.enable(PROVIDER, KEY);
    await ctx.hosting.runNow(PROVIDER, KEY);
    await ctx.hosting.whenIdle();
    const view = await ctx.hosting.viewOf(PROVIDER, KEY);
    expect(view.enabled).toBe(false);
    expect(view.pausedReason).toBe("identity_mismatch");
  } finally {
    await cleanup(ctx);
  }
});

test("a transient failure while the credential is still valid keeps hosting on", async () => {
  // A month-long credential must not be abandoned because a proxy hiccuped
  // twice on day five: the window is days wide, so it keeps retrying.
  const ctx = await setup({
    expiresAt: BASE + 30 * DAY,
    signIn: fakeSignIn({ state: "error", error: { code: "network", message: "boom" } }),
    backoffBaseMs: 1000,
    maxFailures: 2,
  });
  try {
    await ctx.hosting.enable(PROVIDER, KEY);
    await ctx.hosting.runNow(PROVIDER, KEY);
    await ctx.hosting.whenIdle();
    await ctx.hosting.runNow(PROVIDER, KEY);
    await ctx.hosting.whenIdle();
    const view = await ctx.hosting.viewOf(PROVIDER, KEY);
    expect(view.enabled).toBe(true);
    expect(view.pausedReason).toBeNull();
    expect(view.failStreak).toBe(2);
    expect(view.nextDueAt).toBe(BASE + 2000);
  } finally {
    await cleanup(ctx);
  }
});

test("a transient failure after the credential expired backs off, and the second one pauses", async () => {
  const ctx = await setup({
    signIn: fakeSignIn({ state: "error", error: { code: "network", message: "boom" } }),
    backoffBaseMs: 1000,
    maxFailures: 2,
  });
  try {
    await ctx.hosting.enable(PROVIDER, KEY);
    await ctx.hosting.runNow(PROVIDER, KEY);
    await ctx.hosting.whenIdle();
    let view = await ctx.hosting.viewOf(PROVIDER, KEY);
    expect(view.enabled).toBe(true);
    expect(view.failStreak).toBe(1);
    expect(view.nextDueAt).toBe(BASE + 1000);
    await ctx.hosting.runNow(PROVIDER, KEY);
    await ctx.hosting.whenIdle();
    view = await ctx.hosting.viewOf(PROVIDER, KEY);
    expect(view.enabled).toBe(false);
    expect(view.pausedReason).toBe("network");
    expect(view.failStreak).toBe(2);
  } finally {
    await cleanup(ctx);
  }
});

test("a cancelled renewal is not counted as a failure", async () => {
  const ctx = await setup({ signIn: fakeSignIn({ state: "cancelled" }) });
  try {
    await ctx.hosting.enable(PROVIDER, KEY);
    await ctx.hosting.runNow(PROVIDER, KEY);
    await ctx.hosting.whenIdle();
    const view = await ctx.hosting.viewOf(PROVIDER, KEY);
    expect(view.enabled).toBe(true);
    expect(view.lastOutcome).toBe("cancelled");
    expect(view.failStreak).toBe(0);
    expect(view.nextDueAt).toBeNull();
  } finally {
    await cleanup(ctx);
  }
});

test("tick does nothing while the credential is still valid", async () => {
  const ctx = await setup({ expiresAt: BASE + 60 * 60 * 1000 });
  try {
    await ctx.hosting.enable(PROVIDER, KEY);
    const result = await ctx.hosting.tick();
    expect(result.ran).toBe(false);
    expect(ctx.signIn.calls).toEqual([]);
  } finally {
    await cleanup(ctx);
  }
});

test("tick does nothing while the credential is still valid", async () => {
  const ctx = await setup({ expiresAt: BASE + 60 * 60 * 1000 });
  try {
    await ctx.hosting.enable(PROVIDER, KEY);
    const result = await ctx.hosting.tick();
    expect(result.ran).toBe(false);
    expect(ctx.signIn.calls).toEqual([]);
  } finally {
    await cleanup(ctx);
  }
});

test("tick leaves a credential alone until it enters the renewal window", async () => {
  // Still valid, with more than the lead time left: nothing to do yet.
  const ctx = await setup({ expiresAt: BASE + HOSTING_LEAD_MS + 60 * 1000 });
  try {
    await ctx.hosting.enable(PROVIDER, KEY);
    const result = await ctx.hosting.tick();
    expect(result.ran).toBe(false);
    expect(ctx.signIn.calls).toEqual([]);
  } finally {
    await cleanup(ctx);
  }
});

// The whole point of hosting is a takeover, not a rescue: it must renew BEFORE
// expiry, so novadesk's own at-expiry refresh has nothing left to do.
test("tick takes over before the credential expires", async () => {
  const ctx = await setup({ expiresAt: BASE + HOSTING_LEAD_MS - 60 * 1000 });
  try {
    await ctx.hosting.enable(PROVIDER, KEY);
    const result = await ctx.hosting.tick();
    expect(result).toEqual({ ran: true, provider: PROVIDER, key: KEY });
    expect(ctx.signIn.calls).toHaveLength(1);
    expect(ctx.signIn.calls[0].silent).toBe(true);
  } finally {
    await cleanup(ctx);
  }
});

test("tick still renews a credential that is already expired", async () => {
  const ctx = await setup({ expiresAt: BASE - 1000 });
  try {
    await ctx.hosting.enable(PROVIDER, KEY);
    const result = await ctx.hosting.tick();
    expect(result).toEqual({ ran: true, provider: PROVIDER, key: KEY });
    expect(ctx.signIn.calls).toHaveLength(1);
    expect(ctx.signIn.calls[0].silent).toBe(true);
  } finally {
    await cleanup(ctx);
  }
});

test("tick never renews an account that was not enabled", async () => {
  const ctx = await setup({ expiresAt: BASE - 1000 });
  try {
    const result = await ctx.hosting.tick();
    expect(result.ran).toBe(false);
    expect(ctx.signIn.calls).toEqual([]);
  } finally {
    await cleanup(ctx);
  }
});

test("tick respects the minimum gap between attempts", async () => {
  const ctx = await setup({ expiresAt: BASE - 1000 });
  try {
    await ctx.hosting.enable(PROVIDER, KEY);
    await ctx.hosting.tick();
    // A second pass right after the first must not hammer the vendor.
    const again = await ctx.hosting.tick();
    expect(again.ran).toBe(false);
    expect(ctx.signIn.calls).toHaveLength(1);
    // Past the gap it may try again.
    const later = createRenewHosting({
      dataDir: ctx.dataDir,
      env: ctx.env,
      signIn: ctx.signIn,
      store: ctx.store,
      now: () => BASE + HOSTING_MIN_GAP_MS + 1000,
      readKeys: () => new Set([KEY]),
      readEntries: () => ({ [KEY]: { type: "oauth" } }),
      readExpiries: () => ({ [KEY]: BASE - 1000 }),
    });
    const third = await later.tick();
    expect(third.ran).toBe(true);
  } finally {
    await cleanup(ctx);
  }
});

// Taking over a short-lived credential means many legitimate renewals a day:
// a one-hour token needs about 24. A daily attempt ceiling would silently
// strangle exactly the accounts hosting exists for, so there is none -- the
// loop guards are the minimum gap, the backoff and the failure switch-off.
test("a healthy short-lived credential is not capped per day", async () => {
  const ctx = await setup({ expiresAt: BASE - 1000, minGapMs: 0 });
  try {
    await ctx.hosting.enable(PROVIDER, KEY);
    const stored = JSON.parse(readFileSync(ctx.file, "utf8"));
    stored.accounts[0].history = Array.from({ length: 24 }, (_, index) => ({
      at: BASE - (index + 1) * 60 * 60 * 1000,
      outcome: "ok",
      code: null,
      message: "",
    }));
    writeFileSync(ctx.file, JSON.stringify(stored));
    const fresh = createRenewHosting({
      dataDir: ctx.dataDir,
      env: ctx.env,
      signIn: ctx.signIn,
      store: ctx.store,
      now: () => BASE,
      minGapMs: 0,
      readKeys: () => new Set([KEY]),
      readEntries: () => ({ [KEY]: { type: "oauth" } }),
      readExpiries: () => ({ [KEY]: BASE - 1000 }),
    });
    const result = await fresh.tick();
    expect(result.ran).toBe(true);
    expect(ctx.signIn.calls).toHaveLength(1);
  } finally {
    await cleanup(ctx);
  }
});

test("tick stands down while an interactive sign-in is running", async () => {
  const busy = {
    status: () => ({ state: "waiting-login" }),
    startSignIn: async () => {},
    whenSettled: () => Promise.resolve(),
    cancel: async () => {},
  };
  const ctx = await setup({ expiresAt: BASE - 1000, signIn: busy });
  try {
    await ctx.hosting.enable(PROVIDER, KEY);
    const result = await ctx.hosting.tick();
    expect(result).toEqual({ ran: false, reason: "signin_busy" });
  } finally {
    await cleanup(ctx);
  }
});

test("a sign-in parked in waiting-code holds off renewal instead of failing it", async () => {
  // The real controller refuses a second start with `busy`. Before the fix
  // `waiting-code` read as settled, so hosting started anyway, collided, and
  // after two such "failures" switched the account's hosting off.
  const calls = [];
  const parked = {
    status: () => ({ state: "waiting-code", provider: "loomy", key: "loomy" }),
    startSignIn: async (input) => {
      calls.push(input);
      throw Object.assign(new Error("A sign-in is already in progress."), { code: "busy", status: 409 });
    },
    whenSettled: () => Promise.resolve(),
    cancel: async () => {},
  };
  const ctx = await setup({ expiresAt: BASE - 1000, signIn: parked });
  try {
    await ctx.hosting.enable(PROVIDER, KEY);
    for (let i = 0; i < 3; i += 1) {
      expect(await ctx.hosting.tick()).toEqual({ ran: false, reason: "signin_busy" });
    }
    await expect(ctx.hosting.runNow(PROVIDER, KEY)).rejects.toMatchObject({ code: "busy", status: 409 });
    expect(calls).toEqual([]);
    const { hosting } = await ctx.hosting.inspect(PROVIDER, KEY);
    expect(hosting.enabled).toBe(true);
    expect(hosting.failStreak).toBe(0);
  } finally {
    await cleanup(ctx);
  }
});

test("a malformed policy file leaves everything off", async () => {
  const ctx = await setup();
  try {
    mkdirSync(ctx.dataDir, { recursive: true });
    writeFileSync(ctx.file, "{ this is not json");
    const fresh = createRenewHosting({
      dataDir: ctx.dataDir,
      env: ctx.env,
      signIn: ctx.signIn,
      store: ctx.store,
      now: () => BASE,
      readKeys: () => new Set([KEY]),
      readEntries: () => ({ [KEY]: { type: "oauth" } }),
      readExpiries: () => ({ [KEY]: BASE - 1000 }),
    });
    const snapshot = await fresh.snapshot();
    expect(snapshot.accounts).toEqual([]);
    const result = await fresh.tick();
    expect(result.ran).toBe(false);
    expect(ctx.signIn.calls).toEqual([]);
  } finally {
    await cleanup(ctx);
  }
});

test("a policy entry with unknown fields is normalized, not trusted", async () => {
  const ctx = await setup();
  try {
    mkdirSync(ctx.dataDir, { recursive: true });
    writeFileSync(
      ctx.file,
      JSON.stringify({
        version: 1,
        accounts: [
          {
            provider: PROVIDER,
            key: KEY,
            enabled: true,
            failStreak: "not-a-number",
            lastOutcome: "weird",
            history: "nope",
            evil: { nested: true },
          },
        ],
      }),
    );
    const fresh = createRenewHosting({
      dataDir: ctx.dataDir,
      env: ctx.env,
      signIn: ctx.signIn,
      store: ctx.store,
      now: () => BASE,
      readKeys: () => new Set([KEY]),
      readEntries: () => ({ [KEY]: { type: "oauth" } }),
      readExpiries: () => ({ [KEY]: BASE + 60 * 60 * 1000 }),
    });
    const view = await fresh.viewOf(PROVIDER, KEY);
    expect(view.enabled).toBe(true);
    expect(view.failStreak).toBe(0);
    expect(view.lastOutcome).toBeNull();
    expect(view.history).toEqual([]);
    expect(view.evil).toBeUndefined();
  } finally {
    await cleanup(ctx);
  }
});

test("RenewHostingError carries a code and an HTTP status", () => {
  const error = new RenewHostingError("busy", "wait", 409);
  expect(error.code).toBe("busy");
  expect(error.status).toBe(409);
  expect(error.name).toBe("RenewHostingError");
});

const DAY = 24 * 60 * 60 * 1000;

test("the lead scales with the credential lifetime", () => {
  // Unknown lifetime: the floor, until a renewal teaches hosting otherwise.
  expect(leadForLifetime(null)).toBe(HOSTING_LEAD_MS);
  expect(leadForLifetime(0)).toBe(HOSTING_LEAD_MS);
  // An hourly token: fifteen minutes, never so early that it renews again at once.
  expect(leadForLifetime(60 * 60 * 1000)).toBe(HOSTING_LEAD_MS);
  // A daily token: five percent of its life, about 72 minutes.
  expect(leadForLifetime(DAY)).toBe(0.05 * DAY);
  // Just under the long-lived threshold: still proportional, never past 12 hours.
  expect(leadForLifetime(9 * DAY)).toBe(0.05 * 9 * DAY);
  expect(leadForLifetime(9.9 * DAY)).toBe(9.9 * DAY * 0.05);
  expect(leadForLifetime(9.9 * DAY)).toBeLessThanOrEqual(HOSTING_LEAD_MAX_MS);
  // A fortnight or a month: five days, so a failure can be retried for days.
  expect(leadForLifetime(HOSTING_LONG_LIFETIME_MS)).toBe(HOSTING_LONG_LEAD_MS);
  expect(leadForLifetime(15 * DAY)).toBe(5 * DAY);
  expect(leadForLifetime(30 * DAY)).toBe(5 * DAY);
});

test("a month-long credential enters its window five days before expiry", async () => {
  // Issued 26 days ago, expires in 4: a thirty-day credential inside its window.
  const ctx = await setup({
    expiresAt: BASE + 4 * DAY,
    signedInAt: new Date(BASE - 26 * DAY).toISOString(),
  });
  try {
    await ctx.hosting.enable(PROVIDER, KEY);
    const result = await ctx.hosting.tick();
    expect(result).toEqual({ ran: true, provider: PROVIDER, key: KEY });
    expect(ctx.signIn.calls).toHaveLength(1);
  } finally {
    await cleanup(ctx);
  }
});

test("a month-long credential with six days left is left alone", async () => {
  const ctx = await setup({
    expiresAt: BASE + 6 * DAY,
    signedInAt: new Date(BASE - 24 * DAY).toISOString(),
  });
  try {
    await ctx.hosting.enable(PROVIDER, KEY);
    const result = await ctx.hosting.tick();
    expect(result.ran).toBe(false);
    expect(ctx.signIn.calls).toEqual([]);
  } finally {
    await cleanup(ctx);
  }
});

test("an identity check and a renewal never share one browser profile", async () => {
  const ctx = await setup({ identityCheck: { status: () => ({ browserOpen: true }) } });
  try {
    await ctx.hosting.enable(PROVIDER, KEY);
    const result = await ctx.hosting.tick();
    expect(result).toEqual({ ran: false, reason: "check_busy" });
    expect(ctx.signIn.calls).toEqual([]);
  } finally {
    await cleanup(ctx);
  }
});

test("a successful renewal learns the lifetime for the next schedule", async () => {
  let expiresAt = BASE - 1000;
  const signIn = fakeSignIn({ onStart: () => { expiresAt = BASE + 30 * DAY; } });
  const ctx = await setup({ signIn, readExpiries: () => ({ [KEY]: expiresAt }) });
  try {
    await ctx.hosting.enable(PROVIDER, KEY);
    const result = await ctx.hosting.tick();
    expect(result.ran).toBe(true);
    const saved = JSON.parse(readFileSync(ctx.file, "utf8"));
    expect(saved.accounts[0].lifetimeMs).toBe(30 * DAY);
    // And the next pass stands down: the fresh credential is a month away.
    const again = await ctx.hosting.tick();
    expect(again.ran).toBe(false);
    expect(ctx.signIn.calls).toHaveLength(1);
  } finally {
    await cleanup(ctx);
  }
});

test("eligibility refuses built-in native accounts with not_hostable", async () => {
  const ctx = await setup({
    signedIn: false,
    readNativeKeys: () => new Set([KEY]),
  });
  try {
    await expect(ctx.hosting.enable(PROVIDER, KEY)).rejects.toMatchObject({
      code: "not_hostable",
      status: 409,
    });
  } finally {
    await cleanup(ctx);
  }
});

test("concurrent runNow calls only start one renewal and reject the second with busy", async () => {
  let state = "idle";
  let resolveSignIn;
  let markStarted;
  const started = new Promise((resolve) => {
    markStarted = resolve;
  });
  const ctx = await setup({
    signIn: {
      calls: [],
      status: () => ({ state }),
      startSignIn(input) {
        this.calls.push(input);
        state = "waiting-login";
        markStarted();
        return new Promise((resolve) => {
          resolveSignIn = () => {
            state = "done";
            resolve();
          };
        });
      },
      whenSettled: () => Promise.resolve(),
      cancel: async () => {
        state = "cancelled";
      },
    },
  });
  try {
    await ctx.hosting.enable(PROVIDER, KEY);
    const first = ctx.hosting.runNow(PROVIDER, KEY);
    const second = ctx.hosting.runNow(PROVIDER, KEY);
    const settled = Promise.allSettled([first, second]);
    await started;
    resolveSignIn?.();
    const [r1, r2] = await settled;
    expect(r1.status).toBe("fulfilled");
    expect(r2.status).toBe("rejected");
    expect(r2.reason).toMatchObject({ code: "busy", status: 409 });
    expect(ctx.signIn.calls).toHaveLength(1);
  } finally {
    await cleanup(ctx);
  }
});

test("tick automatically pauses enabled hosting when the account is no longer signed in", async () => {
  let signedIn = true;
  const ctx = await setup({
    expiresAt: BASE - 1000,
    readKeys: () => new Set(signedIn ? [KEY] : []),
    readExpiries: () => (signedIn ? { [KEY]: BASE - 1000 } : {}),
  });
  try {
    await ctx.hosting.enable(PROVIDER, KEY);
    signedIn = false;
    const result = await ctx.hosting.tick();
    expect(result).toEqual({ ran: false });
    const view = await ctx.hosting.viewOf(PROVIDER, KEY);
    expect(view.enabled).toBe(false);
    expect(view.state).toBe("paused");
    expect(view.pausedReason).toBe("signed_out");
  } finally {
    await cleanup(ctx);
  }
});

test("removeAccount deletes the persisted hosting policy cleanly", async () => {
  const ctx = await setup();
  try {
    await ctx.hosting.enable(PROVIDER, KEY);
    expect((await ctx.hosting.viewOf(PROVIDER, KEY)).enabled).toBe(true);
    const removed = await ctx.hosting.removeAccount(PROVIDER, KEY);
    expect(removed).toEqual({ removed: true });
    expect((await ctx.hosting.viewOf(PROVIDER, KEY)).enabled).toBe(false);
  } finally {
    await cleanup(ctx);
  }
});

test("hosted renewal follows live providers.json exit changes (stored node, external custom URL, direct, inherit, corrupt) without leaking credentials", async () => {
  const nodeA = {
    id: "px-a",
    name: "Node A",
    region: "HK",
    type: "http",
    host: "198.51.100.1",
    port: 8080,
    username: "userA",
    password: "passASecret",
  };
  const nodeB = {
    id: "px-b",
    name: "Node B",
    region: "SG",
    type: "http",
    host: "198.51.100.2",
    port: 8081,
    username: "userB",
    password: "passBSecret",
  };
  const store = {
    async list() {
      return [nodeA, nodeB];
    },
    async get(id) {
      return id === nodeA.id ? nodeA : id === nodeB.id ? nodeB : null;
    },
  };
  const ctx = await setup({
    currentExit: { at: "2026-11-08T10:00:00.000Z", proxyId: nodeA.id, proxyName: "Node A", region: "HK", type: "http" },
    lastLogin: { at: "2026-11-08T10:00:00.000Z", proxyId: nodeA.id, proxyName: "Node A", region: "HK", type: "http" },
    store,
  });
  const providersPath = join(ctx.env.NOVADESK_CONFIG_DIR, "providers.json");
  const writeProviders = (wb) => {
    mkdirSync(ctx.env.NOVADESK_CONFIG_DIR, { recursive: true });
    writeFileSync(providersPath, `${JSON.stringify({ providers: [{ id: PROVIDER, ...wb }] }, null, 2)}\n`, "utf8");
  };
  let expectedRuns = 0;
  const runAndWait = async () => {
    expectedRuns += 1;
    await ctx.hosting.runNow(PROVIDER, KEY);
    await ctx.hosting.whenIdle();
    const disk = JSON.parse(readFileSync(ctx.file, "utf8"));
    expect(disk?.accounts?.[0]?.history?.length ?? 0).toBe(expectedRuns);
  };

  try {
    // 1. novadesk switches account from Node A to Node B -> runNow uses Node B (ignoring stale ledger exit).
    writeProviders({
      proxy: "",
      accountProxies: { "acct-1": "http://userB:passBSecret@198.51.100.2:8081" },
    });
    await ctx.hosting.enable(PROVIDER, KEY);
    await runAndWait();
    expect(ctx.signIn.calls.at(-1).proxy).toBe(nodeB);
    expect(ctx.signIn.calls.at(-1).proxyMeta).toEqual({
      id: "px-b",
      name: "Node B",
      region: "SG",
      type: "http",
    });

    // 2. novadesk switches account to an external custom URL with credentials ->
    //    runNow passes parsed full proxy object, but sanitized proxyMeta has zero credentials/URL.
    writeProviders({
      proxy: "",
      accountProxies: { "acct-1": "http://extUser:extSuperPass@203.0.113.77:8888" },
    });
    await runAndWait();
    const extCall = ctx.signIn.calls.at(-1);
    expect(extCall.proxy).toEqual({
      type: "http",
      host: "203.0.113.77",
      port: 8888,
      username: "extUser",
      password: "extSuperPass",
      server: "http://203.0.113.77:8888",
    });
    expect(extCall.proxyMeta).toEqual({ id: null, name: "", region: "", type: "http" });
    const hostingDisk = readFileSync(ctx.file, "utf8");
    const accountDisk = readFileSync(join(ctx.dir, "account.json"), "utf8");
    expect(hostingDisk).not.toContain("extUser");
    expect(hostingDisk).not.toContain("extSuperPass");
    expect(accountDisk).not.toContain("extUser");
    expect(accountDisk).not.toContain("extSuperPass");

    // 3. novadesk switches account to "direct" -> runNow runs direct (proxy: null).
    writeProviders({
      proxy: "http://provUser:provPass@198.51.100.30:3128",
      accountProxies: { "acct-1": "direct" },
    });
    await runAndWait();
    expect(ctx.signIn.calls.at(-1).proxy).toBeNull();
    expect(ctx.signIn.calls.at(-1).proxyMeta).toBeNull();

    // 4. novadesk switches account to inherit -> follows provider.proxy (external URL with creds).
    writeProviders({
      proxy: "http://provUser:provPass@198.51.100.30:3128",
      accountProxies: {},
    });
    await runAndWait();
    const inheritCall = ctx.signIn.calls.at(-1);
    expect(inheritCall.proxy).toEqual({
      type: "http",
      host: "198.51.100.30",
      port: 3128,
      username: "provUser",
      password: "provPass",
      server: "http://198.51.100.30:3128",
    });
    expect(inheritCall.proxyMeta).toEqual({ id: null, name: "", region: "", type: "http" });
    expect(readFileSync(ctx.file, "utf8")).not.toContain("provPass");

    // 5. Corrupt providers.json -> refuses explicitly with providers_invalid, NEVER degrades to direct.
    writeFileSync(providersPath, "{ broken json", "utf8");
    const inspected = await ctx.hosting.inspect(PROVIDER, KEY);
    expect(inspected.eligible).toBe(false);
    expect(inspected.reason?.code).toBe("providers_invalid");
    await expect(ctx.hosting.runNow(PROVIDER, KEY)).rejects.toMatchObject({
      code: "providers_invalid",
      status: 409,
    });
  } finally {
    await cleanup(ctx);
  }
});

test("runNow rejects with 409 browser_open when the account's fingerprint browser is open", async () => {
  let open = true;
  const ctx = await setup({
    accountBrowser: {
      isOpen: (provider, key) => open && provider === PROVIDER && key === KEY,
    },
  });
  try {
    await ctx.hosting.enable(PROVIDER, KEY);
    await expect(ctx.hosting.runNow(PROVIDER, KEY)).rejects.toMatchObject({
      code: "browser_open",
      status: 409,
    });
    expect(ctx.signIn.calls).toHaveLength(0);

    // Once the browser closes, manual runNow proceeds normally.
    open = false;
    const started = await ctx.hosting.runNow(PROVIDER, KEY);
    expect(started.ok).toBe(true);
    await ctx.hosting.whenIdle();
    expect(ctx.signIn.calls).toHaveLength(1);
  } finally {
    await cleanup(ctx);
  }
});

test("tick skips a due account whose fingerprint browser is open without failing or blocking other due accounts", async () => {
  const KEY_A = "workbuddy";
  const KEY_B = "workbuddy#second";
  const tmp = mkdtempSync(join(tmpdir(), "cl-hosting-browser-skip-"));
  const dataDir = join(tmp, "data");
  const env = { NOVADESK_CLEAN_LOGIN_DATA: dataDir, NOVADESK_CONFIG_DIR: join(tmp, "config") };
  const signIn = fakeSignIn();
  const openAccounts = new Set([`${PROVIDER}\u0000${KEY_A}`]);
  let hosting;

  try {
    for (const [key, accountId, uid] of [
      [KEY_A, "acct-a", "u-a"],
      [KEY_B, "acct-b", "u-b"],
    ]) {
      const dir = accountDir(env, PROVIDER, key);
      await writeAccountMeta(dir, {
        version: 1,
        provider: PROVIDER,
        key,
        accountId,
        uid,
        signedInAt: "2026-11-08T10:00:00.000Z",
        lastLogin: { at: "2026-11-08T10:00:00.000Z", proxyId: null },
      });
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "identity.json"), JSON.stringify({ fingerprint: { os: "linux" } }));
    }

    const expiries = {
      [KEY_A]: BASE - 5 * 60 * 1000,
      [KEY_B]: BASE - 5 * 60 * 1000,
    };
    hosting = createRenewHosting({
      dataDir,
      env,
      signIn,
      store: { async get() { return null; } },
      accountBrowser: {
        isOpen: (provider, key) => openAccounts.has(`${provider}\u0000${key}`),
      },
      now: () => BASE,
      readKeys: () => new Set([KEY_A, KEY_B]),
      readEntries: () => ({ [KEY_A]: { type: "oauth" }, [KEY_B]: { type: "oauth" } }),
      readExpiries: () => ({ ...expiries }),
    });

    await hosting.enable(PROVIDER, KEY_A);
    await hosting.enable(PROVIDER, KEY_B);

    // First tick: KEY_A is first and due, but its browser is open -> skipped cleanly
    // so KEY_B still runs in the same pass.
    const first = await hosting.tick();
    expect(first).toEqual({ ran: true, provider: PROVIDER, key: KEY_B });
    expect(signIn.calls).toHaveLength(1);
    expect(signIn.calls[0].account).toEqual({ key: KEY_B });

    // KEY_A stayed watching with zero failures, zero history, and no pause.
    const viewA = await hosting.viewOf(PROVIDER, KEY_A);
    expect(viewA.enabled).toBe(true);
    expect(viewA.state).toBe("watching");
    expect(viewA.failStreak).toBe(0);
    expect(viewA.pausedReason).toBeNull();
    expect(viewA.lastOutcome).toBeNull();
    expect(viewA.history).toEqual([]);

    // Mark KEY_B renewed far in the future; second tick sees only KEY_A due
    // with browser still open -> skips cleanly without failing.
    expiries[KEY_B] = BASE + 24 * 60 * 60 * 1000;
    const second = await hosting.tick();
    expect(second).toEqual({ ran: false });
    expect(signIn.calls).toHaveLength(1);
    expect((await hosting.viewOf(PROVIDER, KEY_A)).failStreak).toBe(0);
    expect((await hosting.viewOf(PROVIDER, KEY_A)).enabled).toBe(true);

    // Once KEY_A's browser closes, the next tick renews KEY_A cleanly.
    openAccounts.delete(`${PROVIDER}\u0000${KEY_A}`);
    const third = await hosting.tick();
    expect(third).toEqual({ ran: true, provider: PROVIDER, key: KEY_A });
    expect(signIn.calls).toHaveLength(2);
    expect(signIn.calls[1].account).toEqual({ key: KEY_A });
  } finally {
    await hosting?.whenIdle();
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("createSignInFlow.activeAccount reports the active account while non-terminal and null when idle or terminal", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "cl-signin-active-account-"));
  const dataDir = join(tmp, "data");
  const env = { NOVADESK_CLEAN_LOGIN_DATA: dataDir, NOVADESK_CONFIG_DIR: join(tmp, "config") };
  const dir = accountDir(env, PROVIDER, KEY);

  try {
    await writeAccountMeta(dir, {
      version: 1,
      provider: PROVIDER,
      key: KEY,
      accountId: "acct-1",
      uid: "u-1",
      signedInAt: "2026-11-08T10:00:00.000Z",
    });
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "identity.json"), JSON.stringify({ fingerprint: { os: "linux" } }));

    let resolveCallback = null;
    let signalCallbackArmed = null;
    let callbackArmed = new Promise((resolve) => {
      signalCallbackArmed = resolve;
    });
    const resetCallbackLatch = () => {
      resolveCallback = null;
      callbackArmed = new Promise((resolve) => {
        signalCallbackArmed = resolve;
      });
    };
    const flow = createSignInFlow({
      env,
      loadProvider: async () => ({
        methods: [
          {
            label: "Browser",
            type: "oauth",
            authorize: async () => ({
              url: "https://example.test/login",
              instructions: "Sign in in the browser",
              callback: () =>
                new Promise((resolve) => {
                  resolveCallback = resolve;
                  signalCallbackArmed?.();
                }),
            }),
          },
        ],
      }),
      resolveExecutable: async () => "/fake/camoufox",
      launchBrowser: async () => ({ pid: 1234, close: async () => {} }),
      readKeys: () => new Set([KEY]),
      readEntries: () => ({}),
      client: { auth: { set: async () => ({}) } },
    });

    // Idle -> null.
    expect(flow.activeAccount()).toBeNull();

    // Non-terminal re-login bound to an existing account key -> { provider, key }.
    await flow.startSignIn({ provider: PROVIDER, account: { key: KEY } });
    expect(flow.status().state).toBe("waiting-login");
    expect(flow.activeAccount()).toEqual({ provider: PROVIDER, key: KEY });

    // Terminal after cancel -> null.
    await flow.cancel();
    expect(flow.status().state).toBe("cancelled");
    expect(flow.activeAccount()).toBeNull();

    // Re-run and let it complete to "done" -> null once terminal.
    resetCallbackLatch();
    await flow.startSignIn({ provider: PROVIDER, account: { key: KEY } });
    expect(flow.activeAccount()).toEqual({ provider: PROVIDER, key: KEY });
    await callbackArmed;
    resolveCallback?.({ type: "success", access: "tok", refresh: "ref", accountId: "acct-1", uid: "u-1" });
    await flow.whenSettled();
    expect(flow.status().state).toBe("done");
    expect(flow.activeAccount()).toBeNull();
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("cold-start concurrent load() callers wait on single-flight load and retry after transient read failure", async () => {
  const ctx = await setup();
  try {
    await ctx.hosting.enable(PROVIDER, KEY);

    // 1. Single-flight load: second concurrent caller must not see an empty Map
    // while readFile is still in flight.
    let releaseRead;
    let readCalls = 0;
    const readBlocked = new Promise((resolve) => {
      releaseRead = resolve;
    });
    const concurrentHosting = createRenewHosting({
      dataDir: ctx.dataDir,
      env: ctx.env,
      signIn: ctx.signIn,
      store: ctx.store,
      now: () => BASE,
      readKeys: () => new Set([KEY]),
      readEntries: () => ({ [KEY]: { type: "oauth" } }),
      readExpiries: () => ({ [KEY]: BASE + 60 * 60 * 1000 }),
      readFile: async (path, encoding) => {
        readCalls += 1;
        await readBlocked;
        return readFile(path, encoding);
      },
    });

    const p1 = concurrentHosting.snapshot();
    const p2 = concurrentHosting.viewOf(PROVIDER, KEY);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(readCalls).toBe(1);
    releaseRead();
    const [snap, view] = await Promise.all([p1, p2]);
    expect(snap.accounts).toHaveLength(1);
    expect(view.enabled).toBe(true);

    // 2. Transient read error clears loadPromise so a subsequent retry succeeds.
    let failNext = true;
    const retryHosting = createRenewHosting({
      dataDir: ctx.dataDir,
      env: ctx.env,
      signIn: ctx.signIn,
      store: ctx.store,
      now: () => BASE,
      readFile: async (path, encoding) => {
        if (failNext) {
          failNext = false;
          throw Object.assign(new Error("transient busy"), { code: "EBUSY" });
        }
        return readFile(path, encoding);
      },
    });
    await expect(retryHosting.snapshot()).rejects.toMatchObject({ code: "EBUSY" });
    const retried = await retryHosting.snapshot();
    expect(retried.accounts).toHaveLength(1);
    expect(retried.accounts[0].enabled).toBe(true);
  } finally {
    await cleanup(ctx);
  }
});

test("tick skips cleanly on transient/malformed plugin-auth.json without mass-pausing hosted accounts", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "cl-hosting-auth-transient-"));
  const dataDir = join(tmp, "data");
  const configDir = join(tmp, "config");
  const env = { NOVADESK_CLEAN_LOGIN_DATA: dataDir, NOVADESK_CONFIG_DIR: configDir };
  const dir = accountDir(env, PROVIDER, KEY);
  let hosting;
  try {
    await writeAccountMeta(dir, {
      version: 1,
      provider: PROVIDER,
      key: KEY,
      accountId: "acct-1",
      uid: "u-1",
      signedInAt: "2026-11-08T10:00:00.000Z",
      lastLogin: { at: "2026-11-08T10:00:00.000Z", proxyId: null },
    });
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "identity.json"), JSON.stringify({ fingerprint: { os: "linux" } }));
    mkdirSync(configDir, { recursive: true });
    const authPath = join(configDir, "plugin-auth.json");
    writeFileSync(
      authPath,
      JSON.stringify({ [KEY]: { type: "oauth", expires: BASE + 60 * 60 * 1000 } }),
    );

    // Use real default readKeysResult (no custom readKeys override).
    hosting = createRenewHosting({
      dataDir,
      env,
      signIn: fakeSignIn(),
      store: { async get() { return null; } },
      now: () => BASE,
    });
    await hosting.enable(PROVIDER, KEY);

    // Corrupt / partial JSON -> skip tick cleanly, keep enabled: true.
    writeFileSync(authPath, "{ partial write");
    const badJsonTick = await hosting.tick();
    expect(badJsonTick).toEqual({ ran: false, reason: "auth_invalid" });
    expect((await hosting.viewOf(PROVIDER, KEY)).enabled).toBe(true);
    expect((await hosting.viewOf(PROVIDER, KEY)).pausedReason).toBeNull();

    // Array JSON (P1-10) -> also rejected as auth_invalid, never treated as empty set.
    writeFileSync(authPath, "[]");
    const arrayJsonTick = await hosting.tick();
    expect(arrayJsonTick).toEqual({ ran: false, reason: "auth_invalid" });
    expect((await hosting.viewOf(PROVIDER, KEY)).enabled).toBe(true);

    // Legitimate empty object -> now pauses as signed_out.
    writeFileSync(authPath, "{}");
    const signedOutTick = await hosting.tick();
    expect(signedOutTick).toEqual({ ran: false });
    const pausedView = await hosting.viewOf(PROVIDER, KEY);
    expect(pausedView.enabled).toBe(false);
    expect(pausedView.pausedReason).toBe("signed_out");
  } finally {
    await hosting?.whenIdle();
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("removeAccount during an in-flight renewal prevents record() from resurrecting the deleted policy", async () => {
  let state = "idle";
  let resolveSettled;
  let markStarted;
  const started = new Promise((resolve) => {
    markStarted = resolve;
  });
  const settledGate = new Promise((resolve) => {
    resolveSettled = resolve;
  });

  const ctx = await setup({
    signIn: {
      calls: [],
      status: () => ({ state }),
      async startSignIn(input) {
        this.calls.push(input);
        state = "waiting-login";
        markStarted();
      },
      whenSettled: () => settledGate,
      async cancel() {
        state = "cancelled";
      },
    },
  });

  try {
    await ctx.hosting.enable(PROVIDER, KEY);
    await ctx.hosting.runNow(PROVIDER, KEY);
    await started;

    // Remove the account while the renewal is in flight.
    const removal = await ctx.hosting.removeAccount(PROVIDER, KEY);
    expect(removal).toEqual({ removed: true });
    expect((await ctx.hosting.snapshot()).accounts).toEqual([]);

    // Now let the in-flight renewal settle; record() must NOT resurrect the deleted policy.
    resolveSettled();
    await ctx.hosting.whenIdle();

    expect((await ctx.hosting.snapshot()).accounts).toEqual([]);
    expect((await ctx.hosting.viewOf(PROVIDER, KEY)).enabled).toBe(false);
    const disk = JSON.parse(readFileSync(ctx.file, "utf8"));
    expect(disk.accounts).toEqual([]);
  } finally {
    await cleanup(ctx);
  }
});

test("removeAccount followed by re-enable before stale perform settles does not let stale outcome overwrite new policy", async () => {
  let state = "idle";
  let resolveSettled;
  let markStarted;
  const started = new Promise((resolve) => {
    markStarted = resolve;
  });
  const settledGate = new Promise((resolve) => {
    resolveSettled = resolve;
  });

  const ctx = await setup({
    signIn: {
      calls: [],
      status: () => ({ state }),
      async startSignIn(input) {
        this.calls.push(input);
        state = "waiting-login";
        markStarted();
      },
      whenSettled: () => settledGate,
      async cancel() {
        state = "cancelled";
      },
    },
  });

  try {
    await ctx.hosting.enable(PROVIDER, KEY);
    await ctx.hosting.runNow(PROVIDER, KEY);
    await started;

    await ctx.hosting.removeAccount(PROVIDER, KEY);
    await ctx.hosting.enable(PROVIDER, KEY);

    resolveSettled();
    await ctx.hosting.whenIdle();

    const view = await ctx.hosting.viewOf(PROVIDER, KEY);
    expect(view.enabled).toBe(true);
    expect(view.lastOutcome).toBeNull();
    expect(view.history).toEqual([]);
  } finally {
    await cleanup(ctx);
  }
});

test("whenIdle waits for runNow and its disk save to complete before returning", async () => {
  let state = "idle";
  let resolveSettled;
  let markStarted;
  const started = new Promise((resolve) => {
    markStarted = resolve;
  });
  const settledGate = new Promise((resolve) => {
    resolveSettled = resolve;
  });

  const ctx = await setup({
    signIn: {
      calls: [],
      status: () => ({ state }),
      async startSignIn(input) {
        this.calls.push(input);
        state = "waiting-login";
        markStarted();
      },
      whenSettled: async () => {
        await settledGate;
        state = "done";
      },
      async cancel() {
        state = "cancelled";
      },
    },
  });

  try {
    await ctx.hosting.enable(PROVIDER, KEY);
    await ctx.hosting.runNow(PROVIDER, KEY);
    await started;

    let idleResolved = false;
    const idlePromise = ctx.hosting.whenIdle().then(() => {
      idleResolved = true;
    });

    await new Promise((resolve) => setTimeout(resolve, 15));
    expect(idleResolved).toBe(false);

    resolveSettled();
    await idlePromise;
    expect(idleResolved).toBe(true);
    expect(ctx.hosting.running()).toBeNull();

    const persisted = JSON.parse(readFileSync(ctx.file, "utf8"));
    expect(persisted.accounts).toHaveLength(1);
    expect(persisted.accounts[0].lastOutcome).toBe("ok");
    expect(persisted.accounts[0].history).toHaveLength(1);
    expect(persisted.accounts[0].history[0].outcome).toBe("ok");
  } finally {
    await cleanup(ctx);
  }
});
