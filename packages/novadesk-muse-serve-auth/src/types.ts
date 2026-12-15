/**
 * Shared types for novadesk-muse-serve-auth.
 *
 * Clean-room skeleton: types are written from the NovaDesk plugin docs
 * (usenovadesk.ai/docs/plugins) and the skeleton spec. No vendor code is
 * copied. Unknown values are omitted, never fabricated.
 */

export type AuthMode = "serve" | "device-code" | "cli-import" | "direct";

export interface PluginConfig {
  /** User-supplied, loopback-only base URL of the official `muse serve` endpoint. Required for serve mode. Never defaulted. */
  serveBaseURL?: string;
  /** User-supplied device-code OAuth issuer / device-code endpoint. Required for device-code and direct modes. Never defaulted. */
  deviceCodeUrl?: string;
  /** User-supplied OAuth token endpoint. Required for device-code and direct modes. Never defaulted. */
  tokenUrl?: string;
  /** User-supplied OAuth client id of the Muse CLI. Required for device-code and direct modes. Never committed as a default. */
  clientId?: string;
  /** User-supplied API-key mint endpoint. Required for device-code / cli-import / direct modes. Never defaulted. */
  mintUrl?: string;
  /** Explicit user consent for direct mode. Must be true; anything else refuses direct mode. */
  directModeConsent?: boolean;
  /** Show `-contributor` models in pickers. Default false. */
  showContributorModels?: boolean;
}

export interface StoredAuth {
  type?: string;
  key?: string;
  refresh?: string;
  access?: string;
  expires?: number;
  accountId?: string;
  email?: string;
  metadata?: Record<string, unknown>;
}

export interface ModelCapabilities {
  reasoning: boolean;
  toolcall: boolean;
  attachment: boolean;
  input: string[];
}

export interface ModelEntry {
  id: string;
  name: string;
  limit: { context: number; output: number; input?: number };
  capabilities: ModelCapabilities;
  /** Null = Meta publishes no per-token price; do not fabricate one. */
  cost: { input: number | null; output: number | null };
  variants: string[];
  /** Null = release date is not known / not published. Do not invent one. */
  release_date: string | null;
  status: "active" | "deprecated";
  deprecated: boolean;
  hidden: boolean;
  trainingDataUse?: boolean;
  trainingDataNote?: string;
}

export interface ModelCatalog {
  generatedAt: string;
  models: ModelEntry[];
  pricingNote?: string;
  source?: string;
}

export interface UsageWindowInput {
  name: string;
  /** Percent used, 0-100. Omit when unknown — never use 0 to mean "unknown". */
  used?: number;
  resetsAt?: string;
  resetSecs?: number;
  span?: number;
  display?: string;
  amount?: number;
  limit?: number;
  unit?: string;
  model?: string;
}

export interface UsageSnapshot {
  plan?: string;
  user?: string;
  until?: string;
  renew?: "auto" | "off";
  balance?: string;
  windows?: UsageWindowInput[];
}

export interface SubscriptionUsageEvent {
  weekly?: { used_percent?: number; resets_at?: string };
  window?: { used_percent?: number; resets_at?: string };
}

export type CodexTask = "edit" | "plan" | "refactor" | "review" | "default";

export type ReasoningEffort = "minimal" | "low" | "medium" | "high" | "max";
