// What novadesk has: its accounts and the proxy each one goes through.
//
// Read only. Proxies come from novadesk's own files (providers.json for a
// provider's and each account's proxy, settings.json for the global one and
// the saved proxies). Accounts come from the gateway's GET /v1/novadesk/quotas,
// which novadesk answers on loopback without a key. Nothing here writes to
// novadesk: the user sets each account's proxy in novadesk's own editor.

import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

export function configDir(env = process.env) {
  const xdg = env.XDG_CONFIG_HOME;
  return join(xdg && xdg.startsWith("/") ? xdg : join(homedir(), ".config"), "novadesk");
}

async function readJson(path) {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch {
    return null;
  }
}

/**
 * The proxy a choice stands for, as novadesk resolves it.
 *  ""        follows the next level up
 *  "direct"  no proxy
 *  "@id"     a saved proxy (Settings › Network)
 *  else      the address itself
 */
export function resolveChoice(choice, savedProxies = []) {
  const c = String(choice ?? "").trim();
  if (!c.startsWith("@")) {
    return c;
  }
  const saved = savedProxies.find((p) => p && `@${p.id}` === c);
  if (!saved || !saved.url) {
    return c;
  }
  let url = saved.url.includes("://") ? saved.url : `http://${saved.url}`;
  if (saved.user) {
    const u = new URL(url);
    u.username = encodeURIComponent(saved.user);
    u.password = encodeURIComponent(saved.pass ?? "");
    url = u.toString().replace(/\/$/, "");
  }
  return url;
}

/** An account's own proxy, else its provider's, else novadesk's global one. */
export function effectiveProxy({ accountChoice, providerChoice, globalChoice }, savedProxies = []) {
  for (const [choice, level] of [[accountChoice, "account"], [providerChoice, "provider"], [globalChoice, "global"]]) {
    const value = String(choice ?? "").trim();
    if (value) {
      return { level, proxy: value === "direct" ? "" : resolveChoice(value, savedProxies), direct: value === "direct" };
    }
  }
  return { level: "system", proxy: "", direct: true };
}

/**
 * Accounts as GET /v1/novadesk/quotas lists them, each with its proxy.
 *
 * @param {{quotas: Array<object> | null, providers: object | null, settings: object | null}} input
 */
export function accountsWithProxies({ quotas, providers, settings }) {
  const providerList = Array.isArray(providers?.providers) ? providers.providers : [];
  const saved = Array.isArray(settings?.proxies) ? settings.proxies : [];
  const byId = new Map(providerList.map((p) => [p.id, p]));
  const rows = [];
  const seen = new Set();
  for (const q of Array.isArray(quotas) ? quotas : []) {
    if (!q || q.from || q.kind === "balance") {
      continue;
    }
    const providerId = String(q.provider ?? "");
    const user = String(q.user || q.name || "").trim();
    const key = `${providerId}\u0000${user.toLowerCase()}`;
    if (!providerId || !user || seen.has(key)) {
      continue;
    }
    seen.add(key);
    const p = byId.get(providerId) ?? {};
    const own = p.accountProxies ? p.accountProxies[user.toLowerCase()] ?? p.accountProxies[user] : "";
    rows.push({
      provider: providerId,
      providerName: p.name || providerId,
      account: user,
      alias: String(q.alias || p.accountNames?.[user.toLowerCase()] || "").trim(),
      plan: q.plan || "",
      ...effectiveProxy({ accountChoice: own, providerChoice: p.proxy, globalChoice: settings?.proxy }, saved),
    });
  }
  return rows;
}

/** Reads novadesk's state on this computer. */
export async function readNovaDesk({ env = process.env, fetchImpl = fetch } = {}) {
  const dir = configDir(env);
  const [providers, settings] = await Promise.all([readJson(join(dir, "providers.json")), readJson(join(dir, "settings.json"))]);
  const addr = env.NOVADESK_ADDR || (settings?.port ? `127.0.0.1:${settings.port}` : "127.0.0.1:3425");
  const host = addr.replace(/^0\.0\.0\.0:/, "127.0.0.1:");
  let quotas = null;
  let gatewayError = "";
  try {
    const res = await fetchImpl(`http://${host}/v1/novadesk/quotas`, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) {
      throw new Error(`gateway answered ${res.status}`);
    }
    const body = await res.json();
    quotas = Array.isArray(body) ? body : body?.quotas ?? body?.data ?? [];
  } catch (error) {
    gatewayError = String(error?.message || error);
  }
  return {
    configDir: dir,
    gateway: host,
    gatewayError,
    accounts: accountsWithProxies({ quotas, providers, settings }),
  };
}
