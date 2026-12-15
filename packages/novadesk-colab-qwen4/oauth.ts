import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { proxyFetch, resolveColabBinPath, stripXssiPrefix, truncateText } from "./config.ts";
import {
  COLAB_ASSIGNMENTS_URL,
  COLAB_CCU_INFO_URL,
  COLAB_CLIENT_AGENT,
  COLAB_OAUTH_AUTH_URI,
  COLAB_OAUTH_REDIRECT_URI,
  COLAB_OAUTH_SCOPES,
  COLAB_OAUTH_TOKEN_URI,
  COLAB_OAUTH_USERINFO_URI,
  SignInExpiredError,
  type CcuInfo,
  type ColabAssignment,
  type ColabOAuthClient,
  type PluginConfig,
} from "./types.ts";

export interface TokenExchangeResult {
  access: string;
  refresh?: string;
  expires: number;
  scope?: string;
}

export interface GoogleUserInfo {
  email: string;
  sub: string;
  name?: string;
}

export interface AuthorizeSession {
  url: string;
  codeVerifier: string;
  codeChallenge: string;
  state: string;
}

interface RawOAuthConfigFile {
  installed?: {
    client_id?: string;
    client_secret?: string;
    auth_uri?: string;
    token_uri?: string;
  };
  web?: {
    client_id?: string;
    client_secret?: string;
    auth_uri?: string;
    token_uri?: string;
  };
  client_id?: string;
  client_secret?: string;
  auth_uri?: string;
  token_uri?: string;
}

let cachedOAuthClient: { cacheKey: string; client: ColabOAuthClient } | null = null;

export function clearCachedOAuthClient(): void {
  cachedOAuthClient = null;
}

function parseOAuthConfigPayload(rawText: string, source: string): ColabOAuthClient | null {
  let parsed: RawOAuthConfigFile;
  try {
    parsed = JSON.parse(rawText) as RawOAuthConfigFile;
  } catch {
    return null;
  }
  const block = parsed?.installed ?? parsed?.web ?? parsed;
  const clientId = typeof block?.client_id === "string" ? block.client_id.trim() : "";
  const clientSecret = typeof block?.client_secret === "string" ? block.client_secret.trim() : "";
  if (!clientId || !clientSecret) return null;
  const authUri =
    typeof block?.auth_uri === "string" && block.auth_uri.trim()
      ? block.auth_uri.trim()
      : COLAB_OAUTH_AUTH_URI;
  const tokenUri =
    typeof block?.token_uri === "string" && block.token_uri.trim()
      ? block.token_uri.trim()
      : COLAB_OAUTH_TOKEN_URI;
  return { clientId, clientSecret, authUri, tokenUri, source };
}

function tryReadOAuthConfigFile(filePath: string): ColabOAuthClient | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, "utf8");
    return parseOAuthConfigPayload(raw, filePath);
  } catch {
    return null;
  }
}

function extractShebangPython(scriptPath: string): string | null {
  try {
    const fd = fs.openSync(scriptPath, "r");
    try {
      const buf = Buffer.alloc(512);
      const n = fs.readSync(fd, buf, 0, buf.length, 0);
      const firstLine = buf.subarray(0, n).toString("utf8").split(/\r?\n/, 1)[0]?.trim() ?? "";
      if (!firstLine.startsWith("#!")) return null;
      const body = firstLine.slice(2).trim();
      if (!body) return null;
      const parts = body.split(/\s+/);
      if (parts[0] === "/usr/bin/env" && parts[1]) return parts[1];
      return parts[0] || null;
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return null;
  }
}

function findBundledOAuthConfigInVenv(venvRoot: string): ColabOAuthClient | null {
  const libDirs = [path.join(venvRoot, "lib"), path.join(venvRoot, "lib64")];
  for (const libDir of libDirs) {
    let entries: string[];
    try {
      entries = fs.readdirSync(libDir);
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.startsWith("python")) continue;
      const candidate = path.join(libDir, entry, "site-packages", "colab_cli", "oauth_config.json");
      const found = tryReadOAuthConfigFile(candidate);
      if (found) return found;
    }
  }
  const winCandidate = path.join(venvRoot, "Lib", "site-packages", "colab_cli", "oauth_config.json");
  return tryReadOAuthConfigFile(winCandidate);
}

function tryLoadOAuthConfigViaPython(pythonBin: string): ColabOAuthClient | null {
  try {
    const res = spawnSync(
      pythonBin,
      [
        "-c",
        "import importlib.resources as r; print(r.files('colab_cli').joinpath('oauth_config.json').read_text(encoding='utf-8'))",
      ],
      {
        stdio: ["ignore", "pipe", "pipe"],
        encoding: "utf8",
        timeout: 5000,
      },
    );
    if (res.status !== 0 || !res.stdout) return null;
    return parseOAuthConfigPayload(res.stdout, `python:${pythonBin}`);
  } catch {
    return null;
  }
}

/**
 * Dynamically resolves Google Colab CLI's OAuth client credentials at runtime (ZERO hardcoded secrets):
 * 1. Explicit plugin options (`oauthClientId` / `oauthClientSecret`) or env (`COLAB_OAUTH_CLIENT_ID` / `COLAB_OAUTH_CLIENT_SECRET`)
 * 2. User override file `~/.colab-cli-oauth-config.json`
 * 3. Bundled `colab_cli/oauth_config.json` inside the installed `google-colab-cli` package
 */
export function resolveColabOAuthClient(cfg?: Partial<PluginConfig>): ColabOAuthClient {
  const optId = (cfg?.oauthClientId || process.env.COLAB_OAUTH_CLIENT_ID || "").trim();
  const optSecret = (cfg?.oauthClientSecret || process.env.COLAB_OAUTH_CLIENT_SECRET || "").trim();
  const colabBin = resolveColabBinPath(cfg?.colabBin || "colab");
  const cacheKey = `${optId}\0${optSecret}\0${colabBin}`;

  if (cachedOAuthClient && cachedOAuthClient.cacheKey === cacheKey) {
    return cachedOAuthClient.client;
  }

  // 1. Explicit options / environment variables.
  if (optId && optSecret) {
    const client: ColabOAuthClient = {
      clientId: optId,
      clientSecret: optSecret,
      authUri: COLAB_OAUTH_AUTH_URI,
      tokenUri: COLAB_OAUTH_TOKEN_URI,
      source: cfg?.oauthClientId ? "plugin-options" : "env",
    };
    cachedOAuthClient = { cacheKey, client };
    return client;
  }

  // 2. User custom config (~/.colab-cli-oauth-config.json).
  const userConfigFile = path.join(os.homedir(), ".colab-cli-oauth-config.json");
  const fromUserFile = tryReadOAuthConfigFile(userConfigFile);
  if (fromUserFile) {
    cachedOAuthClient = { cacheKey, client: fromUserFile };
    return fromUserFile;
  }

  // 3. Installed google-colab-cli package (filesystem traversal first, then Python importlib.resources).
  const binCandidates = new Set<string>([
    colabBin,
    path.join(os.homedir(), ".local", "bin", "colab"),
    path.join(os.homedir(), ".local", "share", "colab-cli-venv", "bin", "colab"),
  ]);
  const pythonCandidates = new Set<string>();

  for (const binPath of binCandidates) {
    let realPath = binPath;
    try {
      if (fs.existsSync(binPath)) {
        realPath = fs.realpathSync(binPath);
      }
    } catch {
      // Keep original path.
    }
    if (fs.existsSync(realPath)) {
      const venvRoot = path.dirname(path.dirname(realPath));
      const found = findBundledOAuthConfigInVenv(venvRoot);
      if (found) {
        cachedOAuthClient = { cacheKey, client: found };
        return found;
      }
      const shebangPy = extractShebangPython(realPath);
      if (shebangPy) {
        pythonCandidates.add(shebangPy);
        try {
          const pyReal = fs.existsSync(shebangPy) ? fs.realpathSync(shebangPy) : shebangPy;
          const pyVenv = path.dirname(path.dirname(pyReal));
          const foundViaPy = findBundledOAuthConfigInVenv(pyVenv);
          if (foundViaPy) {
            cachedOAuthClient = { cacheKey, client: foundViaPy };
            return foundViaPy;
          }
        } catch {
          // Continue to subprocess fallback.
        }
      }
    }
  }

  pythonCandidates.add("python3");
  for (const pyBin of pythonCandidates) {
    const found = tryLoadOAuthConfigViaPython(pyBin);
    if (found) {
      cachedOAuthClient = { cacheKey, client: found };
      return found;
    }
  }

  throw new Error(
    "google-colab-cli OAuth config (colab_cli/oauth_config.json) not found. " +
      "Install google-colab-cli first (`pip install git+https://github.com/googlecolab/google-colab-cli.git` in a Python 3.12+ venv and link `colab` to ~/.local/bin/colab or set `colabBin`), " +
      "or set `oauthClientId`/`oauthClientSecret` in plugin options. " +
      "/ 未找到 google-colab-cli 的 OAuth 配置，请先安装 google-colab-cli 并确保 colab 在 PATH 或 ~/.local/bin/colab 中可用。",
  );
}

/**
 * Generates an RFC 7636 S256 PKCE + state Google OAuth authorization session matching
 * `google-colab-cli`'s `InstalledAppFlow` (`_run_remote_flow`).
 * Google requires PKCE (`code_challenge` + `code_challenge_method=S256`) on
 * `https://sdk.cloud.google.com/applicationdefaultauthcode.html` or returns `redirect_uri_mismatch`.
 */
export function createAuthorizeSession(cfg?: Partial<PluginConfig>): AuthorizeSession {
  const oauthClient = resolveColabOAuthClient(cfg);
  const codeVerifier = randomBytes(64).toString("base64url");
  const codeChallenge = createHash("sha256").update(codeVerifier).digest("base64url");
  const state = randomBytes(24).toString("base64url");

  const params = new URLSearchParams({
    response_type: "code",
    client_id: oauthClient.clientId,
    redirect_uri: COLAB_OAUTH_REDIRECT_URI,
    scope: COLAB_OAUTH_SCOPES.join(" "),
    state,
    code_challenge: codeChallenge,
    code_challenge_method: "S256",
    prompt: "consent",
    token_usage: "remote",
    access_type: "offline",
  });

  return {
    url: `${oauthClient.authUri}?${params.toString()}`,
    codeVerifier,
    codeChallenge,
    state,
  };
}

export function buildAuthorizeUrl(cfg?: Partial<PluginConfig>): string {
  return createAuthorizeSession(cfg).url;
}

/**
 * Extracts an OAuth authorization code from either a raw pasted code or a full redirect URL
 * (supporting both query `?code=...` and hash `#code=...` forms).
 */
export function extractAuthCode(rawInput: string): string {
  let trimmed = (rawInput ?? "").trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    trimmed = trimmed.slice(1, -1).trim();
  }
  if (!trimmed) return "";

  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const u = new URL(trimmed);
      const qCode = u.searchParams.get("code");
      if (qCode) return qCode.trim();
      const hash = u.hash.replace(/^#/, "");
      if (hash) {
        const hashQuery = hash.includes("?") ? hash.slice(hash.indexOf("?") + 1) : hash;
        const hCode = new URLSearchParams(hashQuery).get("code");
        if (hCode) return hCode.trim();
      }
    } catch {
      // Fall through to regex/raw extraction.
    }
  }

  const paramMatch = trimmed.match(/(?:^|[?&#])code=([^&#\s]+)/i);
  if (paramMatch?.[1]) {
    try {
      return decodeURIComponent(paramMatch[1]).trim();
    } catch {
      return paramMatch[1].trim();
    }
  }

  return trimmed;
}

function parseOAuthErrorBody(rawText: string): { code: string; description: string } {
  try {
    const parsed = JSON.parse(rawText) as { error?: unknown; error_description?: unknown };
    return {
      code: typeof parsed.error === "string" ? parsed.error : "",
      description: typeof parsed.error_description === "string" ? parsed.error_description : "",
    };
  } catch {
    return { code: "", description: truncateText(rawText, 240) };
  }
}

export async function exchangeCodeForTokens(
  rawCodeOrUrl: string,
  cfg: Partial<PluginConfig>,
  signal?: AbortSignal,
  codeVerifier?: string,
): Promise<TokenExchangeResult> {
  const code = extractAuthCode(rawCodeOrUrl);
  if (!code) {
    throw new Error("Authorization code is empty; paste the code or redirect URL from Google.");
  }

  const oauthClient = resolveColabOAuthClient(cfg);
  const proxyUrl = cfg.proxyUrl ?? "";

  const formParams: Record<string, string> = {
    code,
    client_id: oauthClient.clientId,
    client_secret: oauthClient.clientSecret,
    redirect_uri: COLAB_OAUTH_REDIRECT_URI,
    grant_type: "authorization_code",
  };
  if (codeVerifier && codeVerifier.trim()) {
    formParams.code_verifier = codeVerifier.trim();
  }
  const body = new URLSearchParams(formParams);

  const res = await proxyFetch(
    oauthClient.tokenUri,
    {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
      body: body.toString(),
      signal,
    },
    proxyUrl,
  );

  const text = await res.text();
  if (!res.ok) {
    const err = parseOAuthErrorBody(text);
    const detail = [err.code, err.description].filter(Boolean).join(": ") || `HTTP ${res.status}`;
    throw new Error(`Google OAuth token exchange failed (${detail})`);
  }

  const data = JSON.parse(text) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    scope?: string;
  };
  if (!data.access_token) {
    throw new Error("Google OAuth response did not include an access_token.");
  }
  if (!data.refresh_token) {
    throw new Error(
      "Google OAuth did not return a refresh_token. Revoke previous consent in Google Account settings or re-run sign-in and accept all requested permissions.",
    );
  }
  const expiresInSec =
    typeof data.expires_in === "number" && Number.isFinite(data.expires_in) && data.expires_in > 0
      ? data.expires_in
      : 3600;

  return {
    access: data.access_token,
    refresh: data.refresh_token,
    expires: Date.now() + expiresInSec * 1000,
    scope: data.scope,
  };
}

export async function refreshAccessToken(
  refreshToken: string,
  cfg: Partial<PluginConfig>,
  signal?: AbortSignal,
): Promise<TokenExchangeResult> {
  if (!refreshToken) {
    throw new SignInExpiredError("Missing Google OAuth refresh token; sign in again.");
  }

  const oauthClient = resolveColabOAuthClient(cfg);
  const proxyUrl = cfg.proxyUrl ?? "";

  const body = new URLSearchParams({
    refresh_token: refreshToken,
    client_id: oauthClient.clientId,
    client_secret: oauthClient.clientSecret,
    grant_type: "refresh_token",
  });

  const res = await proxyFetch(
    oauthClient.tokenUri,
    {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
      body: body.toString(),
      signal,
    },
    proxyUrl,
  );

  const text = await res.text();
  if (!res.ok) {
    const err = parseOAuthErrorBody(text);
    const detail = [err.code, err.description].filter(Boolean).join(": ") || `HTTP ${res.status}`;
    if (
      err.code === "invalid_grant" ||
      err.code === "unauthorized_client" ||
      /invalid_grant|token has been expired or revoked/i.test(text)
    ) {
      throw new SignInExpiredError(`Google OAuth refresh rejected (${detail}); sign in again.`);
    }
    throw new Error(`Google OAuth refresh failed (${detail})`);
  }

  const data = JSON.parse(text) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    scope?: string;
  };
  if (!data.access_token) {
    throw new Error("Google OAuth refresh response missing access_token.");
  }

  const expiresInSec =
    typeof data.expires_in === "number" && Number.isFinite(data.expires_in) && data.expires_in > 0
      ? data.expires_in
      : 3600;

  return {
    access: data.access_token,
    ...(typeof data.refresh_token === "string" && data.refresh_token
      ? { refresh: data.refresh_token }
      : {}),
    expires: Date.now() + expiresInSec * 1000,
    scope: data.scope,
  };
}

export async function fetchUserInfo(
  accessToken: string,
  proxyUrl: string,
  signal?: AbortSignal,
): Promise<GoogleUserInfo> {
  const res = await proxyFetch(
    COLAB_OAUTH_USERINFO_URI,
    {
      method: "GET",
      headers: {
        authorization: `Bearer ${accessToken}`,
        accept: "application/json",
      },
      signal,
    },
    proxyUrl,
  );

  const text = await res.text();
  if (!res.ok) {
    throw new Error(`Failed to read Google user profile (HTTP ${res.status}): ${truncateText(text, 200)}`);
  }

  const data = JSON.parse(text) as { email?: string; sub?: string; name?: string };
  const email = typeof data.email === "string" ? data.email.trim() : "";
  const sub = typeof data.sub === "string" ? data.sub.trim() : "";
  if (!email && !sub) {
    throw new Error("Google userinfo returned neither email nor sub.");
  }
  return { email, sub, name: typeof data.name === "string" ? data.name.trim() : undefined };
}

export async function fetchCcuInfo(
  accessToken: string,
  proxyUrl: string,
  signal?: AbortSignal,
): Promise<CcuInfo> {
  const res = await proxyFetch(
    COLAB_CCU_INFO_URL,
    {
      method: "GET",
      headers: {
        authorization: `Bearer ${accessToken}`,
        accept: "application/json",
        "x-colab-client-agent": COLAB_CLIENT_AGENT,
      },
      signal,
    },
    proxyUrl,
  );

  const raw = await res.text();
  if (res.status === 401) {
    throw new SignInExpiredError("Google Colab rejected access token (HTTP 401); sign in again.");
  }
  if (!res.ok) {
    throw new Error(`Colab ccu-info failed (HTTP ${res.status}): ${truncateText(raw, 200)}`);
  }

  const cleaned = stripXssiPrefix(raw);
  const data = JSON.parse(cleaned) as {
    currentBalance?: unknown;
    consumptionRateHourly?: unknown;
    assignmentsCount?: unknown;
    eligibleGpus?: unknown;
  };

  const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
  const gpus = Array.isArray(data.eligibleGpus)
    ? data.eligibleGpus.filter((x): x is string => typeof x === "string")
    : [];

  return {
    currentBalance: num(data.currentBalance),
    consumptionRateHourly: num(data.consumptionRateHourly),
    assignmentsCount: Math.max(0, Math.round(num(data.assignmentsCount))),
    eligibleGpus: gpus,
  };
}

export async function fetchAssignments(
  accessToken: string,
  proxyUrl: string,
  signal?: AbortSignal,
): Promise<ColabAssignment[]> {
  const res = await proxyFetch(
    COLAB_ASSIGNMENTS_URL,
    {
      method: "GET",
      headers: {
        authorization: `Bearer ${accessToken}`,
        accept: "application/json",
        "x-colab-client-agent": COLAB_CLIENT_AGENT,
      },
      signal,
    },
    proxyUrl,
  );

  const raw = await res.text();
  if (res.status === 401) {
    throw new SignInExpiredError("Google Colab rejected access token (HTTP 401); sign in again.");
  }
  if (!res.ok) {
    throw new Error(`Colab assignments query failed (HTTP ${res.status}): ${truncateText(raw, 200)}`);
  }

  const cleaned = stripXssiPrefix(raw);
  const parsed = JSON.parse(cleaned) as unknown;
  if (Array.isArray(parsed)) return parsed as ColabAssignment[];
  if (parsed && typeof parsed === "object" && Array.isArray((parsed as { assignments?: unknown }).assignments)) {
    return (parsed as { assignments: ColabAssignment[] }).assignments;
  }
  return [];
}
