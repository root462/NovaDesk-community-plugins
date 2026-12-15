import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  PROVIDER_ID,
  type AccountIdentity,
  type AccountPaths,
  type ColabAuth,
  type ColabOAuthClient,
  type PersistedRuntimeState,
  type PluginConfig,
} from "./types.ts";

interface PortsMap {
  [xdgSlug: string]: number;
}

export function pluginDataRoot(novadeskDir?: string): string {
  const base =
    novadeskDir && novadeskDir.trim()
      ? novadeskDir.trim()
      : path.join(os.homedir(), ".config", "novadesk");
  return path.join(base, PROVIDER_ID);
}

export function ensureDir(dirPath: string, mode = 0o700): void {
  fs.mkdirSync(dirPath, { recursive: true, mode });
}

export function writeFileAtomic(filePath: string, content: string, mode = 0o600): void {
  const dir = path.dirname(filePath);
  ensureDir(dir, 0o700);
  const tmp = `${filePath}.tmp.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`;
  fs.writeFileSync(tmp, content, { mode });
  try {
    fs.chmodSync(tmp, mode);
  } catch {
    // Ignore chmod failures on non-POSIX filesystems during local tests.
  }
  fs.renameSync(tmp, filePath);
}

export function readJsonSafe<T>(filePath: string): T | null {
  try {
    const raw = fs.readFileSync(filePath, "utf8");
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export function computeSlug(uid: string, email: string, fallbackKey = PROVIDER_ID): string {
  const seed = (uid || email || fallbackKey).trim().toLowerCase();
  const hash8 = createHash("sha256").update(seed).digest("hex").slice(0, 8);
  const localPart = (email ? email.split("@")[0] : fallbackKey)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 14);
  return localPart ? `${localPart}-${hash8}` : `acct-${hash8}`;
}

export function computeSessionName(xdgSlug: string): string {
  const hash8 = createHash("sha256").update(xdgSlug).digest("hex").slice(0, 8);
  return `qwen4-${hash8}`;
}

export function allocateOrGetPort(
  dataRoot: string,
  xdgSlug: string,
  basePort: number,
  preferredPort?: number,
): number {
  const portsFile = path.join(dataRoot, "ports.json");
  const current: PortsMap = readJsonSafe<PortsMap>(portsFile) ?? {};

  const existing = current[xdgSlug];
  if (typeof existing === "number" && Number.isInteger(existing) && existing >= 1024 && existing <= 65535) {
    return existing;
  }

  const used = new Set<number>();
  for (const [slug, port] of Object.entries(current)) {
    if (slug !== xdgSlug && typeof port === "number" && Number.isInteger(port)) {
      used.add(port);
    }
  }

  let chosen: number;
  if (
    typeof preferredPort === "number" &&
    Number.isInteger(preferredPort) &&
    preferredPort >= 1024 &&
    preferredPort <= 65535 &&
    !used.has(preferredPort)
  ) {
    chosen = preferredPort;
  } else {
    chosen = basePort;
    while (used.has(chosen) && chosen < 65000) {
      chosen++;
    }
  }

  current[xdgSlug] = chosen;
  writeFileAtomic(portsFile, JSON.stringify(current, null, 2) + "\n", 0o600);
  return chosen;
}

export function getAccountPaths(dataRoot: string, xdgSlug: string): AccountPaths {
  const rootDir = path.join(dataRoot, "accounts", xdgSlug);
  const configDir = path.join(rootDir, "config");
  const dataDir = path.join(rootDir, "data");
  const homeDir = path.join(rootDir, "home");
  const colabConfigDir = path.join(configDir, "colab-cli");
  return {
    rootDir,
    configDir,
    dataDir,
    homeDir,
    colabConfigDir,
    adcFile: path.join(rootDir, "adc.json"),
    sessionsFile: path.join(rootDir, "sessions.json"),
    stateFile: path.join(rootDir, "runtime-state.json"),
  };
}

export function ensureAccountLayout(paths: AccountPaths): void {
  ensureDir(paths.rootDir, 0o700);
  ensureDir(paths.configDir, 0o700);
  ensureDir(paths.colabConfigDir, 0o700);
  ensureDir(paths.dataDir, 0o700);
  ensureDir(paths.homeDir, 0o700);

  // Symlink home/.config/colab-cli -> ../../config/colab-cli so colab-cli's hardcoded
  // os.path.expanduser("~/.config/colab-cli") lands inside XDG_CONFIG_HOME/colab-cli.
  const homeConfigDir = path.join(paths.homeDir, ".config");
  ensureDir(homeConfigDir, 0o700);
  const linkPath = path.join(homeConfigDir, "colab-cli");
  try {
    const stat = fs.lstatSync(linkPath);
    if (!stat.isSymbolicLink() && !stat.isDirectory()) {
      fs.unlinkSync(linkPath);
      fs.symlinkSync(paths.colabConfigDir, linkPath, "dir");
    }
  } catch {
    try {
      fs.symlinkSync(paths.colabConfigDir, linkPath, "dir");
    } catch {
      // Fallback if symlink isn't permitted (e.g. unprivileged Windows test): create real dir.
      ensureDir(linkPath, 0o700);
    }
  }
}

export function syncAdcFile(
  paths: AccountPaths,
  refreshToken: string,
  oauthClient: Pick<ColabOAuthClient, "clientId" | "clientSecret">,
): void {
  if (!refreshToken) return;
  ensureAccountLayout(paths);
  const payload = {
    type: "authorized_user",
    client_id: oauthClient.clientId,
    client_secret: oauthClient.clientSecret,
    refresh_token: refreshToken,
    quota_project_id: "colab-cli",
  };
  const serialized = JSON.stringify(payload, null, 2) + "\n";
  try {
    const existing = fs.readFileSync(paths.adcFile, "utf8");
    if (existing === serialized) return;
  } catch {
    // Missing or unreadable; write fresh.
  }
  writeFileAtomic(paths.adcFile, serialized, 0o600);
}

export function resolveAccountIdentity(
  auth: ColabAuth,
  accountKey: string,
  dataRoot: string,
  cfg: PluginConfig,
  oauthClient?: Pick<ColabOAuthClient, "clientId" | "clientSecret">,
): { identity: AccountIdentity; paths: AccountPaths } {
  const email = (typeof auth.email === "string" && auth.email.trim()) ||
    (typeof auth.accountId === "string" && auth.accountId.trim()) ||
    "";
  const uid = typeof auth.uid === "string" ? auth.uid.trim() : "";
  const xdgSlug =
    typeof auth.xdgSlug === "string" && /^[a-z0-9][a-z0-9_-]{1,40}$/.test(auth.xdgSlug)
      ? auth.xdgSlug
      : computeSlug(uid, email, accountKey);
  const sessionName =
    typeof auth.sessionName === "string" && /^[a-zA-Z0-9_-]{2,48}$/.test(auth.sessionName)
      ? auth.sessionName
      : computeSessionName(xdgSlug);
  const preferredPort =
    typeof auth.localPort === "number" && Number.isInteger(auth.localPort)
      ? auth.localPort
      : undefined;
  const localPort = allocateOrGetPort(dataRoot, xdgSlug, cfg.basePort, preferredPort);
  const paths = getAccountPaths(dataRoot, xdgSlug);
  ensureAccountLayout(paths);
  if (oauthClient && typeof auth.refresh === "string" && auth.refresh) {
    syncAdcFile(paths, auth.refresh, oauthClient);
  }
  return {
    identity: { accountKey, xdgSlug, localPort, sessionName, email, uid },
    paths,
  };
}

export function buildColabEnv(paths: AccountPaths, cfg: PluginConfig): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (typeof v === "string") env[k] = v;
  }

  // Strict per-account isolation (colab-cli reads HOME for logs/settings and
  // GOOGLE_APPLICATION_CREDENTIALS under --auth adc, plus --config for sessions.json).
  env.HOME = paths.homeDir;
  env.XDG_CONFIG_HOME = paths.configDir;
  env.XDG_DATA_HOME = paths.dataDir;
  env.GOOGLE_APPLICATION_CREDENTIALS = paths.adcFile;
  env.COLAB_CLI_REQUEST_TIMEOUT = String(Math.max(30, Math.min(180, cfg.bootTimeoutSec)));
  env.PYTHONUNBUFFERED = "1";
  // Disable rich ANSI formatting / interactive prompts in subprocess output.
  env.NO_COLOR = "1";
  env.TERM = "dumb";

  // Inject proxy for remote Google/Colab calls if configured and not already set in env.
  const proxy = cfg.proxyUrl.trim();
  const hasExistingProxy = Boolean(
    env.HTTPS_PROXY || env.https_proxy || env.HTTP_PROXY || env.http_proxy || env.ALL_PROXY || env.all_proxy,
  );
  if (proxy && proxy.toLowerCase() !== "direct" && !hasExistingProxy) {
    env.HTTP_PROXY = proxy;
    env.HTTPS_PROXY = proxy;
    env.http_proxy = proxy;
    env.https_proxy = proxy;
  }

  const noProxyParts = new Set(
    (env.NO_PROXY || env.no_proxy || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
  );
  noProxyParts.add("127.0.0.1");
  noProxyParts.add("localhost");
  noProxyParts.add("::1");
  const noProxy = Array.from(noProxyParts).join(",");
  env.NO_PROXY = noProxy;
  env.no_proxy = noProxy;

  return env;
}

export function readPersistedState(paths: AccountPaths): PersistedRuntimeState | null {
  return readJsonSafe<PersistedRuntimeState>(paths.stateFile);
}

export function writePersistedState(paths: AccountPaths, state: PersistedRuntimeState): void {
  writeFileAtomic(paths.stateFile, JSON.stringify(state, null, 2) + "\n", 0o600);
}

export function listAllPersistedStates(dataRoot: string): Array<{
  paths: AccountPaths;
  state: PersistedRuntimeState;
}> {
  const accountsDir = path.join(dataRoot, "accounts");
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(accountsDir, { withFileTypes: true });
  } catch {
    return [];
  }
  const results: Array<{ paths: AccountPaths; state: PersistedRuntimeState }> = [];
  for (const ent of entries) {
    if (!ent.isDirectory()) continue;
    const paths = getAccountPaths(dataRoot, ent.name);
    const state = readPersistedState(paths);
    if (state) results.push({ paths, state });
  }
  return results;
}
