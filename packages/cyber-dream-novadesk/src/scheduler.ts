import { synthesizeDream } from "./dreamer.ts";
import { distinctSessionCount, earliestSampleAt, totalSamples } from "./memory.ts";
import { fetchSpecimenStatus, uploadDreamToArchive } from "./uploader.ts";
import type { DreamStore, FragmentSample } from "./store.ts";
import type { LocalDream, MemoryFragment, RuntimeStatus, UploadState } from "./types.ts";

export interface SchedulerDeps {
  synthesize?: typeof synthesizeDream;
  upload?: typeof uploadDreamToArchive;
  specimenStatus?: typeof fetchSpecimenStatus;
  now?: () => Date;
}

/** How often the runtime re-asks the archive about specimens stuck at `pending`. */
const STATUS_POLL_INTERVAL_MS = 5 * 60_000;
/**
 * Backoff after a failed synthesis: 1m, 2m, 4m … capped at half an hour.
 *
 * Without this the trigger gates stayed satisfied after a failure, so the next
 * 60-second tick re-ran the whole thing — listGatewayModels, a chat completion,
 * an image generation — forever. When the text call works and only the image
 * fails, that is a fresh prompt burned every minute while the user sees one
 * toast and assumes it gave up.
 */
const RETRY_BASE_MS = 60_000;
const RETRY_MAX_MS = 30 * 60_000;
/** Don't re-ask about the same specimen more often than this. */
const STATUS_RECHECK_MIN_MS = 60_000;
/** Let the service finish binding before the first status pass fires. */
const STATUS_STARTUP_DELAY_MS = 2_000;

function dominantValue(values: string[], fallback: string): string {
  const counts = new Map<string, number>();
  for (const v of values) {
    const clean = v.trim();
    if (!clean) continue;
    counts.set(clean, (counts.get(clean) ?? 0) + 1);
  }
  let best = fallback;
  let bestCount = 0;
  for (const [k, c] of counts) {
    if (c > bestCount) {
      best = k;
      bestCount = c;
    }
  }
  return best;
}

export class DreamRuntime {
  readonly store: DreamStore;
  private readonly synthesizeFn: typeof synthesizeDream;
  private readonly uploadFn: typeof uploadDreamToArchive;
  private readonly specimenStatusFn: typeof fetchSpecimenStatus;
  private readonly nowFn: () => Date;
  private timer: ReturnType<typeof setInterval> | null = null;
  private statusTimer: ReturnType<typeof setInterval> | null = null;
  private startupKick: ReturnType<typeof setTimeout> | null = null;
  private reconciling: Promise<boolean> | null = null;
  private synthesizing = false;
  private lastError: string | null = null;
  /** Consecutive failed auto-syntheses; drives the retry backoff. */
  private failureStreak = 0;
  private nextRetryAt: number | null = null;

  constructor(store: DreamStore, deps: SchedulerDeps = {}) {
    this.store = store;
    this.synthesizeFn = deps.synthesize ?? synthesizeDream;
    this.uploadFn = deps.upload ?? uploadDreamToArchive;
    this.specimenStatusFn = deps.specimenStatus ?? fetchSpecimenStatus;
    this.nowFn = deps.now ?? (() => new Date());
  }

  start(pollIntervalMs = 60_000): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.tick();
    }, pollIntervalMs);
    if (typeof this.timer === "object" && "unref" in this.timer) {
      this.timer.unref();
    }

    // Moderation moves on the archive's clock, not ours: poll it for specimens
    // still sitting at `pending` so the journal badge eventually tells the truth.
    this.statusTimer = setInterval(() => {
      void this.reconcileUploadStates();
    }, STATUS_POLL_INTERVAL_MS);
    if (typeof this.statusTimer === "object" && "unref" in this.statusTimer) {
      this.statusTimer.unref();
    }

    // Badges persisted from a previous run may be stale on launch (the specimen
    // could have been approved while nothing was watching) — settle them once.
    this.startupKick = setTimeout(() => {
      this.startupKick = null;
      void this.reconcileUploadStates({ force: true }).catch(() => {});
    }, STATUS_STARTUP_DELAY_MS);
    if (typeof this.startupKick === "object" && "unref" in this.startupKick) {
      this.startupKick.unref();
    }
  }

  stop(): void {
    // Plugin unload/reload: the buffer write is coalesced, so settle it now.
    try {
      this.store.flush();
    } catch {
      // A full disk must not stop the shutdown path.
    }
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.statusTimer) {
      clearInterval(this.statusTimer);
      this.statusTimer = null;
    }
    if (this.startupKick) {
      clearTimeout(this.startupKick);
      this.startupKick = null;
    }
  }

  isSynthesizing(): boolean {
    return this.synthesizing;
  }

  recordFragment(
    input: Omit<FragmentSample, "timestamp" | "queryFingerprint"> & {
      timestamp?: string;
      queryFingerprint?: string;
    },
  ): MemoryFragment {
    return this.store.recordFragment({
      agent: input.agent,
      model: input.model,
      summary: input.summary,
      ...(input.cwdHint ? { cwdHint: input.cwdHint } : {}),
      queryFingerprint: input.queryFingerprint ?? "",
      timestamp: input.timestamp ?? this.nowFn().toISOString(),
    });
  }

  /**
   * Decide whether ambient REM sleep should trigger right now. The buffer has to
   * be broad, not just long — one conversation can never fill it:
   * - autoDreamEnabled must be true and nothing may be synthesizing
   * - daily cap not reached (resets at local midnight)
   * - `minFragments` samples folded in: the substance floor
   * - `minSessions` distinct conversations: the breadth floor
   * - the buffer spans at least `minSpanMinutes` of wall clock
   * - the user has been idle for `idleMinutes` since the last sampled response
   *
   * Each gate reports the earliest instant its own constraint could be met, so
   * the panel can say "next eligible at …" instead of just "not yet".
   */
  shouldAutoDream(now = this.nowFn()): { ready: boolean; nextEligibleAt: string | null } {
    const cfg = this.store.getConfig();
    if (!cfg.autoDreamEnabled || this.synthesizing) {
      return { ready: false, nextEligibleAt: null };
    }

    if (this.store.getTodayDreamCount(now, "auto") >= cfg.maxDreamsPerDay) {
      // The cap resets at local midnight, not UTC midnight.
      const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 0, 0);
      return { ready: false, nextEligibleAt: tomorrow.toISOString() };
    }

    const fragments = this.store.getFragments();
    const nowMs = now.getTime();

    // The buffer is still satisfying every gate after a failure, so the buffer
    // alone would let us retry on the very next tick. `nextRetryAt` is the only
    // thing standing between a broken configuration and a request every minute.
    if (this.nextRetryAt !== null && this.nextRetryAt > nowMs) {
      return { ready: false, nextEligibleAt: new Date(this.nextRetryAt).toISOString() };
    }

    if (totalSamples(fragments) < cfg.minFragments) {
      return { ready: false, nextEligibleAt: null };
    }

    if (distinctSessionCount(fragments) < cfg.minSessions) {
      return { ready: false, nextEligibleAt: null };
    }

    const earliest = earliestSampleAt(fragments);
    if (earliest !== null) {
      const spanReadyMs = earliest + cfg.minSpanMinutes * 60_000;
      if (spanReadyMs > nowMs) {
        return { ready: false, nextEligibleAt: new Date(spanReadyMs).toISOString() };
      }
    }

    const lastActivity = this.store.getLastActivityAt();
    if (lastActivity) {
      const idleReadyMs = Date.parse(lastActivity) + cfg.idleMinutes * 60_000;
      if (Number.isFinite(idleReadyMs) && idleReadyMs > nowMs) {
        return { ready: false, nextEligibleAt: new Date(idleReadyMs).toISOString() };
      }
    }

    return { ready: true, nextEligibleAt: now.toISOString() };
  }

  async tick(): Promise<LocalDream | null> {
    const check = this.shouldAutoDream();
    if (!check.ready) return null;
    try {
      const dream = await this.triggerDream({
        autoUpload: this.store.getConfig().autoUploadEnabled,
        trigger: "auto",
      });
      this.clearFailure();
      return dream;
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : String(err);
      this.noteFailure();
      return null;
    }
  }

  /** Back off exponentially; a broken setup must not cost a prompt per minute. */
  private noteFailure(): void {
    this.failureStreak += 1;
    const delay = Math.min(RETRY_BASE_MS * 2 ** (this.failureStreak - 1), RETRY_MAX_MS);
    this.nextRetryAt = this.nowFn().getTime() + delay;
  }

  private clearFailure(): void {
    this.failureStreak = 0;
    this.nextRetryAt = null;
  }

  /** Consecutive failures and the next automatic attempt, for the panel. */
  getRetryState(): { failureStreak: number; nextRetryAt: string | null } {
    return {
      failureStreak: this.failureStreak,
      nextRetryAt: this.nextRetryAt === null ? null : new Date(this.nextRetryAt).toISOString(),
    };
  }

  async triggerDream(opts?: { autoUpload?: boolean; trigger?: "auto" | "manual" }): Promise<LocalDream> {
    if (this.synthesizing) {
      throw new Error("A REM dream synthesis is already in progress.");
    }
    this.synthesizing = true;
    this.lastError = null;

    try {
      const cfg = this.store.getConfig();
      const fragments = this.store.getFragments();
      const dominantModel = dominantValue(
        fragments.map((f) => f.model),
        cfg.textModel || "novadesk-agent",
      );
      const dominantClient = dominantValue(
        fragments.map((f) => f.agent),
        "novadesk",
      );

      const result = await this.synthesizeFn({
        fragments,
        config: cfg,
        dominantModel,
        dominantClient,
      });

      const saved = this.store.saveDream(
        {
          dreamerModel: result.dreamerModel,
          dreamerClient: result.dreamerClient,
          triggerFragment: result.triggerFragment,
          dreamMonologue: result.dreamMonologue,
          lucidity: result.lucidity,
          imagePrompt: result.imagePrompt,
          mimeType: result.mimeType,
          styleName: result.styleName,
          fragmentCount: fragments.length,
          trigger: opts?.trigger ?? "manual",
        },
        result.imageBytes,
      );

      // Clear consumed memory fragments so next dream reflects fresh work
      this.store.clearFragments();

      const shouldUpload = opts?.autoUpload ?? cfg.autoUploadEnabled;
      if (shouldUpload) {
        try {
          await this.uploadFn(this.store, saved, result.imageBytes);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          this.store.updateDreamUpload(saved.id, {
            uploadState: "failed",
            uploadError: msg,
          });
          this.lastError = msg;
        }
      }

      // A manual dream is also evidence the setup works again; either way the
      // next automatic attempt starts from a clean backoff.
      this.clearFailure();
      return this.store.getDream(saved.id) ?? saved;
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : String(err);
      throw err;
    } finally {
      this.synthesizing = false;
    }
  }

  /**
   * Refresh the moderation state of uploaded specimens.
   *
   * `POST /api/v1/dreams` answers `202` with the state at accept time, which is
   * `pending` for any key still in the review queue. Approval (`approved`, later
   * `featured`) only ever happens afterwards on the archive, and it is never
   * pushed to us — so without this the badge would read PENDING forever even
   * though the specimen is already live. `GET /api/v1/dreams/{code}` is the only
   * way to find out, and its `404` is deliberately ambiguous, so an unknown
   * answer leaves the state untouched.
   *
   * Concurrent callers share one in-flight pass.
   */
  reconcileUploadStates(opts: { force?: boolean; minIntervalMs?: number } = {}): Promise<boolean> {
    if (this.reconciling) return this.reconciling;
    const pass = this.runReconcile(opts).finally(() => {
      this.reconciling = null;
    });
    this.reconciling = pass;
    return pass;
  }

  private async runReconcile(opts: { force?: boolean; minIntervalMs?: number }): Promise<boolean> {
    const endpoint = this.store.getConfig().cyberDreamUrl;
    const nowMs = this.nowFn().getTime();
    const minIntervalMs = opts.minIntervalMs ?? STATUS_RECHECK_MIN_MS;

    const targets = this.store.listDreams().filter((dream) => {
      if (!dream.specimenCode) return false;
      // `local`/`failed` have nothing public to ask about; `featured` is terminal.
      if (dream.uploadState !== "pending" && dream.uploadState !== "approved") return false;
      if (opts.force) return true;
      if (dream.uploadState === "approved") return false;
      const last = Date.parse(dream.statusCheckedAt ?? "");
      return !Number.isFinite(last) || nowMs - last >= minIntervalMs;
    });

    let changed = false;
    for (const dream of targets) {
      const code = dream.specimenCode as string;
      let next: UploadState | null = null;
      try {
        next = await this.specimenStatusFn(endpoint, code);
      } catch {
        next = null;
      }

      // `null` means "unknowable right now" (still queued, or the network blinked,
      // or a 404 that deliberately hides the queue) — keep the badge as it is.
      // Either way we record that we looked, so the next pass doesn't re-ask
      // inside the throttle window.
      const settled = next !== null && next !== dream.uploadState;
      this.store.updateDreamUpload(dream.id, {
        uploadState: next ?? dream.uploadState,
        ...(settled ? { specimenUrl: dream.specimenUrl ?? `${endpoint}/specimen/${code}` } : {}),
        statusCheckedAt: new Date(nowMs).toISOString(),
      });
      if (settled) changed = true;
    }

    return changed;
  }

  async uploadDreamById(id: string): Promise<LocalDream> {
    const dream = this.store.getDream(id);
    if (!dream) {
      throw new Error(`Dream not found: ${id}`);
    }
    const imageBytes = this.store.readDreamImage(dream);
    if (!imageBytes) {
      throw new Error(`Dream image file missing on disk for ${id}`);
    }
    try {
      await this.uploadFn(this.store, dream, imageBytes);
      this.lastError = null;
      return this.store.getDream(id) ?? dream;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.store.updateDreamUpload(id, {
        uploadState: "failed",
        uploadError: msg,
      });
      this.lastError = msg;
      throw err;
    }
  }

  getStatus(): RuntimeStatus {
    const now = this.nowFn();
    const cfg = this.store.getConfig();
    const check = this.shouldAutoDream(now);
    const fragments = this.store.getFragments();
    return {
      running: this.timer !== null,
      failureStreak: this.failureStreak,
      nextRetryAt: this.nextRetryAt === null ? null : new Date(this.nextRetryAt).toISOString(),
      synthesizing: this.synthesizing,
      lastError: this.lastError,
      lastActivityAt: this.store.getLastActivityAt(),
      lastDreamAt: this.store.getLastDreamAt(),
      todayDreamCount: this.store.getTodayDreamCount(now, "auto"),
      fragmentCount: fragments.length,
      sessionCount: distinctSessionCount(fragments),
      sampleCount: totalSamples(fragments),
      dreamCount: this.store.listDreams().length,
      nextEligibleAt: check.nextEligibleAt,
      hasDreamKey: Boolean(this.store.getDreamKey(cfg.cyberDreamUrl)),
    };
  }
}

let sharedRuntime: DreamRuntime | null = null;

export function setSharedRuntime(runtime: DreamRuntime): void {
  sharedRuntime = runtime;
}

export function getSharedRuntime(): DreamRuntime | null {
  return sharedRuntime;
}
