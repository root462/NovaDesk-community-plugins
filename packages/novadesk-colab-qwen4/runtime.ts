import path from "node:path";
import {
  listAllPersistedStates,
  readPersistedState,
  syncAdcFile,
  writePersistedState,
} from "./accounts.ts";
import {
  buildBootScriptRemoteCommand,
  checkLocalHealth,
  colabDriveMount,
  colabNewG4,
  colabSessions,
  colabSshExec,
  colabStop,
  colabUploadBootScript,
  hasLocalSessionEntry,
  isProcessAlive,
  isSsh429Error,
  killPidQuietly,
  parseBootEventLine,
  spawnLocalTunnel,
  type TunnelHandle,
} from "./colab.ts";
import { AsyncSemaphore, truncateText } from "./config.ts";
import { fetchAssignments, resolveColabOAuthClient } from "./oauth.ts";
import {
  HttpStatusError,
  OPTION_AUTO_EVICT_IDLE,
  OPTION_DRIVE_CACHE,
  PROVIDER_ID,
  type AccountIdentity,
  type AccountPaths,
  type BootEvent,
  type ColabAuth,
  type NovaDeskApi,
  type PersistedRuntimeState,
  type PluginConfig,
  type RuntimeLifecycleState,
} from "./types.ts";

export interface AccountRuntime {
  identity: AccountIdentity;
  paths: AccountPaths;
  state: RuntimeLifecycleState;
  activeStreams: number;
  lastActiveAt: number;
  startedAt: number | null;
  engine: string;
  slotReserved: boolean;
  hasRemoteVm: boolean;
  driveMounted: boolean;
  driveConsentUrl: string;
  bootStage: string;
  warmingUp: boolean;
  warmupStage: string;
  lastError: string;
  tunnel: TunnelHandle | null;
  idleTimer: ReturnType<typeof setTimeout> | null;
  bootPromise: Promise<void> | null;
  bootAbort: AbortController | null;
  warmupPromise: Promise<void> | null;
  warmupAbort: AbortController | null;
  stopPromise: Promise<{ ok: boolean; detail: string }> | null;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    timer.unref?.();
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason ?? new DOMException("Aborted", "AbortError"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function raceAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) {
    return Promise.reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (v) => {
        signal.removeEventListener("abort", onAbort);
        resolve(v);
      },
      (e) => {
        signal.removeEventListener("abort", onAbort);
        reject(e);
      },
    );
  });
}

export class RuntimeManager {
  private readonly cfg: PluginConfig;
  private readonly dataRoot: string;
  private readonly bootScriptPath: string;
  private readonly novadesk?: NovaDeskApi;
  private readonly log: (level: "info" | "warn" | "error", msg: string) => void;
  private readonly runtimes = new Map<string, AccountRuntime>();
  private readonly slotLock = new AsyncSemaphore(1);
  private readonly watchdogTimer: ReturnType<typeof setInterval>;

  constructor(opts: {
    cfg: PluginConfig;
    dataRoot: string;
    pluginDir: string;
    novadesk?: NovaDeskApi;
    log: (level: "info" | "warn" | "error", msg: string) => void;
  }) {
    this.cfg = opts.cfg;
    this.dataRoot = opts.dataRoot;
    this.bootScriptPath = path.join(opts.pluginDir, "boot_qwen4.py");
    this.novadesk = opts.novadesk;
    this.log = opts.log;

    this.reconcilePersistedStates();

    this.watchdogTimer = setInterval(() => {
      void this.runWatchdogSweep();
    }, 30_000);
    this.watchdogTimer.unref?.();

    const cleanupTunnels = () => {
      for (const rt of this.runtimes.values()) {
        rt.tunnel?.kill();
        if (rt.idleTimer) clearTimeout(rt.idleTimer);
      }
    };
    process.once("SIGTERM", cleanupTunnels);
    process.once("SIGINT", cleanupTunnels);
    process.once("beforeExit", cleanupTunnels);
  }

  private isOptionEnabled(key: string, fallback: boolean): boolean {
    if (!this.novadesk || typeof this.novadesk.option !== "function") return fallback;
    try {
      return this.novadesk.option(PROVIDER_ID, key);
    } catch {
      return fallback;
    }
  }

  private getOrCreate(identity: AccountIdentity, paths: AccountPaths): AccountRuntime {
    const existing = this.runtimes.get(identity.xdgSlug);
    if (existing) {
      existing.identity = identity;
      existing.paths = paths;
      return existing;
    }
    const persisted = readPersistedState(paths);
    const rt: AccountRuntime = {
      identity,
      paths,
      state: persisted?.active ? "running" : "idle",
      activeStreams: 0,
      lastActiveAt: persisted?.lastActiveAt || Date.now(),
      startedAt: persisted?.startedAt ?? null,
      engine: persisted?.engine || "",
      slotReserved: Boolean(persisted?.hasRemoteVm ?? persisted?.active),
      hasRemoteVm: Boolean(persisted?.hasRemoteVm ?? persisted?.active),
      driveMounted: Boolean(persisted?.driveMounted),
      driveConsentUrl: persisted?.driveConsentUrl || "",
      bootStage: persisted?.active ? "recovered" : "",
      warmingUp: false,
      warmupStage: persisted?.warmupStage === "done" ? "done" : "",
      lastError: persisted?.lastError || "",
      tunnel: null,
      idleTimer: null,
      bootPromise: null,
      bootAbort: null,
      warmupPromise: null,
      warmupAbort: null,
      stopPromise: null,
    };
    this.runtimes.set(identity.xdgSlug, rt);
    if (rt.state === "running") {
      this.armIdleTimer(rt);
    }
    return rt;
  }

  getSnapshot(identity: AccountIdentity, paths: AccountPaths): AccountRuntime {
    return this.getOrCreate(identity, paths);
  }

  private persist(rt: AccountRuntime): void {
    const active =
      rt.state === "booting" ||
      rt.state === "running" ||
      rt.state === "warming" ||
      rt.slotReserved ||
      rt.hasRemoteVm;
    const payload: PersistedRuntimeState = {
      xdgSlug: rt.identity.xdgSlug,
      sessionName: rt.identity.sessionName,
      localPort: rt.identity.localPort,
      email: rt.identity.email,
      state: rt.state,
      active,
      tunnelPid: rt.tunnel?.isAlive() ? rt.tunnel.pid : null,
      lastActiveAt: rt.lastActiveAt,
      startedAt: rt.startedAt,
      engine: rt.engine,
      hasRemoteVm: rt.hasRemoteVm,
      driveMounted: rt.driveMounted,
      driveConsentUrl: rt.driveConsentUrl,
      warmingUp: rt.warmingUp,
      warmupStage: rt.warmupStage,
      bootStage: rt.bootStage,
      lastError: rt.lastError,
      updatedAt: Date.now(),
    };
    try {
      writePersistedState(rt.paths, payload);
    } catch (e) {
      this.log("warn", `Failed to persist runtime state for ${rt.identity.xdgSlug}: ${String(e)}`);
    }
  }

  private clearIdleTimer(rt: AccountRuntime): void {
    if (rt.idleTimer) {
      clearTimeout(rt.idleTimer);
      rt.idleTimer = null;
    }
  }

  private armIdleTimer(rt: AccountRuntime): void {
    this.clearIdleTimer(rt);
    if (rt.activeStreams > 0 || rt.warmingUp || rt.bootPromise) return;
    if (rt.state !== "running" && !rt.tunnel && !rt.hasRemoteVm) return;

    const elapsed = Math.max(0, Date.now() - rt.lastActiveAt);
    const delayMs = Math.max(1000, this.cfg.idleTimeoutSec * 1000 - elapsed);

    rt.idleTimer = setTimeout(() => {
      rt.idleTimer = null;
      if (rt.activeStreams > 0 || rt.warmingUp || rt.bootPromise) return;
      if (rt.state !== "running" && !rt.tunnel && !rt.hasRemoteVm) return;
      const idleElapsed = Date.now() - rt.lastActiveAt;
      if (idleElapsed < this.cfg.idleTimeoutSec * 1000 - 500) {
        this.armIdleTimer(rt);
        return;
      }
      this.log(
        "info",
        `[${rt.identity.sessionName}] Idle for ${Math.round(idleElapsed / 1000)}s (0 active streams); releasing Colab G4.`,
      );
      void this.releaseAccount(rt.identity, rt.paths, "idle-timeout");
    }, delayMs);
    rt.idleTimer.unref?.();
  }

  private reconcilePersistedStates(): void {
    const entries = listAllPersistedStates(this.dataRoot);
    const now = Date.now();
    for (const { paths, state } of entries) {
      if (!state.active && !state.warmingUp && !state.tunnelPid) continue;
      const identity: AccountIdentity = {
        accountKey: PROVIDER_ID,
        xdgSlug: state.xdgSlug,
        localPort: state.localPort,
        sessionName: state.sessionName,
        email: state.email || state.xdgSlug,
        uid: "",
      };
      const rt = this.getOrCreate(identity, paths);
      // Clean up any leftover tunnel PID from a previous host if it wasn't terminated by StartTree.
      if (state.tunnelPid && isProcessAlive(state.tunnelPid)) {
        killPidQuietly(state.tunnelPid);
      }
      // A previous host's in-flight warmup/boot died with that host; treat session as recoverable or idle.
      rt.warmingUp = false;
      rt.state = state.active ? "running" : "idle";
      rt.lastActiveAt = state.lastActiveAt || state.updatedAt || now;
      this.persist(rt);
      if (rt.state === "running") {
        if (now - rt.lastActiveAt >= this.cfg.idleTimeoutSec * 1000) {
          this.log(
            "info",
            `[${rt.identity.sessionName}] Recovered expired idle session from previous host; stopping.`,
          );
          void this.releaseAccount(rt.identity, rt.paths, "recovered-idle-expired");
        } else {
          this.armIdleTimer(rt);
        }
      }
    }
  }

  private async runWatchdogSweep(): Promise<void> {
    const now = Date.now();
    const idleLimitMs = this.cfg.idleTimeoutSec * 1000;

    // 1. Check in-memory runtimes (including error-state runtimes that still hold a billing remote VM).
    for (const rt of this.runtimes.values()) {
      if (
        (rt.state === "running" || rt.hasRemoteVm) &&
        rt.activeStreams === 0 &&
        !rt.warmingUp &&
        !rt.bootPromise &&
        !rt.stopPromise
      ) {
        if (now - rt.lastActiveAt >= idleLimitMs) {
          this.log("info", `[${rt.identity.sessionName}] Watchdog releasing idle G4.`);
          void this.releaseAccount(rt.identity, rt.paths, "watchdog-idle");
        } else if (!rt.idleTimer) {
          this.armIdleTimer(rt);
        }
      }
    }

    // 2. Check on-disk persisted states not yet loaded into memory.
    for (const { paths, state } of listAllPersistedStates(this.dataRoot)) {
      if (!state.active || this.runtimes.has(state.xdgSlug)) continue;
      const lastAt = state.lastActiveAt || state.updatedAt || 0;
      if (now - lastAt >= idleLimitMs) {
        const identity: AccountIdentity = {
          accountKey: PROVIDER_ID,
          xdgSlug: state.xdgSlug,
          localPort: state.localPort,
          sessionName: state.sessionName,
          email: state.email || state.xdgSlug,
          uid: "",
        };
        this.log("info", `[${state.sessionName}] Watchdog cleaning orphaned on-disk session.`);
        void this.releaseAccount(identity, paths, "watchdog-orphaned");
      }
    }
  }

  /**
   * Reserves an active stream slot on this account and returns an idempotent release() callback.
   * Must be acquired BEFORE boot/fetch and released on stream EOF / cancel / error / abort.
   */
  acquireStream(
    identity: AccountIdentity,
    paths: AccountPaths,
  ): { runtime: AccountRuntime; release: () => void } {
    const rt = this.getOrCreate(identity, paths);
    this.clearIdleTimer(rt);
    rt.activeStreams++;
    rt.lastActiveAt = Date.now();

    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      rt.activeStreams = Math.max(0, rt.activeStreams - 1);
      rt.lastActiveAt = Date.now();
      this.persist(rt);
      if (rt.activeStreams === 0 && !rt.warmingUp && !rt.bootPromise && (rt.state === "running" || rt.tunnel || rt.hasRemoteVm)) {
        this.armIdleTimer(rt);
      }
    };

    return { runtime: rt, release };
  }

  private countActiveOtherAccounts(excludeSlug: string): number {
    const activeSlugs = new Set<string>();
    for (const [slug, rt] of this.runtimes.entries()) {
      if (slug === excludeSlug) continue;
      if (
        rt.state === "booting" ||
        rt.state === "running" ||
        rt.state === "warming" ||
        rt.slotReserved ||
        rt.hasRemoteVm
      ) {
        activeSlugs.add(slug);
      }
    }
    for (const { state } of listAllPersistedStates(this.dataRoot)) {
      if (state.xdgSlug === excludeSlug) continue;
      if (this.runtimes.has(state.xdgSlug)) continue;
      if (state.active || state.hasRemoteVm) activeSlugs.add(state.xdgSlug);
    }
    return activeSlugs.size;
  }

  private findEvictableIdleAccount(excludeSlug: string): AccountRuntime | null {
    let oldest: AccountRuntime | null = null;
    for (const [slug, rt] of this.runtimes.entries()) {
      if (slug === excludeSlug) continue;
      if (
        (rt.state === "running" || (rt.state === "error" && rt.hasRemoteVm)) &&
        rt.activeStreams === 0 &&
        !rt.warmingUp &&
        !rt.bootPromise &&
        !rt.stopPromise
      ) {
        if (!oldest || rt.lastActiveAt < oldest.lastActiveAt) {
          oldest = rt;
        }
      }
    }
    return oldest;
  }

  private async enforceMaxActiveG4(targetSlug: string, signal?: AbortSignal): Promise<void> {
    while (this.countActiveOtherAccounts(targetSlug) >= this.cfg.maxActiveG4) {
      const canEvict = this.isOptionEnabled(OPTION_AUTO_EVICT_IDLE, true);
      if (canEvict) {
        const victim = this.findEvictableIdleAccount(targetSlug);
        if (victim) {
          this.log(
            "info",
            `Reached maxActiveG4=${this.cfg.maxActiveG4}; evicting idle G4 account ${victim.identity.email || victim.identity.xdgSlug}.`,
          );
          await this.releaseAccount(victim.identity, victim.paths, "evicted-maxActiveG4", signal);
          continue;
        }
      }
      throw new HttpStatusError(
        503,
        `Max active Colab G4 limit (${this.cfg.maxActiveG4}) reached; all active G4 runtimes are currently busy. Wait for an active request to finish or click "Release G4 Now" on an account card.`,
        "max_active_g4_reached",
      );
    }
  }

  private async reserveSlot(
    rt: AccountRuntime,
    targetState: "booting" | "warming",
    stage: string,
    signal?: AbortSignal,
  ): Promise<void> {
    await this.slotLock.run(async () => {
      if (!rt.slotReserved && !rt.hasRemoteVm) {
        await this.enforceMaxActiveG4(rt.identity.xdgSlug, signal);
      }
      rt.slotReserved = true;
      rt.state = targetState;
      if (targetState === "booting") {
        rt.bootStage = stage;
      } else {
        rt.warmupStage = stage;
      }
      rt.lastError = "";
      this.persist(rt);
    }, signal);
  }

  private handleBootEventLine(rt: AccountRuntime, line: string, isWarmup: boolean): void {
    const ev: BootEvent | null = parseBootEventLine(line);
    if (!ev) return;
    const summary = ev.detail ? `${ev.stage}: ${truncateText(String(ev.detail), 80)}` : ev.stage;
    if (isWarmup) {
      rt.warmupStage = summary;
    } else {
      rt.bootStage = summary;
    }
    if (typeof ev.engine === "string" && ev.engine.trim()) {
      rt.engine = ev.engine.trim();
    }
    if (typeof ev.drive_mounted === "boolean") {
      rt.driveMounted = ev.drive_mounted;
    }
    this.log("info", `[${rt.identity.sessionName}] BOOT_EVENT ${summary}`);
    this.persist(rt);
  }

  private async hasLiveRemoteSession(
    rt: AccountRuntime,
    auth: ColabAuth,
    signal?: AbortSignal,
  ): Promise<boolean> {
    // Sync sessions.json from Colab assignments first.
    try {
      await colabSessions(rt.paths, this.cfg, signal);
    } catch {
      // Non-fatal: continue to check REST / local sessions file.
    }

    let restChecked = false;
    let restHasAssignment = false;
    if (auth.access) {
      try {
        const list = await fetchAssignments(auth.access, this.cfg.proxyUrl, signal);
        restChecked = true;
        restHasAssignment = list.length > 0;
      } catch {
        // Ignore REST check failure; rely on local session probe.
      }
    }

    if (restChecked && !restHasAssignment) {
      return false;
    }

    if (!hasLocalSessionEntry(rt.paths, rt.identity.sessionName)) {
      return false;
    }

    const probe = await colabSshExec(
      rt.paths,
      rt.identity.sessionName,
      "echo __COLAB_SSH_ALIVE__",
      this.cfg,
      { timeoutMs: 25_000, signal },
    );
    return probe.exitCode === 0 && probe.stdout.includes("__COLAB_SSH_ALIVE__");
  }

  private async ensureTunnelHealthy(rt: AccountRuntime, signal?: AbortSignal): Promise<void> {
    if (rt.tunnel?.isAlive() && (await checkLocalHealth(rt.identity.localPort, 2000, signal))) {
      return;
    }
    rt.tunnel?.kill();
    rt.tunnel = null;

    const tryOpen = async (force: boolean): Promise<{ ok: boolean; saw429: boolean; detail: string }> => {
      const handle = spawnLocalTunnel(
        rt.paths,
        rt.identity.sessionName,
        rt.identity.localPort,
        this.cfg,
        force,
      );
      rt.tunnel = handle;
      this.persist(rt);

      let exitedCode: number | null = null;
      void handle.exited.then((code) => {
        exitedCode = code;
        if (rt.tunnel === handle) {
          rt.tunnel = null;
          this.persist(rt);
        }
      });

      const deadline = Date.now() + 30_000;
      while (Date.now() < deadline) {
        if (signal?.aborted) {
          handle.kill();
          throw signal.reason ?? new DOMException("Aborted", "AbortError");
        }
        if (exitedCode !== null) {
          const tail = handle.getStderrTail();
          return {
            ok: false,
            saw429: isSsh429Error(tail),
            detail: truncateText(tail, 260) || `ssh tunnel exited with code ${exitedCode}`,
          };
        }
        if (await checkLocalHealth(rt.identity.localPort, 2000, signal)) {
          return { ok: true, saw429: false, detail: "healthy" };
        }
        await sleep(500, signal);
      }

      const tail = handle.getStderrTail();
      handle.kill();
      if (rt.tunnel === handle) rt.tunnel = null;
      return {
        ok: false,
        saw429: isSsh429Error(tail),
        detail: truncateText(tail, 260) || `Timed out waiting for 127.0.0.1:${rt.identity.localPort}/health`,
      };
    };

    const first = await tryOpen(false);
    if (first.ok) return;
    if (first.saw429) {
      this.log("warn", `[${rt.identity.sessionName}] SSH tunnel hit HTTP 429; retrying once with --force.`);
      const second = await tryOpen(true);
      if (second.ok) return;
      throw new Error(`SSH tunnel failed after --force retry: ${second.detail}`);
    }
    throw new Error(`SSH tunnel failed to become healthy: ${first.detail}`);
  }

  /**
   * Ensures the account's G4 runtime, inference server, and local SSH tunnel are ready.
   * Deduplicated per account via singleton bootPromise; individual request aborts do not cancel
   * a shared boot for other concurrent waiters.
   */
  async ensureReady(
    rt: AccountRuntime,
    auth: ColabAuth,
    signal?: AbortSignal,
  ): Promise<number> {
    // Serialize with any in-flight stop or Drive warmup on the same account so
    // `boot_qwen4.py --mode warmup` and `--mode serve` never run concurrently on one VM.
    while (rt.stopPromise || rt.warmupPromise) {
      if (rt.stopPromise) {
        await raceAbort(rt.stopPromise, signal);
      }
      if (rt.warmupPromise) {
        await raceAbort(rt.warmupPromise.catch(() => {}), signal);
      }
    }

    if (rt.state === "running" && rt.tunnel?.isAlive()) {
      if (await checkLocalHealth(rt.identity.localPort, 2000, signal)) {
        return rt.identity.localPort;
      }
    }

    if (!rt.bootPromise) {
      const bootAbort = new AbortController();
      rt.bootAbort = bootAbort;
      rt.bootPromise = this.doBootServe(rt, auth, bootAbort.signal)
        .catch((err) => {
          if (!rt.hasRemoteVm) rt.slotReserved = false;
          if (!bootAbort.signal.aborted) {
            rt.lastError = err instanceof Error ? err.message : String(err);
            if (rt.state === "booting") rt.state = "error";
            this.persist(rt);
          }
          throw err;
        })
        .finally(() => {
          rt.bootPromise = null;
          rt.bootAbort = null;
          if (
            rt.activeStreams === 0 &&
            !rt.warmingUp &&
            !rt.stopPromise &&
            (rt.state === "running" || rt.tunnel || rt.hasRemoteVm)
          ) {
            this.armIdleTimer(rt);
          }
        });
    }

    await raceAbort(rt.bootPromise, signal);
    return rt.identity.localPort;
  }

  private async doBootServe(
    rt: AccountRuntime,
    auth: ColabAuth,
    signal: AbortSignal,
  ): Promise<void> {
    // Fast-path: already serving on local port (e.g. tunnel still healthy).
    if (await checkLocalHealth(rt.identity.localPort, 2000, signal)) {
      rt.slotReserved = true;
      rt.hasRemoteVm = true;
      rt.state = "running";
      rt.bootStage = "ready";
      rt.lastError = "";
      rt.lastActiveAt = Date.now();
      this.persist(rt);
      return;
    }

    // Atomically enforce maxActiveG4 and transition state to "booting" under slotLock.
    await this.reserveSlot(rt, "booting", "checking_session", signal);

    syncAdcFile(rt.paths, auth.refresh, resolveColabOAuthClient(this.cfg));

    const alive = await this.hasLiveRemoteSession(rt, auth, signal);
    if (!alive) {
      rt.bootStage = "allocating_g4";
      this.persist(rt);
      this.log("info", `[${rt.identity.sessionName}] Allocating Colab G4 runtime...`);
      await colabNewG4(rt.paths, rt.identity.sessionName, this.cfg, signal);
      rt.hasRemoteVm = true;
      rt.startedAt = Date.now();
      this.persist(rt);
    } else {
      this.log("info", `[${rt.identity.sessionName}] Reusing live Colab G4 session.`);
      rt.hasRemoteVm = true;
      rt.startedAt ??= Date.now();
    }

    // Drive cache handling during serve: attempt headless mount if switch is on, gracefully degrade to --no-drive-cache if unconsented.
    const wantDrive = this.isOptionEnabled(OPTION_DRIVE_CACHE, true);
    let useDriveCache = false;
    if (wantDrive) {
      rt.bootStage = "mounting_drive";
      this.persist(rt);
      const dm = await colabDriveMount(rt.paths, rt.identity.sessionName, this.cfg, signal);
      rt.driveMounted = dm.mounted;
      rt.driveConsentUrl = dm.consentUrl;
      useDriveCache = dm.mounted;
      if (!dm.mounted) {
        this.log(
          "warn",
          `[${rt.identity.sessionName}] Drive not mounted (${dm.detail}); continuing with --no-drive-cache.`,
        );
      }
      this.persist(rt);
    } else {
      rt.driveMounted = false;
    }

    rt.bootStage = "uploading_boot_script";
    this.persist(rt);
    await colabUploadBootScript(
      rt.paths,
      rt.identity.sessionName,
      this.bootScriptPath,
      this.cfg,
      signal,
    );

    rt.bootStage = "starting_inference";
    this.persist(rt);
    const remoteCmd = buildBootScriptRemoteCommand("serve", this.cfg, useDriveCache);
    const bootRes = await colabSshExec(rt.paths, rt.identity.sessionName, remoteCmd, this.cfg, {
      timeoutMs: this.cfg.bootTimeoutSec * 1000,
      signal,
      longRunning: true,
      onStdoutLine: (line) => this.handleBootEventLine(rt, line, false),
    });

    if (bootRes.aborted) {
      throw new DOMException("Colab G4 boot aborted", "AbortError");
    }
    if (bootRes.timedOut) {
      throw new Error(
        `Timed out after ${this.cfg.bootTimeoutSec}s waiting for boot_qwen4.py on Colab G4 (last stage: ${rt.bootStage}).`,
      );
    }
    if (bootRes.exitCode !== 0) {
      const detail = truncateText(`${bootRes.stderr}\n${bootRes.stdout}`, 360);
      throw new Error(`boot_qwen4.py --mode serve failed (exit ${bootRes.exitCode}): ${detail}`);
    }

    rt.bootStage = "opening_tunnel";
    this.persist(rt);
    await this.ensureTunnelHealthy(rt, signal);

    rt.state = "running";
    rt.bootStage = "ready";
    rt.lastError = "";
    rt.lastActiveAt = Date.now();
    this.persist(rt);
    this.log(
      "info",
      `[${rt.identity.sessionName}] Colab G4 ready on 127.0.0.1:${rt.identity.localPort} (engine=${rt.engine || this.cfg.engine}, drive=${rt.driveMounted}).`,
    );
  }

  /**
   * Starts the background Drive cache initialization task (returns IMMEDIATELY so NovaDesk's
   * 2-minute auth.action timeout is never hit).
   */
  startWarmup(
    identity: AccountIdentity,
    paths: AccountPaths,
    auth: ColabAuth,
  ): { started: boolean; alreadyRunning: boolean; stage: string } {
    const rt = this.getOrCreate(identity, paths);
    if (rt.warmingUp && rt.warmupPromise) {
      return {
        started: false,
        alreadyRunning: true,
        stage: rt.warmupStage || "initializing",
      };
    }

    this.clearIdleTimer(rt);
    rt.warmingUp = true;
    rt.warmupStage = "queued";
    rt.lastError = "";
    this.persist(rt);

    const ctl = new AbortController();
    rt.warmupAbort = ctl;

    rt.warmupPromise = this.runWarmupBackground(rt, auth, ctl.signal)
      .catch((err) => {
        if (!rt.hasRemoteVm) rt.slotReserved = false;
        if (!ctl.signal.aborted) {
          const msg = err instanceof Error ? err.message : String(err);
          rt.lastError = truncateText(msg, 220);
          rt.warmupStage = `failed: ${truncateText(msg, 120)}`;
          if (rt.state === "warming") rt.state = "error";
          this.log("error", `[${rt.identity.sessionName}] Warmup failed: ${msg}`);
        }
      })
      .finally(async () => {
        rt.warmingUp = false;
        rt.warmupPromise = null;
        rt.warmupAbort = null;
        this.persist(rt);
        // Auto-stop G4 after warmup finishes if no inference requests or boot are using it.
        if (
          rt.activeStreams === 0 &&
          !rt.bootPromise &&
          !rt.stopPromise &&
          (rt.state !== "idle" || rt.hasRemoteVm)
        ) {
          this.log(
            "info",
            `[${rt.identity.sessionName}] Warmup ended with 0 active streams; releasing G4 to save CU.`,
          );
          await this.releaseAccount(rt.identity, rt.paths, "warmup-complete");
        } else if (rt.activeStreams === 0 && !rt.bootPromise && (rt.state === "running" || rt.hasRemoteVm)) {
          this.armIdleTimer(rt);
        }
      });

    return { started: true, alreadyRunning: false, stage: rt.warmupStage };
  }

  private async runWarmupBackground(
    rt: AccountRuntime,
    auth: ColabAuth,
    signal: AbortSignal,
  ): Promise<void> {
    // Serialize with any in-flight stop or serve boot on the same account.
    while (rt.stopPromise || rt.bootPromise) {
      if (rt.stopPromise) {
        await raceAbort(rt.stopPromise, signal);
      }
      if (rt.bootPromise) {
        await raceAbort(rt.bootPromise.catch(() => {}), signal);
      }
    }

    await this.reserveSlot(rt, "warming", "checking_session", signal);
    syncAdcFile(rt.paths, auth.refresh, resolveColabOAuthClient(this.cfg));

    const alive = await this.hasLiveRemoteSession(rt, auth, signal);
    if (!alive) {
      rt.warmupStage = "allocating_g4";
      this.persist(rt);
      await colabNewG4(rt.paths, rt.identity.sessionName, this.cfg, signal);
      rt.hasRemoteVm = true;
      rt.startedAt = Date.now();
      this.persist(rt);
    } else {
      rt.hasRemoteVm = true;
    }

    rt.warmupStage = "mounting_drive";
    this.persist(rt);
    const dm = await colabDriveMount(rt.paths, rt.identity.sessionName, this.cfg, signal);
    rt.driveMounted = dm.mounted;
    rt.driveConsentUrl = dm.consentUrl;
    this.persist(rt);

    if (!dm.mounted) {
      if (dm.consentUrl) {
        rt.warmupStage = "drive_consent_required";
        throw new Error(
          `One-time Google Drive consent required in browser (${dm.consentUrl}). Approve once, then click Init Drive Cache again.`,
        );
      }
      throw new Error(`Google Drive mount failed: ${dm.detail}`);
    }

    rt.warmupStage = "uploading_boot_script";
    this.persist(rt);
    await colabUploadBootScript(
      rt.paths,
      rt.identity.sessionName,
      this.bootScriptPath,
      this.cfg,
      signal,
    );

    rt.warmupStage = "running_warmup";
    this.persist(rt);
    const remoteCmd = buildBootScriptRemoteCommand("warmup", this.cfg, true);
    // Warmup downloads ~41 GiB + compiles Infernix + syncs to Drive: allow >= 40 min.
    const warmupTimeoutMs = Math.max(this.cfg.bootTimeoutSec, 2400) * 1000;
    const res = await colabSshExec(rt.paths, rt.identity.sessionName, remoteCmd, this.cfg, {
      timeoutMs: warmupTimeoutMs,
      signal,
      longRunning: true,
      onStdoutLine: (line) => this.handleBootEventLine(rt, line, true),
    });

    if (res.aborted) {
      rt.warmupStage = "cancelled";
      return;
    }
    if (res.timedOut) {
      throw new Error(
        `Drive warmup timed out after ${Math.round(warmupTimeoutMs / 1000)}s (last stage: ${rt.warmupStage}).`,
      );
    }
    if (res.exitCode !== 0) {
      const detail = truncateText(`${res.stderr}\n${res.stdout}`, 320);
      throw new Error(`boot_qwen4.py --mode warmup failed (exit ${res.exitCode}): ${detail}`);
    }

    rt.warmupStage = "done";
    rt.lastError = "";
    this.persist(rt);
    this.log("info", `[${rt.identity.sessionName}] Drive cache warmup completed.`);
  }

  /**
   * Immediately terminates tunnel, cancels any boot/warmup, and calls `colab stop`.
   */
  async releaseAccount(
    identity: AccountIdentity,
    paths: AccountPaths,
    reason: string,
    signal?: AbortSignal,
  ): Promise<{ ok: boolean; detail: string }> {
    const rt = this.getOrCreate(identity, paths);
    if (rt.stopPromise) {
      return rt.stopPromise;
    }

    const doStop = async (): Promise<{ ok: boolean; detail: string }> => {
      this.clearIdleTimer(rt);
      // Capture in-flight boot/warmup promises and abort them so any running subprocess stops.
      const inflight: Promise<unknown>[] = [];
      if (rt.bootPromise) inflight.push(rt.bootPromise);
      if (rt.warmupPromise) inflight.push(rt.warmupPromise);

      if (rt.bootAbort) {
        try {
          rt.bootAbort.abort(new Error(`Released (${reason})`));
        } catch {
          // Ignore.
        }
      }
      if (rt.warmupAbort) {
        try {
          rt.warmupAbort.abort(new Error(`Released (${reason})`));
        } catch {
          // Ignore.
        }
      }

      // Wait briefly for aborted boot/warmup promises to settle before calling colabStop so an
      // almost-finished `colab new` cannot outrace `colab stop` or overwrite state afterwards.
      if (inflight.length > 0) {
        await Promise.race([
          Promise.allSettled(inflight),
          sleep(5000, signal).catch(() => {}),
        ]);
      }

      if (rt.tunnel) {
        rt.tunnel.kill();
        rt.tunnel = null;
      }
      const persisted = readPersistedState(rt.paths);
      if (persisted?.tunnelPid && isProcessAlive(persisted.tunnelPid)) {
        killPidQuietly(persisted.tunnelPid);
      }

      rt.state = "stopping";
      rt.warmingUp = false;
      this.persist(rt);

      let stopRes: { ok: boolean; detail: string };
      try {
        stopRes = await colabStop(rt.paths, rt.identity.sessionName, this.cfg, signal);
      } catch (e) {
        stopRes = { ok: false, detail: e instanceof Error ? e.message : String(e) };
      }

      rt.state = "idle";
      rt.bootStage = "";
      rt.startedAt = null;
      rt.slotReserved = false;
      rt.hasRemoteVm = false;
      rt.driveMounted = false;
      rt.tunnel = null;
      if (stopRes.ok) rt.lastError = "";
      this.persist(rt);

      this.log(
        stopRes.ok ? "info" : "warn",
        `[${rt.identity.sessionName}] Release (${reason}): ok=${stopRes.ok} ${stopRes.detail}`,
      );
      return stopRes;
    };

    rt.stopPromise = doStop().finally(() => {
      rt.stopPromise = null;
    });
    return rt.stopPromise;
  }

  formatStatusDisplay(rt: AccountRuntime): string {
    if (rt.warmingUp) {
      return `Warming Drive cache · ${rt.warmupStage || "running"}`;
    }
    if (rt.state === "booting") {
      return `Booting G4 · ${rt.bootStage || "starting"} (${rt.activeStreams} req)`;
    }
    if (rt.state === "stopping") {
      return "Stopping G4…";
    }
    if (rt.state === "running") {
      const eng = rt.engine || this.cfg.engine;
      const driveTag = rt.driveMounted ? "Drive OK" : "No Drive";
      if (rt.activeStreams > 0) {
        return `G4 Running (${eng}, ${driveTag}) · ${rt.activeStreams} active stream${rt.activeStreams > 1 ? "s" : ""}`;
      }
      const remSec = Math.max(
        0,
        Math.ceil((this.cfg.idleTimeoutSec * 1000 - (Date.now() - rt.lastActiveAt)) / 1000),
      );
      return `G4 Running (${eng}, ${driveTag}) · idle auto-stop in ${remSec}s`;
    }
    if (rt.driveConsentUrl) {
      return `G4 Idle · Drive consent needed: ${rt.driveConsentUrl}`;
    }
    if (rt.warmupStage === "done") {
      return "G4 Idle (stopped) · Drive cache ready";
    }
    if (rt.state === "error" && rt.lastError) {
      return `G4 Idle · Last error: ${truncateText(rt.lastError, 100)}`;
    }
    return "G4 Idle (stopped · 0 CU/h)";
  }
}
