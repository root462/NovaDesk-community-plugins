import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { EngineMode, PluginConfig } from "./types.ts";

export const DEFAULT_CONFIG: Readonly<PluginConfig> = {
  idleTimeoutSec: 300,
  maxActiveG4: 2,
  basePort: 18081,
  bootTimeoutSec: 1200,
  driveCacheDir: "/content/drive/MyDrive/novadesk-qwen4-cache",
  modelRepo: "yanauto/Qwen4-35B-A3B-Heretic-NVFP4-Dense8-Infernix",
  infernixFile: "Qwen4-35B-A3B-Heretic-NVFP4-Dense8-Infernix.infernix",
  ngramFile: "Qwen4-35B-A3B-NVFP4-Infernix.ngram",
  fallbackRepo: "dealignai/Qwen4-35B-A3B-UNCENSORED-NVFP4",
  engine: "auto",
  maxInfernixConcurrency: 2,
  sshKeyPath: "~/.ssh/id_ed25519",
  colabBin: "colab",
  proxyUrl: "",
  oauthClientId: "",
  oauthClientSecret: "",
};

export function expandHomePath(inputPath: string): string {
  const trimmed = inputPath.trim();
  if (trimmed === "~") return os.homedir();
  if (trimmed.startsWith("~/") || trimmed.startsWith("~\\")) {
    return path.join(os.homedir(), trimmed.slice(2));
  }
  return trimmed;
}

function isExecutableFile(filePath: string): boolean {
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) return false;
    if (process.platform === "win32") return true;
    fs.accessSync(filePath, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function resolveColabBinPath(rawBin: string): string {
  const expanded = expandHomePath(rawBin || DEFAULT_CONFIG.colabBin);
  if (expanded.includes("/") || expanded.includes("\\")) {
    return expanded;
  }
  const pathEnv = process.env.PATH || "";
  for (const dir of pathEnv.split(path.delimiter)) {
    if (!dir) continue;
    const candidate = path.join(dir, expanded);
    if (isExecutableFile(candidate)) return candidate;
  }
  if (expanded === "colab") {
    const localFallback = path.join(os.homedir(), ".local", "bin", "colab");
    if (isExecutableFile(localFallback)) return localFallback;
    const venvFallback = path.join(
      os.homedir(),
      ".local",
      "share",
      "colab-cli-venv",
      "bin",
      "colab",
    );
    if (isExecutableFile(venvFallback)) return venvFallback;
  }
  return expanded;
}

function asInt(value: unknown, fallback: number, min: number, max: number): number {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(n)));
}

function asNonEmptyString(value: unknown, fallback: string): string {
  if (typeof value !== "string") return fallback;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : fallback;
}

function asStringAllowEmpty(value: unknown, fallback: string): string {
  if (typeof value !== "string") return fallback;
  return value.trim();
}

function asEngine(value: unknown, fallback: EngineMode): EngineMode {
  if (value === "auto" || value === "infernix" || value === "sglang") return value;
  return fallback;
}

export function resolveConfig(raw?: Record<string, unknown>): PluginConfig {
  const o = raw && typeof raw === "object" ? raw : {};
  return {
    idleTimeoutSec: asInt(o.idleTimeoutSec, DEFAULT_CONFIG.idleTimeoutSec, 30, 86400),
    maxActiveG4: asInt(o.maxActiveG4, DEFAULT_CONFIG.maxActiveG4, 1, 32),
    basePort: asInt(o.basePort, DEFAULT_CONFIG.basePort, 1024, 60000),
    bootTimeoutSec: asInt(o.bootTimeoutSec, DEFAULT_CONFIG.bootTimeoutSec, 60, 7200),
    driveCacheDir: asNonEmptyString(o.driveCacheDir, DEFAULT_CONFIG.driveCacheDir),
    modelRepo: asNonEmptyString(o.modelRepo, DEFAULT_CONFIG.modelRepo),
    infernixFile: asNonEmptyString(o.infernixFile, DEFAULT_CONFIG.infernixFile),
    ngramFile: asNonEmptyString(o.ngramFile, DEFAULT_CONFIG.ngramFile),
    fallbackRepo: asNonEmptyString(o.fallbackRepo, DEFAULT_CONFIG.fallbackRepo),
    engine: asEngine(o.engine, DEFAULT_CONFIG.engine),
    maxInfernixConcurrency: asInt(
      o.maxInfernixConcurrency,
      DEFAULT_CONFIG.maxInfernixConcurrency,
      1,
      8,
    ),
    sshKeyPath: expandHomePath(asNonEmptyString(o.sshKeyPath, DEFAULT_CONFIG.sshKeyPath)),
    colabBin: resolveColabBinPath(asNonEmptyString(o.colabBin, DEFAULT_CONFIG.colabBin)),
    proxyUrl: asStringAllowEmpty(o.proxyUrl, DEFAULT_CONFIG.proxyUrl),
    oauthClientId: asStringAllowEmpty(o.oauthClientId, DEFAULT_CONFIG.oauthClientId),
    oauthClientSecret: asStringAllowEmpty(o.oauthClientSecret, DEFAULT_CONFIG.oauthClientSecret),
  };
}

export class AsyncSemaphore {
  private readonly limit: number;
  private active = 0;
  private readonly waiters: Array<() => void> = [];

  constructor(limit: number) {
    this.limit = Math.max(1, Math.floor(limit));
  }

  async acquire(signal?: AbortSignal): Promise<() => void> {
    if (signal?.aborted) {
      throw signal.reason ?? new DOMException("Aborted", "AbortError");
    }
    if (this.active < this.limit) {
      this.active++;
      return this.makeReleaser();
    }
    return new Promise<() => void>((resolve, reject) => {
      const entry = () => {
        if (signal) signal.removeEventListener("abort", onAbort);
        this.active++;
        resolve(this.makeReleaser());
      };
      const onAbort = () => {
        const idx = this.waiters.indexOf(entry);
        if (idx >= 0) this.waiters.splice(idx, 1);
        reject(signal?.reason ?? new DOMException("Aborted", "AbortError"));
      };
      if (signal) signal.addEventListener("abort", onAbort, { once: true });
      this.waiters.push(entry);
    });
  }

  async run<T>(fn: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    const release = await this.acquire(signal);
    try {
      return await fn();
    } finally {
      release();
    }
  }

  private makeReleaser(): () => void {
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.active = Math.max(0, this.active - 1);
      const next = this.waiters.shift();
      if (next) next();
    };
  }
}

export function isLoopbackUrl(input: string | URL): boolean {
  try {
    const u = input instanceof URL ? input : new URL(input);
    const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, "");
    return (
      host === "localhost" ||
      host.endsWith(".localhost") ||
      host === "::1" ||
      /^127\./.test(host)
    );
  } catch {
    return false;
  }
}

export interface ProxyFetchInit extends RequestInit {
  proxy?: string;
}

/**
 * Proxy-aware fetch compatible with NovaDesk's host.js fetch wrapper:
 * - Loopback addresses ALWAYS omit `proxy` so host.js connects directly.
 * - Remote addresses use explicit `proxyUrl` when configured (unless `"direct"`, which forces no proxy,
 *   or `""`, which defers to NovaDesk's provider/account/global proxy).
 */
export function proxyFetch(
  url: string | URL,
  init: RequestInit | undefined,
  proxyUrl: string,
): Promise<Response> {
  if (isLoopbackUrl(url)) {
    return fetch(url, init);
  }
  const trimmed = proxyUrl.trim();
  if (!trimmed) {
    return fetch(url, init);
  }
  const opts: ProxyFetchInit = { ...(init ?? {}) };
  if (trimmed.toLowerCase() === "direct") {
    // Setting `"proxy" in opts` to undefined tells host.js hop() to bypass proxyFor() and connect directly.
    opts.proxy = undefined;
  } else {
    opts.proxy = trimmed;
  }
  return fetch(url, opts as RequestInit);
}

export function stripXssiPrefix(text: string): string {
  const trimmed = text.trimStart();
  if (trimmed.startsWith(")]}'")) {
    const nl = trimmed.indexOf("\n");
    return nl >= 0 ? trimmed.slice(nl + 1) : trimmed.slice(4);
  }
  return text;
}

export function sanitizeShellToken(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`;
}

export function truncateText(value: string, maxChars: number): string {
  const clean = value.replace(/\s+/g, " ").trim();
  if (clean.length <= maxChars) return clean;
  return clean.slice(0, Math.max(0, maxChars - 1)) + "…";
}
