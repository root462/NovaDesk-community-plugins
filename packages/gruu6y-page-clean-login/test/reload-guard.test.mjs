import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  createReloadGuard,
  DEFAULT_RELOAD_TIMEOUT_MS,
  RELOAD_MARKER,
  RELOAD_MARKER_VALUE,
} from "../ui/reload-guard.js";

const root = join(import.meta.dir, "..");
const app = readFileSync(join(root, "ui", "app.js"), "utf8");

function fakeEnv(href, { history = true } = {}) {
  const location = {
    href,
    search: new URL(href).search,
    replaced: [],
    replace(url) {
      this.href = url;
      this.search = new URL(url).search;
      this.replaced.push(url);
    },
  };
  const fakeHistory = {
    state: null,
    replaced: [],
    replaceState(state, title, url) {
      this.state = state;
      this.replaced.push(url);
      // A real replaceState updates the visible location; mirror that so the
      // guard observes the marker as cleared.
      location.href = url;
      location.search = new URL(url).search;
    },
  };
  return { location, history: history ? fakeHistory : undefined };
}

// ---------- the wiring in app.js ----------

test("the UI wires the cross-document reload guard into the api error branch", () => {
  expect(app).toContain("createReloadGuard");
  expect(app).toContain("reloadGuard.reloadOnce()");
  expect(app).toContain("reloadGuard.clearMarker()");
  // The old unconditional reload is gone. Exactly one location.reload() call
  // remains: the manual retry button.
  expect((app.match(/location\.reload\(\)/g) || []).length).toBe(1);
  expect(app).toContain('byId("retry").addEventListener("click", () => location.reload())');
});

test("a suppressed reload falls through to the normal error path", () => {
  const apiBody = /async function api\([\s\S]*?\n\}/.exec(app)?.[0] || "";
  // Only an actually-started reload returns the never-resolving promise.
  expect(apiBody).toMatch(
    /if \(data\?\.reload && reloadGuard\.reloadOnce\(\)\) \{\s*return new Promise\(\(\) => \{\}\);/,
  );
  // When the guard refuses, execution continues to the throw that drives the
  // form error / service-failed display.
  expect(apiBody).toContain("throw error;");
});

// ---------- the guard's behaviour ----------

test("the first unauthorized reload navigates once and keeps theme/lang/hash", () => {
  const env = fakeEnv("http://127.0.0.1:3492/?theme=dark&lang=ja#providers=x");
  const guard = createReloadGuard(env);
  expect(guard.reloadOnce()).toBe(true);
  expect(env.location.replaced.length).toBe(1);
  const url = new URL(env.location.replaced[0]);
  expect(url.searchParams.get(RELOAD_MARKER)).toBe(RELOAD_MARKER_VALUE);
  // boot.js's theme and lang survive, and the provider hash is not clobbered.
  expect(url.searchParams.get("theme")).toBe("dark");
  expect(url.searchParams.get("lang")).toBe("ja");
  expect(url.hash).toBe("#providers=x");
});

test("a second unauthorized response in the same document does not navigate again", () => {
  const env = fakeEnv("http://127.0.0.1:3492/");
  const guard = createReloadGuard(env);
  expect(guard.reloadOnce()).toBe(true);
  expect(guard.reloadOnce()).toBe(false);
  expect(env.location.replaced.length).toBe(1);
});

test("a document already carrying the marker never auto-reloads (no storm)", () => {
  const env = fakeEnv(
    `http://127.0.0.1:3492/?theme=dark&${RELOAD_MARKER}=${RELOAD_MARKER_VALUE}`,
  );
  const guard = createReloadGuard(env);
  expect(guard.hasMarker()).toBe(true);
  // This is the second reload:true in the cross-document count. It must refuse
  // to navigate so app.js shows the error instead of reloading forever.
  expect(guard.reloadOnce()).toBe(false);
  expect(env.location.replaced.length).toBe(0);
});

test("a successful load clears the marker without touching theme/lang/hash", () => {
  const env = fakeEnv(
    `http://127.0.0.1:3492/?theme=dark&lang=ja&${RELOAD_MARKER}=${RELOAD_MARKER_VALUE}#providers=x`,
  );
  const guard = createReloadGuard(env);
  guard.clearMarker();
  expect(env.history.replaced.length).toBe(1);
  const url = new URL(env.history.replaced[0]);
  expect(url.searchParams.has(RELOAD_MARKER)).toBe(false);
  expect(url.searchParams.get("theme")).toBe("dark");
  expect(url.searchParams.get("lang")).toBe("ja");
  expect(url.hash).toBe("#providers=x");
  // After a successful load the next genuine expiry may reload once.
  expect(guard.reloadOnce()).toBe(true);
});

test("without history the marker survives but still suppresses the reload", () => {
  const env = fakeEnv(
    `http://127.0.0.1:3492/?${RELOAD_MARKER}=${RELOAD_MARKER_VALUE}`,
    { history: false },
  );
  const guard = createReloadGuard(env);
  expect(() => guard.clearMarker()).not.toThrow();
  expect(guard.reloadOnce()).toBe(false);
});

test("sandboxed location/history exceptions never crash and suppress further reload attempts", () => {
  const throwingLocation = {
    get search() {
      throw new Error("SecurityError: search blocked");
    },
    get href() {
      throw new Error("SecurityError: href blocked");
    },
    replace() {
      throw new Error("SecurityError: replace blocked");
    },
  };
  const throwingHistory = {
    get state() {
      throw new Error("SecurityError: state blocked");
    },
    replaceState() {
      throw new Error("SecurityError: replaceState blocked");
    },
  };

  let timedOutCalled = false;
  const guard = createReloadGuard({
    location: throwingLocation,
    history: throwingHistory,
    timeoutMs: 10,
    onTimeout: () => {
      timedOutCalled = true;
    },
  });
  expect(guard.hasMarker()).toBe(false);
  expect(() => guard.clearMarker()).not.toThrow();
  expect(guard.reloadOnce()).toBe(false);
  expect(guard.timedOut).toBe(false);
  expect(timedOutCalled).toBe(false);

  // Also test when location.href succeeds (valid URL) but location.replace throws.
  let replaceCalls = 0;
  const replaceThrowsEnv = {
    location: {
      href: "http://127.0.0.1:3492/",
      search: "",
      replace() {
        replaceCalls += 1;
        throw new Error("SecurityError: navigation blocked in sandbox");
      },
    },
    history: throwingHistory,
  };
  const guard2 = createReloadGuard({
    ...replaceThrowsEnv,
    timeoutMs: 10,
    onTimeout: () => {
      timedOutCalled = true;
    },
  });
  expect(guard2.reloadOnce()).toBe(false);
  // In-memory fallback suppression prevents a second attempt.
  expect(guard2.reloadOnce()).toBe(false);
  expect(replaceCalls).toBe(1);
  expect(timedOutCalled).toBe(false);
});

test("stalled reload triggers fallback timeout and sets timedOut = true", () => {
  const env = fakeEnv("http://127.0.0.1:3492/");
  const scheduled = [];
  const cleared = [];
  let unrefCalls = 0;
  let onTimeoutCalls = 0;

  const guard = createReloadGuard({
    ...env,
    setTimeoutImpl(fn, ms) {
      const handle = {
        id: scheduled.length + 1,
        fn,
        ms,
        unref() {
          unrefCalls += 1;
        },
      };
      scheduled.push(handle);
      return handle;
    },
    clearTimeoutImpl(handle) {
      cleared.push(handle);
    },
    onTimeout() {
      onTimeoutCalls += 1;
    },
  });

  expect(DEFAULT_RELOAD_TIMEOUT_MS).toBe(3000);
  expect(guard.timedOut).toBe(false);
  expect(guard.reloadOnce()).toBe(true);
  expect(scheduled).toHaveLength(1);
  expect(scheduled[0].ms).toBe(3000);
  expect(unrefCalls).toBe(1);
  expect(guard.timedOut).toBe(false);

  // Simulate the browser silently dropping location.replace so the timer fires.
  scheduled[0].fn();
  expect(guard.timedOut).toBe(true);
  expect(onTimeoutCalls).toBe(1);
  expect(cleared).toHaveLength(0);
});

test("clearMarker and dispose cancel the pending fallback timer", () => {
  const env = fakeEnv("http://127.0.0.1:3492/");
  const scheduled = [];
  const cleared = [];
  let onTimeoutCalls = 0;

  const guard = createReloadGuard({
    ...env,
    timeoutMs: 1500,
    setTimeoutImpl(fn, ms) {
      const handle = { id: scheduled.length + 1, fn, ms };
      scheduled.push(handle);
      return handle;
    },
    clearTimeoutImpl(handle) {
      cleared.push(handle);
    },
    onTimeout() {
      onTimeoutCalls += 1;
    },
  });

  expect(guard.reloadOnce()).toBe(true);
  expect(scheduled).toHaveLength(1);
  expect(scheduled[0].ms).toBe(1500);

  guard.clearMarker();
  expect(cleared).toEqual([scheduled[0]]);
  expect(guard.timedOut).toBe(false);
  expect(onTimeoutCalls).toBe(0);

  // Calling dispose again is a safe no-op.
  guard.dispose();
  expect(cleared).toHaveLength(1);

  // Verify dispose() directly cancels an active timer as well.
  const env2 = fakeEnv("http://127.0.0.1:3492/");
  const scheduled2 = [];
  const cleared2 = [];
  const guard2 = createReloadGuard({
    ...env2,
    setTimeoutImpl(fn, ms) {
      const handle = { fn, ms };
      scheduled2.push(handle);
      return handle;
    },
    clearTimeoutImpl(handle) {
      cleared2.push(handle);
    },
  });
  expect(guard2.reloadOnce()).toBe(true);
  guard2.dispose();
  expect(cleared2).toEqual([scheduled2[0]]);
});
