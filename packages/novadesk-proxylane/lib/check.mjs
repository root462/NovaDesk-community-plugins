// Where a proxy really leaves from, and whether two accounts share an exit.
//
// The check asks ProxyLane's public "what is my IP" tool through the proxy:
// it answers with the exit IP, country, city, ASN and ISP. Only that request
// goes out; no account names or keys are sent.

export const LOOKUP_URL = "https://proxylane.dev/tools/api/my-ip";

/**
 * @param {string} proxy  "" checks this computer's own address
 * @returns {Promise<{ok: boolean, ip?: string, country?: string, countryCode?: string, city?: string, asn?: number, isp?: string, ms?: number, error?: string}>}
 */
export async function checkExit(proxy, { fetchImpl = fetch, timeoutMs = 15000 } = {}) {
  const started = Date.now();
  if (proxy && /^socks5h?:\/\//i.test(proxy)) {
    return { ok: false, error: "socks5" };
  }
  try {
    const res = await fetchImpl(LOOKUP_URL, {
      headers: { accept: "application/json", "user-agent": "novadesk-proxylane" },
      signal: AbortSignal.timeout(timeoutMs),
      ...(proxy ? { proxy } : {}),
    });
    if (!res.ok) {
      return { ok: false, error: res.status === 407 ? "login" : `HTTP ${res.status}` };
    }
    const body = await res.json();
    const loc = body?.location ?? {};
    return {
      ok: Boolean(body?.ip),
      ip: body?.ip ?? "",
      country: loc.country ?? "",
      countryCode: loc.country_code ?? "",
      city: loc.city ?? "",
      asn: loc.asn ?? null,
      isp: loc.isp ?? "",
      ms: Date.now() - started,
      ...(body?.ip ? {} : { error: "no IP in answer" }),
    };
  } catch (error) {
    const message = String(error?.message || error);
    return { ok: false, error: /timed? ?out|abort/i.test(message) ? "timeout" : message.slice(0, 160) };
  }
}

/**
 * Marks the problems people get banned for: an account with no proxy (it
 * leaves from this computer), and accounts that leave from one IP.
 *
 * @param {Array<{account: string, provider: string, direct: boolean, check?: {ok: boolean, ip?: string}}>} rows
 */
export function findIssues(rows) {
  const byIp = new Map();
  for (const row of rows) {
    if (row.check?.ok && row.check.ip) {
      const list = byIp.get(row.check.ip) ?? [];
      list.push(row);
      byIp.set(row.check.ip, list);
    }
  }
  return rows.map((row) => {
    const issues = [];
    if (row.direct) {
      issues.push("direct");
    }
    if (row.check && !row.check.ok) {
      issues.push("unreachable");
    }
    const sharing = row.check?.ok ? (byIp.get(row.check.ip) ?? []).filter((other) => other !== row) : [];
    if (sharing.length) {
      issues.push("shared");
    }
    return { ...row, issues, sharedWith: sharing.map((o) => (o.alias ? `${o.alias} (${o.providerName ?? o.provider})` : `${o.providerName ?? o.provider} · ${o.account}`)) };
  });
}

/**
 * One pasted proxy per account, in order, and never one exit IP twice.
 * An account keeps its own proxy (unless replaceAll) when it works and
 * shares its IP with no one; an account whose own proxy is down, direct or
 * shared gets a new one. A pasted proxy whose exit IP an account already
 * keeps is skipped.
 */
export function assignProxies(accounts, proxies, { replaceAll = false } = {}) {
  const healthy = (row) => !row.check || (row.check.ok && !(row.issues ?? []).length);
  const kept = new Set(accounts.filter((row) => !replaceAll && row.level === "account" && !row.direct && healthy(row)));
  const usedIps = new Set([...kept].map((row) => row.check?.ip).filter(Boolean));
  const pool = [...proxies];
  const next = () => {
    while (pool.length) {
      const candidate = pool.shift();
      const ip = candidate.check?.ip;
      if (!ip || !usedIps.has(ip)) {
        if (ip) {
          usedIps.add(ip);
        }
        return candidate;
      }
    }
    return null;
  };
  return accounts.map((row) => (kept.has(row) ? { ...row, suggested: null, keep: true } : { ...row, suggested: next(), keep: false }));
}
