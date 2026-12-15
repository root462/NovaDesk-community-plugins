import { expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  MarketInstallError,
  createMarketInstaller,
  marketPackageSet,
  packageName,
  readInstalledPackages,
} from "../lib/market-install.mjs";

test("packageName strips @latest and semver versions but keeps scopes intact", () => {
  expect(packageName("@novadesk-community/opencode-agnes-auth@latest")).toBe(
    "@novadesk-community/opencode-agnes-auth",
  );
  expect(packageName("@novadesk-community/opencode-agnes-auth@1.2.3")).toBe(
    "@novadesk-community/opencode-agnes-auth",
  );
  expect(packageName("@novadesk-community/opencode-agnes-auth")).toBe(
    "@novadesk-community/opencode-agnes-auth",
  );
  expect(packageName("plain-package@latest")).toBe("plain-package");
  expect(packageName("plain-package")).toBe("plain-package");
  expect(packageName("")).toBe("");
  expect(packageName(null)).toBe("");
});

test("readInstalledPackages parses plugins.json and returns a set of package names", () => {
  const dir = mkdtempSync(join(tmpdir(), "cl-inst-test-"));
  try {
    writeFileSync(
      join(dir, "plugins.json"),
      JSON.stringify({
        plugins: [
          { spec: "@novadesk-community/opencode-cursor-auth@latest" },
          { spec: "@roadkid/opencode-loomy-auth@1.0.0" },
        ],
      }),
    );
    const set = readInstalledPackages({ NOVADESK_CONFIG_DIR: dir });
    expect(set.has("@novadesk-community/opencode-cursor-auth")).toBe(true);
    expect(set.has("@roadkid/opencode-loomy-auth")).toBe(true);
    expect(set.has("@novadesk-community/opencode-agnes-auth")).toBe(false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("createMarketInstaller refuses packages outside the market allowlist", () => {
  const dataDir = mkdtempSync(join(tmpdir(), "cl-inst-data-"));
  try {
    const installer = createMarketInstaller({
      dataDir,
      allowedPackages: () => new Set(["@novadesk-community/opencode-agnes-auth"]),
      isInstalled: () => false,
    });
    expect(() => installer.start("malicious-package")).toThrow(/market/);
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test("createMarketInstaller short-circuits to done when package is already installed", () => {
  const dataDir = mkdtempSync(join(tmpdir(), "cl-inst-data-"));
  try {
    let spawned = false;
    const installer = createMarketInstaller({
      dataDir,
      allowedPackages: () => new Set(["@novadesk-community/opencode-agnes-auth"]),
      isInstalled: (name) => name === "@novadesk-community/opencode-agnes-auth",
      spawn: () => {
        spawned = true;
        return { unref: () => {}, pid: 1234 };
      },
    });
    const state = installer.start("@novadesk-community/opencode-agnes-auth");
    expect(state.state).toBe("done");
    expect(state.alreadyInstalled).toBe(true);
    expect(spawned).toBe(false);
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test("createMarketInstaller spawns novadesk plugin add detached and writes state", () => {
  const dataDir = mkdtempSync(join(tmpdir(), "cl-inst-data-"));
  try {
    const calls = [];
    const installer = createMarketInstaller({
      dataDir,
      cli: "novadesk.exe",
      allowedPackages: () => new Set(["@novadesk-community/opencode-agnes-auth"]),
      isInstalled: () => false,
      spawn: (cmd, args, options) => {
        calls.push({ cmd, args, options });
        return { unref: () => {}, pid: 4321 };
      },
    });
    const state = installer.start("@novadesk-community/opencode-agnes-auth@latest");
    expect(state.state).toBe("running");
    expect(state.package).toBe("@novadesk-community/opencode-agnes-auth");
    expect(state.pid).toBe(4321);
    expect(calls.length).toBe(1);
    expect(calls[0].cmd).toBe("novadesk.exe");
    // The spawn gets the spec as requested, pin and all; only the allowlist
    // check works on the normalized name.
    expect(calls[0].args).toEqual(["plugin", "add", "@novadesk-community/opencode-agnes-auth@latest"]);
    expect(calls[0].options.detached).toBe(true);

    // Reading while still running returns the running state
    const read = installer.read();
    expect(read.package).toBe("@novadesk-community/opencode-agnes-auth");
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test("createMarketInstaller transitions to done when package appears installed", () => {
  const dataDir = mkdtempSync(join(tmpdir(), "cl-inst-data-"));
  try {
    let installed = false;
    const installer = createMarketInstaller({
      dataDir,
      allowedPackages: () => new Set(["@novadesk-community/opencode-agnes-auth"]),
      isInstalled: () => installed,
      spawn: () => ({ unref: () => {}, pid: 4321 }),
    });
    installer.start("@novadesk-community/opencode-agnes-auth");
    installed = true;
    const updated = installer.read();
    expect(updated.state).toBe("done");
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test("createMarketInstaller passes the requested spec's version pin to spawn", () => {
  const dataDir = mkdtempSync(join(tmpdir(), "cl-inst-data-"));
  try {
    const calls = [];
    const installer = createMarketInstaller({
      dataDir,
      cli: "novadesk.exe",
      allowedPackages: () => new Set(["@novadesk-community/opencode-agnes-auth"]),
      isInstalled: () => false,
      spawn: (cmd, args) => {
        calls.push(args);
        return { unref: () => {}, pid: 1 };
      },
    });
    // The allowlist matches the normalized name; the child gets the pin.
    installer.start("@novadesk-community/opencode-agnes-auth@1.2.3");
    expect(calls[0]).toEqual(["plugin", "add", "@novadesk-community/opencode-agnes-auth@1.2.3"]);
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test("reading the install state never rewrites the state file", () => {
  const dataDir = mkdtempSync(join(tmpdir(), "cl-inst-data-"));
  try {
    const installer = createMarketInstaller({
      dataDir,
      allowedPackages: () => new Set(["@novadesk-community/opencode-agnes-auth"]),
      isInstalled: () => false,
      // The fake child is not a real process: the first read marks the stale
      // running job failed, deterministically on every platform.
      isAlive: () => false,
      spawn: () => ({ unref: () => {}, pid: 1 }),
    });
    installer.start("@novadesk-community/opencode-agnes-auth");
    const file = installer.stateFile;
    // Settle the state without a filesystem side effect: a stale running job
    // becomes failed on the first read, and every read after that must be a
    // pure read.
    const first = installer.read();
    expect(first.state).toBe("failed");
    const mtime = statSync(file).mtimeMs;
    for (let i = 0; i < 3; i += 1) installer.read();
    expect(statSync(file).mtimeMs).toBe(mtime);
    // A done/failed state reads back as-is, still without touching the file.
    writeFileSync(file, JSON.stringify({ package: "pkg", state: "done" }));
    const doneMtime = statSync(file).mtimeMs;
    expect(installer.read().state).toBe("done");
    expect(installer.read().state).toBe("done");
    expect(statSync(file).mtimeMs).toBe(doneMtime);
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test("createMarketInstaller refuses second install while one is running", () => {
  const dataDir = mkdtempSync(join(tmpdir(), "cl-inst-data-"));
  try {
    const installer = createMarketInstaller({
      dataDir,
      allowedPackages: () => new Set(["@novadesk-community/opencode-agnes-auth"]),
      isInstalled: () => false,
      isAlive: () => true,
      spawn: () => ({ unref: () => {}, pid: 4321 }),
    });
    installer.start("@novadesk-community/opencode-agnes-auth");
    expect(() => installer.start("@novadesk-community/opencode-agnes-auth")).toThrow(/already/);
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test("createMarketInstaller rejects starting package B while package A is running (409 busy)", () => {
  const dataDir = mkdtempSync(join(tmpdir(), "cl-inst-busy-"));
  try {
    let running = true;
    const spawned = [];
    const installer = createMarketInstaller({
      dataDir,
      allowedPackages: () =>
        new Set([
          "@novadesk-community/opencode-agnes-auth",
          "@novadesk-community/opencode-cursor-auth",
        ]),
      isInstalled: () => false,
      isAlive: () => running,
      spawn: (_cmd, args) => {
        spawned.push(args);
        return { unref: () => {}, pid: 4321 };
      },
    });
    const first = installer.start("@novadesk-community/opencode-agnes-auth");
    expect(first.state).toBe("running");

    let caught = null;
    try {
      installer.start("@novadesk-community/opencode-cursor-auth");
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(MarketInstallError);
    expect(caught.code).toBe("busy");
    expect(caught.status).toBe(409);
    expect(spawned).toHaveLength(1);
    expect(installer.read().package).toBe("@novadesk-community/opencode-agnes-auth");

    // Once package A exits, package B can be started cleanly.
    running = false;
    const second = installer.start("@novadesk-community/opencode-cursor-auth");
    expect(second.state).toBe("running");
    expect(second.package).toBe("@novadesk-community/opencode-cursor-auth");
    expect(spawned).toHaveLength(2);
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test("real spawn against a nonexistent binary never crashes the process and records a failed state", async () => {
  const dataDir = mkdtempSync(join(tmpdir(), "cl-inst-enoent-"));
  const uncaught = [];
  const onUncaught = (error) => uncaught.push(error);
  process.on("uncaughtException", onUncaught);
  try {
    const missingCli = join(dataDir, "nonexistent-dir", "novadesk-definitely-missing");
    const installer = createMarketInstaller({
      dataDir,
      cli: missingCli,
      allowedPackages: () => new Set(["@novadesk-community/opencode-agnes-auth"]),
      isInstalled: () => false,
    });

    installer.start("@novadesk-community/opencode-agnes-auth");

    let state = null;
    const deadline = Date.now() + 3000;
    while (Date.now() < deadline) {
      state = installer.read();
      if (state && state.state === "failed" && state.reason === "spawn_failed") break;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }

    expect(uncaught).toEqual([]);
    expect(state).not.toBeNull();
    expect(state.state).toBe("failed");
    expect(state.reason).toBe("spawn_failed");
    expect(state.pid).toBeNull();
    expect(typeof state.finishedAt).toBe("number");
    expect(state.finishedAt).toBeGreaterThan(0);
    expect(state.error).toMatch(/novadesk could not be started/i);
    expect(state.logTail).toMatch(/novadesk could not be started/i);
    expect(readFileSync(installer.logFile, "utf8")).toMatch(/novadesk could not be started/i);
  } finally {
    process.off("uncaughtException", onUncaught);
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test("async child spawn error upgrades an immediate exited read and never clobbers a newer run", () => {
  const dataDir = mkdtempSync(join(tmpdir(), "cl-inst-async-err-"));
  try {
    let tick = 1000;
    const children = [];
    const installer = createMarketInstaller({
      dataDir,
      now: () => (tick += 10),
      allowedPackages: () =>
        new Set([
          "@novadesk-community/opencode-agnes-auth",
          "@novadesk-community/opencode-cursor-auth",
        ]),
      isInstalled: () => false,
      isAlive: (pid) => pid === 9999,
      spawn: () => {
        const child = new EventEmitter();
        child.unref = () => {};
        child.pid = children.length === 0 ? undefined : 9999;
        children.push(child);
        return child;
      },
    });

    installer.start("@novadesk-community/opencode-agnes-auth");
    // Polling before the async error arrives sees pid=null and marks "exited".
    expect(installer.read()).toMatchObject({ state: "failed", reason: "exited" });

    // When the async ENOENT arrives, the same run upgrades cleanly to spawn_failed.
    children[0].emit("error", Object.assign(new Error("spawn novadesk ENOENT"), { code: "ENOENT" }));
    expect(installer.read()).toMatchObject({
      package: "@novadesk-community/opencode-agnes-auth",
      state: "failed",
      reason: "spawn_failed",
    });

    // Starting a newer install and receiving a late error from the second child
    // only affects that run; once done, a late error never clobbers done.
    installer.start("@novadesk-community/opencode-cursor-auth");
    writeFileSync(
      installer.stateFile,
      JSON.stringify({
        package: "@novadesk-community/opencode-cursor-auth",
        state: "done",
        startedAt: tick,
        finishedAt: tick,
        pid: null,
      }),
    );
    children[1].emit("error", new Error("late error"));
    expect(installer.read()).toMatchObject({
      package: "@novadesk-community/opencode-cursor-auth",
      state: "done",
    });
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test("synchronous spawn throw still surfaces MarketInstallError spawn_failed (500)", () => {
  const dataDir = mkdtempSync(join(tmpdir(), "cl-inst-sync-throw-"));
  try {
    const installer = createMarketInstaller({
      dataDir,
      allowedPackages: () => new Set(["@novadesk-community/opencode-agnes-auth"]),
      isInstalled: () => false,
      spawn: () => {
        throw new Error("EACCES");
      },
    });
    let caught = null;
    try {
      installer.start("@novadesk-community/opencode-agnes-auth");
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(MarketInstallError);
    expect(caught.code).toBe("spawn_failed");
    expect(caught.status).toBe(500);
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test("createMarketInstaller ignores boolean NOVADESK_CLI=1 when resolving default cli", () => {
  const dataDir = mkdtempSync(join(tmpdir(), "cl-inst-cli-flag-"));
  try {
    const cmds = [];
    const installer = createMarketInstaller({
      env: { NOVADESK_CLI: "1" },
      dataDir,
      allowedPackages: () => new Set(["@novadesk-community/opencode-agnes-auth"]),
      isInstalled: () => false,
      spawn: (cmd) => {
        cmds.push(cmd);
        return { unref: () => {}, pid: 4321 };
      },
    });
    installer.start("@novadesk-community/opencode-agnes-auth");
    expect(cmds).toHaveLength(1);
    expect(cmds[0]).not.toBe("1");
    expect(cmds[0]).toMatch(/novadesk(\.(?:com|exe))?$/i);
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});
