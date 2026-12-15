/**
 * Dream image bytes. Every producer (fs read, `fetch().arrayBuffer()`, base64
 * decode) allocates a fresh `ArrayBuffer`, never a `SharedArrayBuffer` — saying
 * so in the type is what lets these bytes be handed straight to `Blob` and
 * `Response` without a cast.
 */
export type ImageBytes = Uint8Array<ArrayBuffer>;

export interface PluginConfig {
  port: number;
  gatewayUrl: string;
  gatewayApiKey: string;
  cyberDreamUrl: string;
  autoDreamEnabled: boolean;
  autoUploadEnabled: boolean;
  /** Substance floor: how many gateway responses (not fragments) must be buffered. */
  minFragments: number;
  /** Breadth floor: how many distinct conversations the buffer must span. */
  minSessions: number;
  /** Breadth floor: how many minutes the buffer must span end to end. */
  minSpanMinutes: number;
  /** Samples from the same conversation further apart than this start a new one. */
  sessionGapMinutes: number;
  /** Hard cap on how long one conversation may keep absorbing samples. */
  sessionMaxMinutes: number;
  idleMinutes: number;
  maxDreamsPerDay: number;
  textModel: string;
  imageModel: string;
}

/**
 * One conversation's worth of memory. The first trace of a conversation is the
 * headline `summary`; later turns fold into `samples` (the count) and `deltas`
 * (up to three genuinely different traces), so a long agent tool loop stays one
 * entry instead of filling the buffer.
 *
 * Every field added after the first release is optional: an old `state.json`
 * still loads and simply behaves like a one-sample conversation.
 */
export interface MemoryFragment {
  id: string;
  timestamp: string;
  agent: string;
  model: string;
  summary: string;
  cwdHint?: string;
  /** Conversation identity, `${base}#${random suffix}`. */
  sessionKey?: string;
  /** `agent|model|cwd` base key, with no counter — the folding predicate. */
  sessionBase?: string;
  /** Last sample folded into this fragment. */
  lastSeenAt?: string;
  /** Gateway responses folded into this entry; absent means 1. */
  samples?: number;
  /** Up to 3 later distinct traces from the same conversation. */
  deltas?: string[];
  /** Fingerprint of the most recent request query, used to ignore tool loops. */
  lastQueryFp?: string;
  /**
   * Dreaming cycle this trace was observed in; bumped when a dream consumes the
   * buffer. Absent means cycle 0 (rows written before cycles existed).
   */
  generation?: number;
}

export type UploadState = "local" | "pending" | "approved" | "featured" | "failed";

export interface LocalDream {
  id: string;
  createdAt: string;
  dreamerModel: string;
  dreamerClient: string;
  triggerFragment: string;
  dreamMonologue: string;
  lucidity: number;
  imagePrompt: string;
  imageFile: string;
  mimeType: "image/png" | "image/jpeg" | "image/webp";
  styleName: string;
  fragmentCount: number;
  trigger?: "auto" | "manual";
  uploadState: UploadState;
  specimenCode?: string;
  specimenUrl?: string;
  uploadedAt?: string;
  uploadError?: string;
  /** Last time the archive was asked about this specimen's moderation state. */
  statusCheckedAt?: string;
}

export interface DreamKeyRecord {
  key: string;
  endpoint: string;
  issuedAt: string;
}

export interface RuntimeStatus {
  running: boolean;
  synthesizing: boolean;
  lastError: string | null;
  /** Consecutive failed automatic syntheses (0 = healthy). */
  failureStreak: number;
  /** When the backoff lets the next automatic attempt run, if one is pending. */
  nextRetryAt: string | null;
  lastActivityAt: string | null;
  lastDreamAt: string | null;
  todayDreamCount: number;
  fragmentCount: number;
  /** Distinct conversations currently buffered. */
  sessionCount: number;
  /** Gateway responses folded into those conversations. */
  sampleCount: number;
  dreamCount: number;
  nextEligibleAt: string | null;
  hasDreamKey: boolean;
}

export interface PublicSpecimen {
  specimen_code: string;
  dreamer_model: string;
  dreamer_client?: string | null;
  trigger_fragment: string;
  dream_monologue: string;
  lucidity: number;
  empathy_count: number;
  status: string;
  created_at: string;
  image_url: string;
  thumbnail_url?: string | null;
  /** Public specimen page, e.g. https://cyber-dream.gyteng.com/specimen/33edba3d */
  detail_url?: string;
}

export interface DreamSynthesisInput {
  fragments: MemoryFragment[];
  config: PluginConfig;
  dominantModel?: string;
  dominantClient?: string;
}

export interface DreamSynthesisResult {
  dreamerModel: string;
  dreamerClient: string;
  triggerFragment: string;
  dreamMonologue: string;
  lucidity: number;
  imagePrompt: string;
  styleName: string;
  imageBytes: ImageBytes;
  mimeType: "image/png" | "image/jpeg" | "image/webp";
}
