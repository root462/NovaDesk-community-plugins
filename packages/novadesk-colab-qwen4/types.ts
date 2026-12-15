export const PROVIDER_ID = "colab-qwen4" as const;

export const OPTION_DRIVE_CACHE = "drive_cache" as const;
export const OPTION_AUTO_EVICT_IDLE = "auto_evict_idle" as const;

export const ACTION_RELEASE_G4 = "release-g4" as const;
export const ACTION_INIT_DRIVE_CACHE = "init-drive-cache" as const;

export const REMOTE_INFERNIX_PORT = 18080;
export const REMOTE_WORK_DIR = "/content/novadesk-qwen4";
export const REMOTE_BOOT_SCRIPT_UPLOAD_PATH = "content/boot_qwen4.py";
export const REMOTE_BOOT_SCRIPT_ABS_PATH = "/content/boot_qwen4.py";

// Google Colab OAuth endpoints & scopes (client_id / client_secret are loaded dynamically at runtime
// from plugin options/env, ~/.colab-cli-oauth-config.json, or installed colab_cli/oauth_config.json).
export const COLAB_OAUTH_AUTH_URI = "https://accounts.google.com/o/oauth2/auth";
export const COLAB_OAUTH_TOKEN_URI = "https://oauth2.googleapis.com/token";
export const COLAB_OAUTH_USERINFO_URI = "https://www.googleapis.com/oauth2/v3/userinfo";
export const COLAB_OAUTH_REDIRECT_URI =
  "https://sdk.cloud.google.com/applicationdefaultauthcode.html";

export interface ColabOAuthClient {
  clientId: string;
  clientSecret: string;
  authUri: string;
  tokenUri: string;
  source: string;
}

export const COLAB_OAUTH_SCOPES = [
  "openid",
  "https://www.googleapis.com/auth/userinfo.profile",
  "https://www.googleapis.com/auth/userinfo.email",
  "https://www.googleapis.com/auth/cloud-platform",
  "https://www.googleapis.com/auth/colaboratory",
  "https://www.googleapis.com/auth/drive.file",
] as const;

export const COLAB_CCU_INFO_URL =
  "https://colab.research.google.com/tun/m/ccu-info?authuser=0";
export const COLAB_ASSIGNMENTS_URL =
  "https://colab.research.google.com/tun/m/assignments?authuser=0";
export const COLAB_CLIENT_AGENT = "colab-cli";

export type EngineMode = "auto" | "infernix" | "sglang";

export interface PluginConfig {
  idleTimeoutSec: number;
  maxActiveG4: number;
  basePort: number;
  bootTimeoutSec: number;
  driveCacheDir: string;
  modelRepo: string;
  infernixFile: string;
  ngramFile: string;
  fallbackRepo: string;
  engine: EngineMode;
  maxInfernixConcurrency: number;
  sshKeyPath: string;
  colabBin: string;
  proxyUrl: string;
  oauthClientId: string;
  oauthClientSecret: string;
}

export interface ColabAuth {
  type: "oauth";
  refresh: string;
  access: string;
  expires: number;
  accountId?: string;
  uid?: string;
  email?: string;
  xdgSlug?: string;
  localPort?: number;
  sessionName?: string;
  [key: string]: unknown;
}

export interface AccountIdentity {
  accountKey: string;
  xdgSlug: string;
  localPort: number;
  sessionName: string;
  email: string;
  uid: string;
}

export interface AccountPaths {
  rootDir: string;
  configDir: string;
  dataDir: string;
  homeDir: string;
  colabConfigDir: string;
  adcFile: string;
  sessionsFile: string;
  stateFile: string;
}

export type RuntimeLifecycleState =
  | "idle"
  | "booting"
  | "running"
  | "warming"
  | "stopping"
  | "error";

export interface PersistedRuntimeState {
  xdgSlug: string;
  sessionName: string;
  localPort: number;
  email: string;
  state: RuntimeLifecycleState;
  active: boolean;
  tunnelPid: number | null;
  lastActiveAt: number;
  startedAt: number | null;
  engine: string;
  hasRemoteVm: boolean;
  driveMounted: boolean;
  driveConsentUrl: string;
  warmingUp: boolean;
  warmupStage: string;
  bootStage: string;
  lastError: string;
  updatedAt: number;
}

export interface BootEvent {
  stage: string;
  detail?: string;
  engine?: string;
  reused?: boolean;
  drive_mounted?: boolean;
  [key: string]: unknown;
}

export interface CcuInfo {
  currentBalance: number;
  consumptionRateHourly: number;
  assignmentsCount: number;
  eligibleGpus: string[];
}

export interface ColabAssignment {
  endpoint?: string;
  accelerator?: string;
  variant?: string;
  shape?: string;
  runtimeProxyInfo?: {
    url?: string;
    token?: string;
  };
  [key: string]: unknown;
}

export interface ProviderModelConfig {
  name: string;
  id?: string;
  provider?: { npm?: string; api?: string };
  limit?: { context?: number; input?: number; output?: number };
  reasoning?: boolean;
  tool_call?: boolean;
  attachment?: boolean;
  modalities?: { input?: string[]; output?: string[] };
  variants?: Record<string, Record<string, unknown>>;
  tag?: string;
  free?: boolean;
  disabled?: boolean;
  headers?: Record<string, string>;
  options?: Record<string, unknown>;
}

export interface ProviderConfig {
  name: string;
  npm: string;
  api: string;
  website?: string;
  models: Record<string, ProviderModelConfig>;
  [key: string]: unknown;
}

export interface OpenCodeProvider {
  id: string;
  name: string;
  npm?: string;
  api?: string;
  models: Record<string, Record<string, unknown>>;
  [key: string]: unknown;
}

export interface ProviderOption {
  key: string;
  label: string;
  description?: string;
  default?: boolean;
  confirm?: string;
  labels?: Record<string, string>;
  descriptions?: Record<string, string>;
  confirms?: Record<string, string>;
  filtersModels?: boolean;
  placement?: "top";
}

export interface UsageWindow {
  name: string;
  used?: number | null;
  resetsAt?: string | number;
  resetSecs?: number;
  span?: number;
  display?: string;
  amount?: number;
  limit?: number;
  unit?: string;
  model?: string;
  models?: string[];
  notModels?: string[];
  family?: string;
  pool?: string;
  aside?: boolean;
  balance?: number | null;
}

export interface UsageAction {
  id: string;
  label: string;
  labels?: Record<string, string>;
  confirm?: string;
  confirms?: Record<string, string>;
}

export interface UsageResult {
  plan?: string;
  user?: string;
  until?: string | number;
  renew?: "auto" | "off";
  balance?: string;
  error?: string;
  signIn?: "expired" | "kept" | "renewed";
  windows?: UsageWindow[];
  actions?: UsageAction[];
}

export interface ActionResult {
  message?: string;
  messages?: Record<string, string>;
  url?: string;
}

export interface OAuthAuthorizeResult {
  url: string;
  instructions: string;
  method: "code" | "auto";
  opened?: boolean;
  callback: (
    code?: string,
    opts?: { signal?: AbortSignal },
  ) => Promise<
    | ({ type: "success" } & Record<string, unknown>)
    | { type: "failed"; error?: string }
  >;
}

export interface OAuthMethod {
  type: "oauth";
  label: string;
  labels?: Record<string, string>;
  authorize: (
    inputs?: Record<string, string>,
    opts?: { signal?: AbortSignal },
  ) => Promise<OAuthAuthorizeResult | { type: "failed"; error?: string }>;
}

export interface LoaderResult {
  baseURL?: string;
  apiKey?: string;
  headers?: Record<string, string>;
  fetch?: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
}

export interface NovaDeskApi {
  option(provider: string, key: string): boolean;
  options(provider: string): Record<string, boolean>;
  account(provider: string): string;
  load(
    provider: string,
    loads: Record<string, number | null>,
    opts?: { account?: string },
  ): number;
  tag(provider: string, tags: Record<string, string | null>): number;
  usage(provider: string, call: Record<string, unknown>): boolean;
  cardActions?: boolean;
  askedOnlySearches?: boolean;
  chatSearches?: boolean;
}

export interface PluginInput {
  client?: {
    auth?: {
      set?: (opts: {
        path: { id: string };
        body: Record<string, unknown>;
      }) => Promise<{ data: unknown }>;
      remove?: (opts: { path: { id: string } }) => Promise<{ data: unknown }>;
    };
    app?: {
      log?: (opts: {
        body: { service?: string; level?: string; message: string };
      }) => Promise<{ data: unknown }>;
    };
    tui?: {
      showToast?: (opts: {
        body: { title?: string; message: string; variant?: string };
      }) => Promise<{ data: unknown }>;
    };
    config?: {
      get?: () => Promise<{ data: unknown }>;
    };
  };
  directory?: string;
  worktree?: string;
  novadesk?: NovaDeskApi;
}

export interface AuthHook {
  provider: string;
  methods: OAuthMethod[];
  loader?: (
    getAuth: () => Promise<ColabAuth | undefined>,
    provider: OpenCodeProvider,
  ) => Promise<LoaderResult>;
  refresh?: (
    auth: ColabAuth,
    provider: string,
  ) => Promise<Partial<ColabAuth> | undefined | void>;
  refreshLead?: number;
  keepAlive?: boolean;
  rotating?: boolean;
  usage?: (
    getAuth: () => Promise<ColabAuth | undefined>,
    provider: OpenCodeProvider,
    opts?: { signal?: AbortSignal; printOnly?: boolean; asked?: boolean },
  ) => Promise<UsageResult>;
  action?: (
    getAuth: () => Promise<ColabAuth | undefined>,
    provider: OpenCodeProvider,
    ctx: { id: string; signal?: AbortSignal },
  ) => Promise<ActionResult>;
  options?: ProviderOption[];
  same?: (a: ColabAuth, b: ColabAuth) => boolean | undefined;
  maxConcurrency?: number;
  maxAccounts?: number;
}

export interface PluginHooks {
  config?: (cfg: { provider?: Record<string, ProviderConfig> }) => Promise<void> | void;
  auth?: AuthHook;
}

export class HttpStatusError extends Error {
  status: number;
  code: string;
  constructor(status: number, message: string, code = "server_error") {
    super(message);
    this.name = "HttpStatusError";
    this.status = status;
    this.code = code;
  }
}

export class SignInExpiredError extends Error {
  signIn: "expired" = "expired";
  constructor(message: string) {
    super(message);
    this.name = "SignInExpiredError";
  }
}
