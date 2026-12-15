import { createHmac, randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";

const ID = "codely";
const WEB = process.env.CODELY_WEB || "https://codely.tuanjie.cn";
const API = process.env.CODELY_API || "https://codely-litellm.tuanjie.cn/v1";
const UA = "codely-cli/1.0.0-release.76.819c700 (win32; x64)";
const NPM = "@ai-sdk/openai-compatible";

let cachedSigningKey = "";

function readSigningKeyFrom(file) {
  let buf;
  try {
    buf = readFileSync(file);
  } catch {
    return "";
  }
  const at = buf.indexOf("X-Codely-Signature");
  if (at < 0) return "";
  const start = Math.max(0, at - 8192);
  const slice = buf.subarray(start, Math.min(buf.length, at + 512)).toString("latin1");
  const from = /Buffer\.from\(\s*["']([0-9a-fA-F]{64})["']\s*,\s*["']hex["']\s*\)/.exec(slice);
  if (from) return from[1];
  const before = slice.slice(0, slice.length - 18);
  const all = [...before.matchAll(/[0-9a-fA-F]{64}/g)];
  return all.length ? all[all.length - 1][0] : "";
}

function signingKeyHex() {
  if (cachedSigningKey) return cachedSigningKey;
  const env = String(process.env.CODELY_SIGNING_KEY || "").trim();
  if (/^[0-9a-fA-F]{64}$/.test(env)) return (cachedSigningKey = env);
  const candidates = [];
  if (process.env.CODELY_CLI) candidates.push(process.env.CODELY_CLI);
  const names = process.platform === "win32" ? ["codely.exe", "codely-binary.exe"] : ["codely", "codely-binary"];
  for (const dir of String(process.env.PATH || "").split(delimiter)) {
    if (!dir) continue;
    for (const name of names) candidates.push(join(dir, name));
  }
  for (const file of candidates) {
    if (!existsSync(file)) continue;
    const key = readSigningKeyFrom(file);
    if (key) return (cachedSigningKey = key);
  }
  throw new Error(
    "Codely signing key not found: put the Codely CLI on PATH, or set CODELY_SIGNING_KEY to the 64-hex constant from it",
  );
}

const STATIC_MODELS = [
  { id: "codely-basic", name: "Basic", context: 202752, images: true, efforts: ["low", "medium", "high", "max"] },
  { id: "codely-core", name: "Core", context: 202752, images: false, efforts: ["low", "high", "max"] },
  { id: "codely-flash", name: "Flash", context: 1024000, images: true, efforts: [] },
  { id: "codely-air", name: "Air", context: 202752, images: true, efforts: [] },
  { id: "codely-vl", name: "VL", context: 1024000, images: true, efforts: [] },
];

const staticById = new Map(STATIC_MODELS.map((m) => [m.id, m]));
const cliKeys = new Map();

function decodeJwt(token) {
  const parts = String(token || "").split(".");
  if (parts.length !== 3) return null;
  try {
    return JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
  } catch {
    return null;
  }
}

function credFromToken(token, refresh = "") {
  const t = String(token || "").trim();
  if (!t) throw new Error("Enter a Codely session token");
  const claims = decodeJwt(t);
  if (!claims) throw new Error("That is not a Codely session token (a JWT)");
  return {
    type: "success",
    access: t,
    refresh: String(refresh || ""),
    expires: claims.exp ? claims.exp * 1000 : Date.now() + 365 * 24 * 60 * 60 * 1000,
    accountId: claims.email || String(claims.sub || ""),
    uid: String(claims.sub || ""),
    email: claims.email || "",
    name: claims.username || "",
  };
}

function importFromApp() {
  const file = process.env.CODELY_SETTINGS || join(homedir(), ".codely", "cowork-settings.json");
  let settings;
  try {
    settings = JSON.parse(readFileSync(file, "utf8"));
  } catch (e) {
    throw new Error(`Cannot read ${file}: ${e.message}. Sign in to Codely first, or paste the token.`);
  }
  const token = settings.ContinueAccessToken;
  if (!token) throw new Error(`No ContinueAccessToken in ${file}; sign in to Codely first`);
  return credFromToken(token, settings.ContinueRefreshToken);
}

function tokenOf(auth) {
  return String(auth?.key ?? auth?.access ?? "").trim();
}

function appLockPath() {
  return process.env.CODELY_APP_LOCK || join(homedir(), ".codely", "app.lock.meta.json");
}

function readAppLock() {
  try {
    return JSON.parse(readFileSync(appLockPath(), "utf8"));
  } catch {
    return null;
  }
}

async function localPost(port, messageType, data, workspaceDir) {
  const res = await fetch(`http://127.0.0.1:${port}/api/tauri/invoke`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: `http://127.0.0.1:${port}` },
    body: JSON.stringify({ messageType, data: data ?? {}, workspaceDir }),
    signal: AbortSignal.timeout(15_000),
  });
  let json = null;
  try {
    json = await res.json();
  } catch {}
  return { status: res.status, json };
}

function contentOf(json) {
  return json?.data?.content ?? json?.content ?? null;
}

async function codelyCheckin() {
  const lock = readAppLock();
  const port = Number(lock?.http_port);
  if (!port) return { outcome: "inactive", message: "Codely is not running; open Codely to check in" };
  let workspace = "";
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/tauri/hub/workspaces`, {
      headers: { Origin: `http://127.0.0.1:${port}` },
      signal: AbortSignal.timeout(8000),
    });
    if (res.ok) {
      const body = await res.json();
      const list = Array.isArray(body?.workspaces) ? body.workspaces : [];
      const ws = list.find((w) => w?.isHomeWorkspace) || list[0];
      workspace = ws?.workspaceDir || "";
    }
  } catch {
    return { outcome: "inactive", message: "Codely is not running; open Codely to check in" };
  }
  if (!workspace) workspace = join(homedir(), ".codely", "Default");
  let init;
  try {
    init = await localPost(port, "controlPlane/initUosPointsCheckIn", {}, workspace);
  } catch {
    return { outcome: "inactive", message: "Codely is not running; open Codely to check in" };
  }
  let snap = contentOf(init.json);
  if (!snap) {
    await new Promise((r) => setTimeout(r, 1500));
    try {
      const again = await localPost(port, "controlPlane/initUosPointsCheckIn", {}, workspace);
      snap = contentOf(again.json);
    } catch {}
  }
  if (!snap) {
    return {
      outcome: "failed",
      message: "Codely's control plane returned no snapshot; restart Codely (its hubcore sign-in sync failed) and try again",
    };
  }
  const credit = () => {
    const q = Number(snap?.rewards?.[0]?.quantity);
    return Number.isFinite(q) && q > 0 ? q : undefined;
  };
  if (snap.canCheckIn === false || snap.checkInStatus === "COMPLETED") {
    return { outcome: "done", ...(credit() ? { credit: credit() } : {}) };
  }
  let claim;
  try {
    claim = await localPost(port, "controlPlane/checkInUosPoints", {}, workspace);
  } catch (e) {
    return { outcome: "failed", message: `Codely check-in: ${e?.message ?? String(e)}` };
  }
  const c = contentOf(claim.json);
  if (claim.status !== 200) return { outcome: "failed", message: `Codely check-in: HTTP ${claim.status}` };
  if (c?.outcome === "failed" || c?.error) return { outcome: "failed", message: String(c.error || "claim failed") };
  let after = snap;
  try {
    const again = await localPost(port, "controlPlane/initUosPointsCheckIn", {}, workspace);
    after = contentOf(again.json) || snap;
  } catch {}
  const amount = Number(after?.rewards?.[0]?.quantity ?? snap?.rewards?.[0]?.quantity);
  return { outcome: "claimed", ...(Number.isFinite(amount) && amount > 0 ? { credit: amount } : {}) };
}

function signingKey(cliKey) {
  const material = createHmac("sha256", Buffer.from(signingKeyHex(), "hex"))
    .update("codely-signing-v1")
    .digest();
  return createHmac("sha256", material).update(cliKey).digest();
}

function signature(cliKey, path, ts) {
  const mac = createHmac("sha256", signingKey(cliKey));
  mac.update(["v1", path, ts].join("\n"));
  return mac.digest("base64url");
}

async function fetchCliKey(token, force = false) {
  const cached = cliKeys.get(token);
  if (!force && cached && Date.now() - cached.at < 5 * 60_000) return cached.key;
  const res = await fetch(`${WEB}/api/api-token/cli-api-key`, {
    headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
  });
  const text = await res.text();
  if (res.status === 401 || res.status === 403) {
    throw Object.assign(new Error("Codely refused the session token; sign in again"), { signIn: "expired" });
  }
  if (!res.ok) throw new Error(`Codely token exchange failed: HTTP ${res.status}: ${text.slice(0, 300)}`);
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    throw new Error(`Codely token exchange returned no JSON: ${text.slice(0, 200)}`);
  }
  if (!body.cli_api_key) throw new Error("Codely token exchange returned no cli_api_key");
  cliKeys.set(token, { key: body.cli_api_key, at: Date.now() });
  return body.cli_api_key;
}

function suffix() {
  return Math.random().toString(36).slice(2, 8);
}

function isUuid(v) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(v || ""));
}

function nextConversation(body, requestedSession = "") {
  const metadata = body.metadata && typeof body.metadata === "object" ? body.metadata : {};
  const existing = String(metadata.litellm_conversation_id || "");
  const m = /^litellm_conversation_(\d+)_/.exec(existing);
  const ms = m ? Number(m[1]) : Date.now();
  const id = `litellm_conversation_${ms}_${suffix()}`;
  let session = String(requestedSession || body.litellm_session_id || metadata.session_id || "");
  if (!isUuid(session)) session = randomUUID();
  body.metadata = { ...metadata, session_id: session, litellm_conversation_id: id };
  body.litellm_session_id = session;
  return { ms, sessionId: session };
}

async function signAndSend(url, method, headers, bodyText, token, freshKey = false, requestedSession = "") {
  let body;
  try {
    body = JSON.parse(bodyText);
  } catch {
    throw new Error("Codely: the request body is not JSON");
  }
  const { ms, sessionId } = nextConversation(body, requestedSession);
  const ts = String(Math.floor(ms / 1000));
  const cliKey = await fetchCliKey(token, freshKey);
  const h = new Headers(headers);
  h.delete("x-codely-session");
  h.set("Authorization", `Bearer ${cliKey}`);
  h.set("X-Codely-Signature", `v1.${ts}.${signature(cliKey, new URL(url).pathname, ts)}`);
  h.set("Content-Type", "application/json");
  if (!h.has("Accept")) h.set("Accept", "application/json");
  h.set("User-Agent", UA);
  if (sessionId) h.set("x-litellm-session-id", sessionId);
  return fetch(url, {
    method: method || "POST",
    headers: h,
    body: JSON.stringify(body),
  });
}

function codelyFetch(getAuth) {
  return async function fetchWithSignature(input, init = {}) {
    const req = new Request(input, init);
    const url = req.url;
    const auth = await getAuth();
    const token = tokenOf(auth);
    if (!token) throw Object.assign(new Error("Codely: not signed in"), { signIn: "expired" });
    if (req.method !== "POST" || !/\/chat\/completions$/.test(new URL(url).pathname)) {
      const cliKey = await fetchCliKey(token);
      const h = new Headers(req.headers);
      h.set("Authorization", `Bearer ${cliKey}`);
      h.set("User-Agent", UA);
      return fetch(url, { method: req.method, headers: h, body: req.body });
    }
    const bodyText = await req.clone().text();
    const requested = req.headers.get("x-codely-session") || "";
    let res = await signAndSend(url, req.method, req.headers, bodyText, token, false, requested);
    if (res.status === 401) {
      res = await signAndSend(url, req.method, req.headers, bodyText, token, true, requested);
    }
    return res;
  };
}

const plugin = async () => ({
  async "chat.headers"(input, output) {
    if (input?.model?.providerID !== ID && input?.provider?.info?.id !== ID) return;
    const sid = input?.sessionID ?? input?.session?.id ?? input?.message?.sessionID;
    if (sid) output.headers["x-codely-session"] = String(sid);
  },
  auth: {
    provider: ID,
    methods: [
      {
        type: "oauth",
        label: "Import from Codely on this computer",
        authorize: () => ({
          url: WEB,
          instructions: "Reads the sign-in Codely keeps in ~/.codely/cowork-settings.json.",
          method: "auto",
          callback: async () => importFromApp(),
        }),
      },
      {
        type: "oauth",
        label: "Codely session token",
        prompts: [
          {
            type: "password",
            key: "token",
            message: "Paste ContinueAccessToken from ~/.codely/cowork-settings.json",
            placeholder: "eyJhbGciOi…",
          },
        ],
        authorize: (inputs) => ({
          url: WEB,
          instructions: "Reads ContinueAccessToken from ~/.codely/cowork-settings.json.",
          method: "auto",
          callback: async () => credFromToken(inputs?.token),
        }),
      },
    ],
    checkin: codelyCheckin,
    async loader(getAuth) {
      const auth = await getAuth();
      if (!tokenOf(auth)) return {};
      return {
        baseURL: API,
        apiKey: "codely",
        fetch: codelyFetch(getAuth),
      };
    },
  },
  async config(config) {
    config.provider ??= {};
    config.provider[ID] = {
      name: "Codely",
      npm: NPM,
      api: API,
      ...(config.provider[ID] ?? {}),
      models: {
        ...Object.fromEntries(STATIC_MODELS.map((m) => [m.id, configModel(m)])),
        ...(config.provider[ID]?.models ?? {}),
      },
    };
  },
  provider: {
    id: ID,
    async models(provider, { auth } = {}) {
      const token = tokenOf(auth);
      if (!token) return provider.models;
      try {
        const cliKey = await fetchCliKey(token);
        const res = await fetch(`${API}/models`, {
          headers: { Authorization: `Bearer ${cliKey}`, Accept: "application/json" },
        });
        if (!res.ok) return provider.models;
        const body = await res.json();
        const list = Array.isArray(body?.data) ? body.data : [];
        if (!list.length) return provider.models;
        return Object.fromEntries(
          list.map((m) => {
            const known = staticById.get(m.id) ?? {};
            return [
              m.id,
              runtimeModel({
                id: m.id,
                name: known.name || m.display_name || m.id,
                context: Number(m.max_model_len) || known.context || 256000,
                images: m.is_vlm ?? known.images ?? false,
                efforts: known.efforts ?? [],
              }),
            ];
          }),
        );
      } catch {
        return provider.models;
      }
    },
  },
});

function configModel(m) {
  return {
    name: m.name,
    limit: { context: m.context ?? 0, output: 0 },
    attachment: !!m.images,
    modalities: { input: m.images ? ["text", "image"] : ["text"], output: ["text"] },
    ...(m.efforts?.length
      ? {
          reasoning: true,
          variants: Object.fromEntries(m.efforts.map((e) => [e, { reasoningEffort: e }])),
        }
      : {}),
    tool_call: true,
  };
}

function runtimeModel(m) {
  return {
    id: m.id,
    providerID: ID,
    name: m.name ?? m.id,
    api: { id: m.id, url: API, npm: NPM },
    status: "active",
    headers: {},
    options: {},
    cost: { input: 0, output: 0, cache: { read: 0, write: 0 } },
    limit: { context: m.context ?? 0, output: 0 },
    capabilities: {
      temperature: true,
      reasoning: !!m.efforts?.length,
      attachment: !!m.images,
      toolcall: true,
      input: { text: true, image: !!m.images, audio: false, video: false, pdf: false },
      output: { text: true, image: false, audio: false, video: false, pdf: false },
      interleaved: false,
    },
    release_date: "",
    variants: Object.fromEntries((m.efforts ?? []).map((e) => [e, { reasoningEffort: e }])),
    free: false,
    rate: 0,
    rateWas: 0,
  };
}

export const CodelyAuthPlugin = plugin;
