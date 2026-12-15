import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { DEFAULT_CONFIG, mimeToExt, normalizeConfig } from "./config.ts";
import { similarity } from "./memory.ts";
import type {
  DreamKeyRecord,
  ImageBytes,
  LocalDream,
  MemoryFragment,
  PluginConfig,
  UploadState,
} from "./types.ts";

/**
 * The persisted state is split across two files, because its two halves have
 * opposite write patterns.
 *
 * `fragments.json` is written on **every sampled gateway response** — the hot
 * path, the one that has to stay cheap because it runs inside the host process
 * on every agent reply. It therefore holds only the buffer (≤64 conversations,
 * a few tens of KB) and the sampling clock.
 *
 * `state.json` is written only when something rare happens: a dream is saved, an
 * upload state settles, the config changes. It carries the journal, whose
 * `imagePrompt` alone is up to 1.6 KB per dream — which is exactly why it must
 * never sit in the per-response path. It used to: one buffer append rewrote
 * ~470 KB of journal metadata.
 */
interface PersistedState {
  version: number;
  config: PluginConfig;
  dreams: LocalDream[];
  dreamKey: DreamKeyRecord | null;
  lastDreamAt: string | null;
}

interface PersistedFragments {
  version: number;
  fragments: MemoryFragment[];
  /**
   * Which dreaming cycle this buffer belongs to; incremented when a dream
   * consumes it.
   *
   * A counter rather than a timestamp, because "already archived" must mean the
   * same thing to every process on this data dir and to every clock — including
   * the injected ones tests use. A sibling process still holding the pre-dream
   * buffer stamps its rows with the old generation and they are dropped on merge
   * instead of resurrecting traces the dream already archived.
   */
  generation: number;
  lastActivityAt: string | null;
}

/** What `load` produced, plus whether a legacy single-file state was migrated. */
interface LoadedState {
  state: PersistedState;
  fragments: PersistedFragments;
  migrated: boolean;
}

const MAX_FRAGMENTS = 64;
const MAX_DREAMS = 200;
/**
 * How long a buffer change waits before it is written.
 *
 * On Windows the cost is the file syscalls themselves (write + rename ≈ 1.4 ms
 * even for a 500-byte file), not the bytes — so coalescing is what actually
 * keeps the hook cheap. A tool loop firing five responses a second now costs
 * one write per 250 ms instead of five. The buffer itself is in memory; only a
 * hard kill inside this window can lose a sample.
 */
const FRAGMENTS_FLUSH_MS = 250;
const STATE_FILE = "state.json";
const FRAGMENTS_FILE = "fragments.json";
const STATE_VERSION = 2;
const FRAGMENTS_VERSION = 2;
const CLIENT_TOKEN_PATTERN = /^[A-Za-z0-9_-]{16,128}$/;
/** Later turns kept per conversation in `deltas`; the headline stays the first. */
const MAX_DELTAS = 3;
/** Above this Jaccard score a turn is a re-statement, not a new trace. */
const DELTA_DUPLICATE_SIMILARITY = 0.6;

/** One observed gateway response, ready to be folded into the buffer. */
export interface FragmentSample {
  agent: string;
  model: string;
  summary: string;
  cwdHint?: string;
  queryFingerprint: string;
  timestamp: string;
}

function loadOrCreateClientToken(dataDir: string): string {
  const tokenPath = path.join(dataDir, "client-token");
  try {
    const existing = fs.readFileSync(tokenPath, "utf8").trim();
    if (CLIENT_TOKEN_PATTERN.test(existing)) return existing;
  } catch {
    // Missing or unreadable; create below.
  }

  const token = randomUUID().replace(/-/g, "");
  try {
    fs.mkdirSync(dataDir, { recursive: true });
    // Exclusive create avoids clobbering a token written concurrently by a sibling process.
    fs.writeFileSync(tokenPath, token, { encoding: "utf8", mode: 0o600, flag: "wx" });
    return token;
  } catch (err) {
    if (err && typeof err === "object" && (err as { code?: unknown }).code === "EEXIST") {
      try {
        const existing = fs.readFileSync(tokenPath, "utf8").trim();
        if (CLIENT_TOKEN_PATTERN.test(existing)) return existing;
      } catch {
        // Fall back to rewriting below if unreadable.
      }
      try {
        fs.writeFileSync(tokenPath, token, { encoding: "utf8", mode: 0o600 });
      } catch {
        // Fall back to in-memory token.
      }
    }
    return token;
  }
}

export class DreamStore {
  readonly dataDir: string;
  readonly imagesDir: string;
  private readonly statePath: string;
  private readonly fragmentsPath: string;
  private readonly clientToken: string;
  private state: PersistedState;
  private fragments: PersistedFragments;
  /** Last disk signature this instance wrote or read, per file. */
  private stateSignature = "0:0";
  private fragmentsSignature = "0:0";
  private fragmentsDirty = false;
  private fragmentsFlushTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(dataDir: string, initialOverrides?: Partial<PluginConfig>) {
    this.dataDir = dataDir;
    this.imagesDir = path.join(dataDir, "images");
    this.statePath = path.join(dataDir, STATE_FILE);
    this.fragmentsPath = path.join(dataDir, FRAGMENTS_FILE);
    fs.mkdirSync(this.imagesDir, { recursive: true });
    this.clientToken = loadOrCreateClientToken(this.dataDir);

    const loaded = this.load(initialOverrides);
    this.state = loaded.state;
    this.fragments = loaded.fragments;
    this.stateSignature = this.fileSignature(this.statePath);
    this.fragmentsSignature = this.fileSignature(this.fragmentsPath);
    if (loaded.migrated) {
      // Best effort: the legacy file is still on disk if this fails, so the next
      // launch simply migrates again.
      try {
        this.saveFragments();
      } catch {
        // keep serving from memory
      }
    }
  }

  getClientToken(): string {
    return this.clientToken;
  }

  private fileSignature(file: string): string {
    try {
      const stat = fs.statSync(file);
      return `${stat.mtimeMs}:${stat.size}`;
    } catch {
      return "0:0";
    }
  }

  /**
   * Read one JSON file, tolerating absence and corruption.
   *
   * A corrupt file is copied aside (`<name>.corrupt.<ms>`) before it is treated
   * as empty, so a bad write is always recoverable instead of silently lost.
   */
  private readJsonFile(file: string): Record<string, unknown> | null {
    if (!fs.existsSync(file)) return null;
    try {
      const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
      return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
    } catch {
      try {
        fs.copyFileSync(file, `${file}.corrupt.${Date.now()}`);
      } catch {
        // Ignore backup errors
      }
      return null;
    }
  }

  private load(initialOverrides?: Partial<PluginConfig>): LoadedState {
    const baseConfig = normalizeConfig(initialOverrides, DEFAULT_CONFIG);
    const rawState = this.readJsonFile(this.statePath);
    const rawFragments = this.readJsonFile(this.fragmentsPath);

    const mergedConfig = normalizeConfig(
      {
        ...(rawState?.config as Partial<PluginConfig> | undefined),
        // Keep host-assigned port when novadesk explicitly passed one
        ...(initialOverrides?.port ? { port: initialOverrides.port } : {}),
      },
      baseConfig,
    );

    // v1 kept the buffer inside state.json. Adopt it once, then rewrite it out
    // to its own file so the hot path stops dragging the journal along.
    const legacyFragments =
      !rawFragments && Array.isArray(rawState?.fragments)
        ? (rawState?.fragments as MemoryFragment[])
        : null;
    const fragmentRows = Array.isArray(rawFragments?.fragments)
      ? (rawFragments?.fragments as MemoryFragment[])
      : (legacyFragments ?? []);

    const dreams = Array.isArray(rawState?.dreams) ? (rawState?.dreams as LocalDream[]) : [];

    return {
      state: {
        version: STATE_VERSION,
        config: mergedConfig,
        dreams: dreams.slice(0, MAX_DREAMS),
        dreamKey: (rawState?.dreamKey as DreamKeyRecord | null | undefined) ?? null,
        lastDreamAt:
          typeof rawState?.lastDreamAt === "string" ? rawState.lastDreamAt : null,
      },
      fragments: {
        version: FRAGMENTS_VERSION,
        fragments: fragmentRows.slice(-MAX_FRAGMENTS),
        generation: readGeneration(rawFragments?.generation),
        lastActivityAt:
          typeof rawFragments?.lastActivityAt === "string"
            ? rawFragments.lastActivityAt
            : typeof rawState?.lastActivityAt === "string"
              ? rawState.lastActivityAt
              : null,
      },
      migrated: legacyFragments !== null,
    };
  }

  /** Atomic, compact write. Pretty-printing a 470 KB journal cost most of the time. */
  private writeJson(file: string, value: unknown): void {
    fs.mkdirSync(this.dataDir, { recursive: true });
    const tmp = `${file}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`;
    try {
      fs.writeFileSync(tmp, JSON.stringify(value), "utf8");
      fs.renameSync(tmp, file);
    } catch (err) {
      try {
        if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
      } catch {
        // Ignore cleanup errors
      }
      throw err;
    }
  }

  private saveState(): void {
    this.writeJson(this.statePath, this.state);
    this.stateSignature = this.fileSignature(this.statePath);
  }

  private saveFragments(): void {
    this.writeJson(this.fragmentsPath, this.fragments);
    this.fragmentsSignature = this.fileSignature(this.fragmentsPath);
  }

  /** Queue a buffer write; the hot path must not wait for the disk. */
  private scheduleFragmentsSave(): void {
    this.fragmentsDirty = true;
    if (this.fragmentsFlushTimer) return;
    const timer = setTimeout(() => {
      this.fragmentsFlushTimer = null;
      try {
        this.flushFragments();
      } catch {
        // Leave it dirty; the next sample schedules another attempt.
      }
    }, FRAGMENTS_FLUSH_MS);
    if (typeof timer === "object" && "unref" in timer) timer.unref();
    this.fragmentsFlushTimer = timer;
  }

  /** Write any pending buffer change now (dream cleared, plugin shutting down). */
  flush(): void {
    this.flushFragments();
  }

  private flushFragments(): void {
    if (this.fragmentsFlushTimer) {
      clearTimeout(this.fragmentsFlushTimer);
      this.fragmentsFlushTimer = null;
    }
    if (!this.fragmentsDirty) return;
    // A sibling process may have written while we were holding this change.
    this.refreshFragmentsIfChanged();
    // Last word on the consumed cutoff: a sample that entered this buffer
    // *between* the merge filter and this write still must not outlive the
    // dream that consumed it.
    this.dropConsumedTraces();
    this.fragmentsDirty = false;
    try {
      this.saveFragments();
    } catch (err) {
      this.fragmentsDirty = true;
      throw err;
    }
  }

  /** Rows from a cycle that a dream already archived must not come back. */
  private dropConsumedTraces(): void {
    const generation = this.fragments.generation;
    this.fragments.fragments = this.fragments.fragments.filter(
      (fragment) => traceGeneration(fragment) >= generation,
    );
  }

  /**
   * Another writer touched the buffer (a plugin reload can leave the old host
   * alive for a moment while the new one boots). Merge instead of overwriting:
   * fragments are append-only records, so the union is the truth — minus
   * anything a dream already consumed.
   */
  private refreshFragmentsIfChanged(): void {
    const signature = this.fileSignature(this.fragmentsPath);
    if (signature === this.fragmentsSignature) return;
    const raw = this.readJsonFile(this.fragmentsPath);
    this.fragmentsSignature = signature;
    if (!raw) return;

    const diskFragments = Array.isArray(raw.fragments) ? (raw.fragments as MemoryFragment[]) : [];
    // The higher generation is the authoritative one: it belongs to the process
    // that already archived the previous cycle.
    this.fragments.generation = Math.max(
      this.fragments.generation,
      readGeneration(raw.generation),
    );
    this.fragments.fragments = mergeFragments(
      this.fragments.fragments,
      diskFragments,
      this.fragments.generation,
    );
    this.fragments.lastActivityAt = latestInstant(
      this.fragments.lastActivityAt,
      typeof raw.lastActivityAt === "string" ? raw.lastActivityAt : null,
    );
  }

  /** Same idea for the rare file: merge dreams by id, newest revision wins. */
  private refreshStateIfChanged(): void {
    const signature = this.fileSignature(this.statePath);
    if (signature === this.stateSignature) return;
    const raw = this.readJsonFile(this.statePath);
    this.stateSignature = signature;
    if (!raw) return;

    const diskDreams = Array.isArray(raw.dreams) ? (raw.dreams as LocalDream[]) : [];
    this.state.dreams = mergeDreams(this.state.dreams, diskDreams);
    this.state.lastDreamAt = latestInstant(
      this.state.lastDreamAt,
      typeof raw.lastDreamAt === "string" ? raw.lastDreamAt : null,
    );
    if (raw.dreamKey && !this.state.dreamKey) {
      this.state.dreamKey = raw.dreamKey as DreamKeyRecord;
    }
    const diskConfig = raw.config as Partial<PluginConfig> | undefined;
    if (diskConfig) {
      // The other process is the live one as far as the user is concerned; our
      // own patch (if any) is applied on top of this by the caller.
      this.state.config = normalizeConfig(diskConfig, this.state.config);
    }
  }

  getConfig(): PluginConfig {
    return { ...this.state.config };
  }

  updateConfig(patch: Partial<Record<string, unknown>>): PluginConfig {
    this.refreshStateIfChanged();
    const next = normalizeConfig(patch, this.state.config);
    if (JSON.stringify(next) === JSON.stringify(this.state.config)) {
      return this.getConfig();
    }
    this.state.config = next;
    this.saveState();
    return this.getConfig();
  }

  getFragments(): MemoryFragment[] {
    return [...this.fragments.fragments];
  }

  /**
   * Fold one gateway response into the buffer.
   *
   * One conversation produces one fragment: while the new sample's conversation
   * base and gap still match the last fragment, it bumps `samples` and (when the
   * turn really differs) appends a `delta` instead of allocating a new entry. An
   * agent tool loop re-sending the same query therefore costs one counter tick,
   * not four fragments. The headline `summary` is never overwritten — the first
   * trace of a conversation is what the conversation was about.
   *
   * Only the LAST fragment is considered, so this stays O(1) per response and
   * interleaved conversations naturally start a new fragment when they alternate.
   */
  recordFragment(sample: FragmentSample): MemoryFragment {
    this.refreshFragmentsIfChanged();
    const buffer = this.fragments.fragments;
    const base = `${sample.agent}|${sample.model}|${sample.cwdHint ?? "-"}`;
    const last = buffer[buffer.length - 1];
    if (last && this.isSameConversation(last, base, sample)) {
      return this.foldSample(last, sample);
    }

    const fragment: MemoryFragment = {
      id: randomUUID(),
      timestamp: sample.timestamp,
      agent: sample.agent,
      model: sample.model,
      summary: sample.summary,
      ...(sample.cwdHint ? { cwdHint: sample.cwdHint } : {}),
      sessionKey: `${base}#${randomUUID().slice(0, 8)}`,
      sessionBase: base,
      samples: 1,
      deltas: [],
      lastSeenAt: sample.timestamp,
      generation: this.fragments.generation,
      ...(sample.queryFingerprint ? { lastQueryFp: sample.queryFingerprint } : {}),
    };

    buffer.push(fragment);
    if (buffer.length > MAX_FRAGMENTS) {
      this.fragments.fragments = buffer.slice(-MAX_FRAGMENTS);
    }
    this.fragments.lastActivityAt = sample.timestamp;
    // Hot path: only the buffer file, never the journal.
    this.scheduleFragmentsSave();
    return { ...fragment, deltas: [] };
  }

  /**
   * Same conversation = same base key, no longer than `sessionGapMinutes` apart,
   * and no older than `sessionMaxMinutes` from its first sample.
   */
  private isSameConversation(last: MemoryFragment, base: string, sample: FragmentSample): boolean {
    const separatedBy = Date.parse(sample.timestamp) - Date.parse(last.lastSeenAt ?? last.timestamp);
    if (!Number.isFinite(separatedBy)) return false;
    if (separatedBy > this.state.config.sessionGapMinutes * 60_000) return false;

    // A single client's traffic looks identical all day long (same agent, same
    // model, often no cwd), so "quiet for 30 minutes" is not the only thing that
    // ends a conversation — and a user who never goes quiet would otherwise stay
    // in session #1 forever, which makes the `minSessions` gate unreachable.
    // An episode therefore also ends once it has run longer than
    // `sessionMaxMinutes`, measured from its own first sample.
    const episodeAgeMs = Date.parse(sample.timestamp) - Date.parse(last.timestamp);
    if (!Number.isFinite(episodeAgeMs)) return false;
    if (episodeAgeMs > this.state.config.sessionMaxMinutes * 60_000) return false;

    if (last.sessionBase) return last.sessionBase === base;
    // Legacy fragment persisted before session bases existed: compare the three
    // fields the base key is derived from.
    return (
      last.agent === sample.agent &&
      last.model === sample.model &&
      (last.cwdHint ?? "-") === (sample.cwdHint ?? "-")
    );
  }

  private foldSample(last: MemoryFragment, sample: FragmentSample): MemoryFragment {
    last.samples = (last.samples ?? 1) + 1;
    last.lastSeenAt = sample.timestamp;

    // Deltas are gated on content, never on the query fingerprint: an agent tool
    // loop re-sends the same query but its later rounds are exactly where the
    // work gets described ("migrated X, deleted Y"), so keying on "the query
    // changed" would throw those away. A round that repeats itself is already
    // filtered by similarity — identical text scores 1.0.
    const roomLeft = (last.deltas?.length ?? 0) < MAX_DELTAS;
    if (roomLeft) {
      const known = [last.summary, ...(last.deltas ?? [])];
      const distinct = known.every(
        (previous) => similarity(sample.summary, previous) < DELTA_DUPLICATE_SIMILARITY,
      );
      if (distinct) last.deltas = [...(last.deltas ?? []), sample.summary];
    }

    if (sample.queryFingerprint) last.lastQueryFp = sample.queryFingerprint;

    this.fragments.lastActivityAt = sample.timestamp;
    this.scheduleFragmentsSave();
    return { ...last, deltas: [...(last.deltas ?? [])] };
  }

  /**
   * Drop the buffer a dream just consumed.
   *
   * The bumped generation is what makes this survive a reload overlap: a dying
   * sibling process still writes its pre-dream buffer, and rows from the old
   * cycle are dropped on merge instead of coming straight back in.
   */
  clearFragments(): void {
    this.fragments.fragments = [];
    // Bumping the cycle is what keeps a reload sibling from resurrecting the
    // traces this dream just archived: its rows carry the old generation.
    this.fragments.generation += 1;
    // Durable immediately: a dream consumed it, and a sibling pairing this with
    // an older buffer must see the stamp before it can write.
    this.fragmentsDirty = true;
    this.flush();
  }

  getLastActivityAt(): string | null {
    return this.fragments.lastActivityAt;
  }

  getLastDreamAt(): string | null {
    return this.state.lastDreamAt;
  }

  getTodayDreamCount(now = new Date(), triggerFilter?: "auto" | "manual"): number {
    // "Today" means the host's local calendar day. Slicing the UTC date would
    // put the daily cap's reset at 08:00 for a UTC+8 user.
    const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const nextDayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();
    return this.state.dreams.filter((d) => {
      if (triggerFilter && (d.trigger ?? "auto") !== triggerFilter) return false;
      const at = Date.parse(d.createdAt);
      return Number.isFinite(at) && at >= dayStart && at < nextDayStart;
    }).length;
  }

  listDreams(): LocalDream[] {
    return [...this.state.dreams];
  }

  getDream(id: string): LocalDream | undefined {
    return this.state.dreams.find((d) => d.id === id);
  }

  saveDream(
    input: Omit<LocalDream, "id" | "createdAt" | "imageFile" | "uploadState">,
    imageBytes: ImageBytes,
  ): LocalDream {
    this.refreshStateIfChanged();
    const id = randomUUID().slice(0, 12);
    const ext = mimeToExt(input.mimeType);
    const imageFile = `${id}.${ext}`;
    fs.mkdirSync(this.imagesDir, { recursive: true });
    fs.writeFileSync(path.join(this.imagesDir, imageFile), imageBytes);

    const createdAt = new Date().toISOString();
    const dream: LocalDream = {
      ...input,
      id,
      createdAt,
      imageFile,
      uploadState: "local",
    };

    this.state.dreams.unshift(dream);
    if (this.state.dreams.length > MAX_DREAMS) {
      const removed = this.state.dreams.splice(MAX_DREAMS);
      for (const old of removed) {
        this.deleteImageFile(old.imageFile);
      }
    }
    this.state.lastDreamAt = createdAt;
    this.saveState();
    return dream;
  }

  updateDreamUpload(
    id: string,
    patch: {
      uploadState: UploadState;
      specimenCode?: string;
      specimenUrl?: string;
      uploadedAt?: string;
      uploadError?: string;
      statusCheckedAt?: string;
    },
  ): LocalDream | undefined {
    this.refreshStateIfChanged();
    const dream = this.state.dreams.find((d) => d.id === id);
    if (!dream) return undefined;
    dream.uploadState = patch.uploadState;
    if (patch.specimenCode !== undefined) dream.specimenCode = patch.specimenCode;
    if (patch.specimenUrl !== undefined) dream.specimenUrl = patch.specimenUrl;
    if (patch.uploadedAt !== undefined) dream.uploadedAt = patch.uploadedAt;
    if (patch.statusCheckedAt !== undefined) dream.statusCheckedAt = patch.statusCheckedAt;
    dream.uploadError = patch.uploadError;
    this.saveState();
    return { ...dream };
  }

  readDreamImage(dream: LocalDream): ImageBytes | null {
    const safeName = path.basename(dream.imageFile);
    const fullPath = path.join(this.imagesDir, safeName);
    if (!fs.existsSync(fullPath)) return null;
    return new Uint8Array(fs.readFileSync(fullPath));
  }

  private deleteImageFile(fileName: string): void {
    try {
      const safeName = path.basename(fileName);
      const fullPath = path.join(this.imagesDir, safeName);
      if (fs.existsSync(fullPath)) fs.unlinkSync(fullPath);
    } catch {
      // Ignore cleanup failures
    }
  }

  getDreamKey(endpoint: string): DreamKeyRecord | null {
    if (!this.state.dreamKey) return null;
    if (this.state.dreamKey.endpoint !== endpoint) return null;
    return { ...this.state.dreamKey };
  }

  setDreamKey(record: DreamKeyRecord | null): void {
    this.refreshStateIfChanged();
    this.state.dreamKey = record;
    this.saveState();
  }
}

/** Later of two ISO instants; unparseable / missing values are ignored. */
function latestInstant(a: string | null | undefined, b: string | null | undefined): string | null {
  const at = typeof a === "string" ? Date.parse(a) : NaN;
  const bt = typeof b === "string" ? Date.parse(b) : NaN;
  if (Number.isFinite(at) && Number.isFinite(bt)) return at >= bt ? (a as string) : (b as string);
  if (Number.isFinite(at)) return a as string;
  if (Number.isFinite(bt)) return b as string;
  return null;
}

function traceRecency(fragment: MemoryFragment): number {
  const seen = Date.parse(fragment.lastSeenAt ?? "");
  if (Number.isFinite(seen)) return seen;
  const born = Date.parse(fragment.timestamp ?? "");
  return Number.isFinite(born) ? born : 0;
}

/** Rows written before cycles existed belong to the first one. */
function traceGeneration(fragment: MemoryFragment): number {
  const raw = fragment.generation;
  return typeof raw === "number" && Number.isFinite(raw) ? raw : 0;
}

function readGeneration(raw: unknown): number {
  const value = typeof raw === "string" ? Number(raw) : raw;
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.round(value) : 0;
}

/**
 * Union two copies of a buffer that were written concurrently.
 *
 * Fragments are append-only records, so the honest merge is the union by id —
 * and for a shared id the copy that has seen *more* (later `lastSeenAt`, more
 * folded samples) is the one to keep. Rows from an older cycle were already
 * consumed by a dream and are dropped from both sides.
 */
export function mergeFragments(
  local: MemoryFragment[],
  disk: MemoryFragment[],
  generation: number,
): MemoryFragment[] {
  const byId = new Map<string, MemoryFragment>();
  for (const fragment of [...disk, ...local]) {
    if (traceGeneration(fragment) < generation) continue;
    const existing = byId.get(fragment.id);
    if (!existing) {
      byId.set(fragment.id, fragment);
      continue;
    }
    const existingSeen = traceRecency(existing);
    const candidateSeen = traceRecency(fragment);
    if (
      candidateSeen > existingSeen ||
      (candidateSeen === existingSeen &&
        (fragment.samples ?? 0) + (fragment.deltas?.length ?? 0) >
          (existing.samples ?? 0) + (existing.deltas?.length ?? 0))
    ) {
      byId.set(fragment.id, fragment);
    }
  }
  return [...byId.values()].sort((a, b) => traceRecency(a) - traceRecency(b)).slice(-MAX_FRAGMENTS);
}

/** How far along a dream record is; the archive moves it forward over time. */
function dreamRevision(dream: LocalDream): number {
  const instants = [dream.createdAt, dream.uploadedAt, dream.statusCheckedAt]
    .map((value) => (typeof value === "string" ? Date.parse(value) : NaN))
    .filter((value) => Number.isFinite(value));
  return instants.length > 0 ? Math.max(...instants) : 0;
}

/** Union two copies of the journal, newest revision of a shared id wins. */
export function mergeDreams(local: LocalDream[], disk: LocalDream[]): LocalDream[] {
  const byId = new Map<string, LocalDream>();
  for (const dream of local) byId.set(dream.id, dream);
  for (const dream of disk) {
    const existing = byId.get(dream.id);
    if (!existing || dreamRevision(dream) >= dreamRevision(existing)) byId.set(dream.id, dream);
  }
  return [...byId.values()]
    .sort((a, b) => (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0))
    .slice(0, MAX_DREAMS);
}

/**
 * Bring a store created before the host told us where plugin data lives into the
 * right directory.
 *
 * `onResponse` has no way to know novadesk's plugin directory, so if a gateway
 * response lands before the host calls `server()`, the buffer is born in the
 * fallback home directory. The host then relocates it rather than either
 * silently adopting the wrong place or throwing the samples away.
 */
export function moveStoreData(fromDir: string, toDir: string): void {
  if (path.resolve(fromDir) === path.resolve(toDir)) return;
  try {
    fs.mkdirSync(toDir, { recursive: true });
    // `force: false` means a file already at the destination is never replaced.
    fs.cpSync(fromDir, toDir, { recursive: true, force: false, errorOnExist: false });
  } catch {
    // Best effort: the destination store will start from whatever made it.
  }
}
