// The person's ProxyLane account, through ProxyLane's MCP server.
//
// Sign-in is the same OAuth the MCP server gives Claude Code or Cursor: the
// plugin registers itself as a public client, opens the browser at
// proxylane.dev's consent page with PKCE, and takes the code back on its own
// 127.0.0.1 address. The tokens stay in one file on this computer, readable
// by its owner only. The plugin reads the person's static IPs and names them;
// it never orders or pays. More IPs are ordered on proxylane.dev.

import { createHash, randomBytes } from "node:crypto";
import { chmod, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

export const ORIGIN = "https://proxylane.dev";

/** The plugin's version, sent to ProxyLane's MCP server as clientInfo. A test keeps it equal to package.json. */
export const VERSION = "0.3.2";

/** proxylane.dev, or a local ProxyLane for development (PROXYLANE_ORIGIN=http://127.0.0.1:8000). */
export function originFrom(env = process.env) {
  const value = String(env.PROXYLANE_ORIGIN || "").replace(/\/+$/, "");
  return /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(value) ? value : ORIGIN;
}
const SCOPE = "mcp:use";

const b64url = (buf) => Buffer.from(buf).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

export function createProxyLane({ dir, port, fetchImpl = fetch, origin = ORIGIN, now = () => Date.now() }) {
  const file = join(dir, "proxylane", "session.json");
  const redirectUri = `http://127.0.0.1:${port}/oauth/callback`;
  let saved = null;
  let pending = null;
  let mcpSession = "";
  let rpcId = 0;
  let initializing = null;

  async function load() {
    if (saved === null) {
      saved = await readFile(file, "utf8").then(JSON.parse).catch(() => ({}));
    }
    return saved;
  }

  async function save(next) {
    saved = next;
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, JSON.stringify(next, null, 2), { mode: 0o600 });
    await chmod(file, 0o600).catch(() => {});
  }

  async function clientId({ fresh = false } = {}) {
    const state = await load();
    if (!fresh && state.clientId && state.redirectUri === redirectUri) {
      return state.clientId;
    }
    const res = await fetchImpl(`${origin}/oauth/register`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ client_name: "novadesk", redirect_uris: [redirectUri] }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || !body.client_id) {
      throw new Error(body.error_description || `register HTTP ${res.status}`);
    }
    await save({ ...state, clientId: body.client_id, redirectUri });
    return body.client_id;
  }

  /** The consent page to open in the browser. */
  async function loginUrl() {
    // A new registration each sign-in: ProxyLane forgets a client the person disconnected.
    const id = await clientId({ fresh: true });
    const verifier = b64url(randomBytes(32));
    const state = b64url(randomBytes(16));
    pending = { verifier, state, at: now() };
    const url = new URL(`${origin}/oauth/authorize`);
    url.search = new URLSearchParams({
      response_type: "code",
      client_id: id,
      redirect_uri: redirectUri,
      scope: SCOPE,
      state,
      code_challenge: b64url(createHash("sha256").update(verifier).digest()),
      code_challenge_method: "S256",
      resource: `${origin}/mcp`,
      // Credits a sign-up started from the plugin to novadesk on proxylane.dev.
      utm_source: "novadesk",
      utm_medium: "plugin",
      utm_campaign: "novadesk_plugin",
    }).toString();
    return url.toString();
  }

  async function token(params) {
    const res = await fetchImpl(`${origin}/oauth/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
      body: new URLSearchParams({ client_id: await clientId(), ...params }).toString(),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || !body.access_token) {
      throw new Error(body.error_description || body.error || `token HTTP ${res.status}`);
    }
    const state = await load();
    await save({
      ...state,
      tokens: {
        access: body.access_token,
        refresh: body.refresh_token || state.tokens?.refresh || "",
        expires: now() + (Number(body.expires_in) || 3600) * 1000,
      },
    });
  }

  /** Takes the code the consent page sent back. */
  async function finishLogin(query) {
    if (!pending || query.get("state") !== pending.state || now() - pending.at > 10 * 60 * 1000) {
      throw new Error("This sign-in link is old. Press Connect again.");
    }
    if (query.get("error")) {
      pending = null;
      throw new Error(query.get("error_description") || query.get("error"));
    }
    const { verifier } = pending;
    pending = null;
    await token({ grant_type: "authorization_code", code: query.get("code") || "", redirect_uri: redirectUri, code_verifier: verifier });
    mcpSession = "";
  }

  async function accessToken() {
    const state = await load();
    if (!state.tokens?.access) {
      return "";
    }
    if (state.tokens.expires - 60_000 > now()) {
      return state.tokens.access;
    }
    if (!state.tokens.refresh) {
      return "";
    }
    try {
      await token({ grant_type: "refresh_token", refresh_token: state.tokens.refresh, scope: SCOPE });
      return saved.tokens.access;
    } catch {
      await save({ ...state, tokens: null });
      return "";
    }
  }

  async function rpc(method, params, bearer) {
    const headers = { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${bearer}` };
    if (mcpSession) {
      headers["mcp-session-id"] = mcpSession;
    }
    const res = await fetchImpl(`${origin}/mcp`, { method: "POST", headers, body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params }) });
    if (res.status === 401) {
      const err = new Error("signed out");
      err.code = 401;
      throw err;
    }
    if (!res.ok) {
      throw new Error(`ProxyLane answered HTTP ${res.status}`);
    }
    const session = res.headers.get("mcp-session-id");
    if (session) {
      mcpSession = session;
    }
    const text = await res.text();
    const json = text.trim().startsWith("{") ? JSON.parse(text) : JSON.parse(text.split("\n").filter((l) => l.startsWith("data:")).pop()?.slice(5) || "{}");
    if (json.error) {
      throw new Error(json.error.message || "MCP error");
    }
    return json.result;
  }

  /** Calls one ProxyLane MCP tool and answers with its structured result. */
  async function call(name, args = {}) {
    const bearer = await accessToken();
    if (!bearer) {
      const err = new Error("signed out");
      err.code = 401;
      throw err;
    }
    let result;
    for (let attempt = 0; ; attempt++) {
      try {
        if (!mcpSession) {
          initializing ??= rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "novadesk-proxylane", version: VERSION } }, bearer).finally(() => {
            initializing = null;
          });
          await initializing;
        }
        result = await rpc("tools/call", { name, arguments: args }, bearer);
        break;
      } catch (error) {
        if (error.code === 401 || attempt > 1) {
          throw error;
        }
        mcpSession = "";
        await new Promise((r) => setTimeout(r, 300 * (attempt + 1)));
      }
    }
    const data = result?.structuredContent ?? JSON.parse(result?.content?.find((c) => c.type === "text")?.text || "{}");
    if (result?.isError) {
      throw new Error(result?.content?.find((c) => c.type === "text")?.text || "ProxyLane refused");
    }
    return data;
  }

  async function signedIn() {
    return Boolean(await accessToken());
  }

  async function logout() {
    const state = await load();
    mcpSession = "";
    await save({ ...state, tokens: null });
  }

  async function forget() {
    saved = {};
    await rm(file, { force: true });
  }

  return { loginUrl, finishLogin, call, signedIn, logout, forget, redirectUri, origin };
}

/** Opens a URL in this computer's browser. */
export function openInBrowser(url, { platform = process.platform, spawn = Bun.spawn } = {}) {
  if (!/^(https:\/\/|http:\/\/(127\.0\.0\.1|localhost)[:/])/.test(url)) {
    throw new Error("only https links open");
  }
  const cmd = platform === "darwin" ? ["open", url] : platform === "win32" ? ["rundll32", "url.dll,FileProtocolHandler", url] : ["xdg-open", url];
  spawn(cmd, { stdout: "ignore", stderr: "ignore" });
}
