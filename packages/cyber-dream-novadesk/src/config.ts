import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { PluginConfig } from "./types.ts";

export const DEFAULT_PORT = 3489;
export const DEFAULT_GATEWAY_URL = "http://127.0.0.1:3425";
export const DEFAULT_CYBER_DREAM_URL = "https://cyber-dream.gyteng.com";
export const INTERNAL_SYNTHESIS_HEADER = "X-Cyber-Dream-Internal";
export const INTERNAL_SYNTHESIS_SENTINEL = "[CYBER_DREAM_REM_SYNTHESIS]";
/**
 * Proof that a JSON API call comes from our own sidebar page rather than from
 * some page that happens to be able to reach 127.0.0.1.
 *
 * The primary proof is the client token in the query string. It has to travel in
 * the URL rather than in a header because the page may be served through the
 * host's service proxy, which is free to drop headers it does not recognise.
 * A cross-origin page cannot read the token (it lives in this page's own
 * markup, which that page cannot see), so knowing it is what proves the caller
 * is our page.
 *
 * The token is persisted per dataDir in `DreamStore` rather than regenerated on
 * every process start, so plugin updates / reloads do not invalidate an
 * already-open sidebar page.
 *
 * The custom header and the browser's `Sec-Fetch-Site` are accepted as
 * alternates for callers that do not go through a proxy. `Origin` alone is
 * never accepted: a sandboxed iframe or a `file://` document arrives as
 * `Origin: null`, which any page can present, so it identifies nobody.
 */
export const CLIENT_AUTH_HEADER = "X-Cyber-Dream-Client";
export const CLIENT_AUTH_VALUE = "1";
export const CLIENT_TOKEN_PARAM = "c";

/** How high the daily auto-dream cap may go; the settings input stops where this does. */
export const MAX_DREAMS_PER_DAY = 24;

/**
 * How long one conversation may keep absorbing samples.
 *
 * A single client sends identical-looking traffic for hours (same agent, same
 * model, usually no cwd), so silence alone cannot separate its conversations —
 * and someone who works without long breaks would stay in session #1 all day,
 * leaving the `minSessions` gate permanently unsatisfiable. An episode is
 * therefore also capped in wall-clock time, which is what makes "sessions" mean
 * "sittings" rather than "the whole day".
 */
export const DEFAULT_SESSION_MAX_MINUTES = 60;
export const MIN_SESSION_MAX_MINUTES = 5;
export const MAX_SESSION_MAX_MINUTES = 720;

/**
 * The four trigger gates are one decision, not four: "how easily should a dream
 * happen?" Exposing them separately made the panel ask the user to hold a
 * consistency they cannot see (a trace count means nothing without the session
 * and span floors next to it). So the panel offers a single sensitivity choice
 * and writes the gates underneath; `normalizeConfig` still accepts the
 * individual numbers, which is what makes a hand-tuned setup possible at all.
 */
export type DreamSensitivity = "sensitive" | "standard" | "sparse";

export interface SensitivityPreset {
  minFragments: number;
  minSessions: number;
  minSpanMinutes: number;
  idleMinutes: number;
  sessionGapMinutes: number;
}

export const DREAM_SENSITIVITY_PRESETS: Record<DreamSensitivity, SensitivityPreset> = {
  // Easily satisfied: one conversation that ran a few minutes is already a dream.
  sensitive: {
    minFragments: 5,
    minSessions: 1,
    minSpanMinutes: 10,
    idleMinutes: 10,
    sessionGapMinutes: 30,
  },
  standard: {
    minFragments: 12,
    minSessions: 2,
    minSpanMinutes: 30,
    idleMinutes: 15,
    sessionGapMinutes: 30,
  },
  // Deliberately rare: needs several separate sittings spread over hours.
  sparse: {
    minFragments: 25,
    minSessions: 3,
    minSpanMinutes: 120,
    idleMinutes: 30,
    sessionGapMinutes: 45,
  },
};

export type SensitivityChoice = DreamSensitivity | "custom";

/** Which preset the current numbers came from, or `custom` once they diverge. */
export function resolveSensitivity(cfg: SensitivityPreset): SensitivityChoice {
  for (const key of Object.keys(DREAM_SENSITIVITY_PRESETS) as DreamSensitivity[]) {
    const preset = DREAM_SENSITIVITY_PRESETS[key];
    if (
      preset.minFragments === cfg.minFragments &&
      preset.minSessions === cfg.minSessions &&
      preset.minSpanMinutes === cfg.minSpanMinutes &&
      preset.idleMinutes === cfg.idleMinutes &&
      preset.sessionGapMinutes === cfg.sessionGapMinutes
    ) {
      return key;
    }
  }
  return "custom";
}

export const DEFAULT_SENSITIVITY: DreamSensitivity = "standard";

export const DEFAULT_CONFIG: PluginConfig = {
  port: DEFAULT_PORT,
  gatewayUrl: DEFAULT_GATEWAY_URL,
  gatewayApiKey: "",
  cyberDreamUrl: DEFAULT_CYBER_DREAM_URL,
  autoDreamEnabled: true,
  autoUploadEnabled: false,
  ...DREAM_SENSITIVITY_PRESETS[DEFAULT_SENSITIVITY],
  sessionMaxMinutes: DEFAULT_SESSION_MAX_MINUTES,
  maxDreamsPerDay: 1,
  textModel: "",
  imageModel: "",
};

function clampInt(val: unknown, fallback: number, min: number, max: number): number {
  const n = typeof val === "string" ? Number(val.trim()) : Number(val);
  if (!Number.isFinite(n)) return fallback;
  const rounded = Math.round(n);
  return Math.max(min, Math.min(max, rounded));
}

function cleanUrl(val: unknown, fallback: string): string {
  if (typeof val !== "string") return fallback;
  const trimmed = val.trim().replace(/\/+$/, "");
  if (!trimmed) return fallback;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return fallback;
    return parsed.origin + parsed.pathname.replace(/\/+$/, "");
  } catch {
    return fallback;
  }
}

function cleanString(val: unknown, fallback: string, maxLen = 128): string {
  if (typeof val !== "string") return fallback;
  return val.trim().slice(0, maxLen);
}

function candidateNovaDeskSettingsPaths(novadeskDir?: string): string[] {
  const paths: string[] = [];
  if (novadeskDir) paths.push(path.join(novadeskDir, "settings.json"));
  paths.push(path.join(os.homedir(), ".config", "novadesk", "settings.json"));
  if (process.env.APPDATA) {
    paths.push(path.join(process.env.APPDATA, "novadesk", "settings.json"));
  }
  return Array.from(new Set(paths));
}

function readNovaDeskSettings(novadeskDir?: string): Record<string, unknown> | null {
  for (const settingsPath of candidateNovaDeskSettingsPaths(novadeskDir)) {
    try {
      if (fs.existsSync(settingsPath)) {
        return JSON.parse(fs.readFileSync(settingsPath, "utf8")) as Record<string, unknown>;
      }
    } catch {
      // Try next candidate
    }
  }
  return null;
}

/**
 * Try to discover novadesk's gateway port from novadesk's settings.json if present.
 */
export function discoverGatewayUrl(novadeskDir?: string): string {
  if (process.env.NOVADESK_GATEWAY_URL) {
    return cleanUrl(process.env.NOVADESK_GATEWAY_URL, DEFAULT_GATEWAY_URL);
  }
  const raw = readNovaDeskSettings(novadeskDir);
  if (raw) {
    const port = clampInt(raw.port ?? raw.gatewayPort, 0, 1, 65535);
    if (port > 0) return `http://127.0.0.1:${port}`;
  }
  return DEFAULT_GATEWAY_URL;
}

/**
 * Read novadesk's configured default image generation model (`imageGen` in settings.json).
 * Returns "" when unset or explicitly turned "off".
 */
export function discoverNovaDeskImageModel(novadeskDir?: string): string {
  const raw = readNovaDeskSettings(novadeskDir);
  const imageGen = typeof raw?.imageGen === "string" ? raw.imageGen.trim() : "";
  if (!imageGen || imageGen.toLowerCase() === "off") return "";
  return imageGen;
}

/**
 * Read novadesk's configured UI language (`lang` in settings.json). Returns "" when
 * unset. The value may be a concrete locale ("zh-CN") or the literal "system".
 */
export function discoverNovaDeskLanguage(novadeskDir?: string): string {
  const raw = readNovaDeskSettings(novadeskDir);
  return typeof raw?.lang === "string" ? raw.lang.trim() : "";
}

/**
 * Where the host said this plugin's data lives, as a last-resort pointer.
 *
 * `server()` is handed novadesk's plugin directory; `onResponse` is not. If a
 * gateway response arrives before the host boots the service, the buffer would
 * otherwise be born in the fallback home directory and the two entry points
 * would disagree about where "the plugin's state" is. Recording the answer lets
 * whichever entry point runs second find the same directory.
 */
const DATA_DIR_POINTER = path.join(os.homedir(), ".cyber-dream-novadesk-dir");

function rememberDataDir(dataDir: string): void {
  try {
    fs.writeFileSync(DATA_DIR_POINTER, dataDir, "utf8");
  } catch {
    // A missing pointer only costs an extra relocation on the next start.
  }
}

function readDataDirPointer(): string | null {
  try {
    const recorded = fs.readFileSync(DATA_DIR_POINTER, "utf8").trim();
    return recorded && path.isAbsolute(recorded) ? recorded : null;
  } catch {
    return null;
  }
}

export function resolveDataDir(novadeskDir?: string): string {
  if (process.env.CYBER_DREAM_DATA_DIR) {
    return path.resolve(process.env.CYBER_DREAM_DATA_DIR);
  }
  if (novadeskDir) {
    const dataDir = path.join(novadeskDir, "plugins-data", "cyber-dream-novadesk");
    rememberDataDir(dataDir);
    return dataDir;
  }
  return readDataDirPointer() ?? path.join(os.homedir(), ".cyber-dream-novadesk");
}

export function normalizeConfig(
  input: Partial<Record<string, unknown>> | undefined,
  base: PluginConfig = DEFAULT_CONFIG,
): PluginConfig {
  const src = input ?? {};

  return {
    port: clampInt(src.port, base.port, 1, 65535),
    gatewayUrl: cleanUrl(src.gatewayUrl, base.gatewayUrl),
    gatewayApiKey: cleanString(src.gatewayApiKey, base.gatewayApiKey, 256),
    cyberDreamUrl: cleanUrl(src.cyberDreamUrl, base.cyberDreamUrl),
    autoDreamEnabled:
      typeof src.autoDreamEnabled === "boolean" ? src.autoDreamEnabled : base.autoDreamEnabled,
    autoUploadEnabled:
      typeof src.autoUploadEnabled === "boolean" ? src.autoUploadEnabled : base.autoUploadEnabled,
    minFragments: clampInt(src.minFragments, base.minFragments, 1, 50),
    // Breadth knobs are advanced-only (set through `api/config`), but they still
    // need the same clamps so a hand-edited state.json cannot wedge the trigger.
    minSessions: clampInt(src.minSessions, base.minSessions, 1, 20),
    minSpanMinutes: clampInt(src.minSpanMinutes, base.minSpanMinutes, 0, 1440),
    sessionGapMinutes: clampInt(src.sessionGapMinutes, base.sessionGapMinutes, 1, 240),
    sessionMaxMinutes: clampInt(
      src.sessionMaxMinutes,
      base.sessionMaxMinutes,
      MIN_SESSION_MAX_MINUTES,
      MAX_SESSION_MAX_MINUTES,
    ),
    idleMinutes: clampInt(src.idleMinutes, base.idleMinutes, 1, 1440),
    maxDreamsPerDay: clampInt(src.maxDreamsPerDay, base.maxDreamsPerDay, 1, MAX_DREAMS_PER_DAY),
    textModel: cleanString(src.textModel, base.textModel, 128),
    imageModel: cleanString(src.imageModel, base.imageModel, 128),
  };
}

export function mimeToExt(mimeType: "image/png" | "image/jpeg" | "image/webp"): "png" | "jpg" | "webp" {
  if (mimeType === "image/jpeg") return "jpg";
  if (mimeType === "image/webp") return "webp";
  return "png";
}

export async function fetchWithTimeout(
  fetchFn: typeof fetch,
  input: string | URL | Request,
  init: RequestInit | undefined,
  timeoutMs: number,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error(`Request timed out after ${timeoutMs}ms`)), timeoutMs);
  if (typeof timer === "object" && "unref" in timer) {
    timer.unref();
  }

  const callerSignal = init?.signal;
  if (callerSignal) {
    if (callerSignal.aborted) {
      controller.abort(callerSignal.reason);
    } else {
      callerSignal.addEventListener("abort", () => controller.abort(callerSignal.reason), { once: true });
    }
  }

  try {
    return await fetchFn(input, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}
