// The page's ProxyLane account routes: connect, the person's static IPs
// with their labels, and giving one to an account. Nothing is bought or paid
// here: more IPs are ordered on proxylane.dev, which the page opens in the
// browser.

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { assignProxies } from "./check.mjs";
import { maskProxy } from "./proxies.mjs";

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });

const page = (title, text) =>
  new Response(
    `<!doctype html><meta charset="utf-8"><title>${title}</title><style>body{font:16px/1.5 -apple-system,system-ui,sans-serif;display:grid;place-items:center;height:90vh;margin:0;color:#111418}main{text-align:center;max-width:420px}h1{font-size:22px}</style><main><h1>${title}</h1><p>${text}</p></main>`,
    { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } },
  );

/**
 * Where the page sends people for more IPs: managed links on proxylane.dev.
 * "ips" is static ISP IPs (the IPs section), "proxies" is every product (next to the paste field).
 */
export const GET_LINKS = {
  ips: { en: "https://proxylane.dev/go/novadesk-ips", zh: "https://proxylane.dev/go/novadesk-ips-zh" },
  proxies: { en: "https://proxylane.dev/go/novadesk-proxies", zh: "https://proxylane.dev/go/novadesk-proxies-zh" },
};

const escape = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

/**
 * The name an IP gets in ProxyLane when it is given to an account: the label
 * the person gave the account (with the provider when two accounts share a
 * label), never its email.
 */
export function noteFor(row, accounts = []) {
  const base = row.alias || `${row.providerName}${row.plan ? ` ${row.plan}` : ""}`;
  const twin = row.alias && accounts.some((o) => o !== row && o.alias === row.alias && (o.provider !== row.provider || o.account !== row.account));
  return (twin ? `${base} (${row.providerName})` : base).slice(0, 40);
}

/** Flattens isp_list_orders into one row per static IP. */
export function ipsFrom(listed) {
  const rows = [];
  for (const order of listed?.orders ?? []) {
    if (order.status === "preparing") {
      rows.push({ pending: true, count: Math.max(1, (order.ordered_ips ?? 1) - (order.issued_ips ?? 0)), product: order.name, cc: String(order.product || "").match(/^isp_([a-z]{2})_/i)?.[1]?.toUpperCase() ?? "" });
      continue;
    }
    if (!["active", "soon"].includes(order.status)) {
      continue;
    }
    for (const c of order.connections ?? []) {
      rows.push({
        ip: c.ip || c.host,
        url: c.url,
        masked: maskProxy(c.url),
        label: c.label ?? null,
        color: c.color ?? null,
        note: c.note ?? null,
        product: order.name,
        cc: String(order.product || "").match(/^isp_([a-z]{2})_/i)?.[1]?.toUpperCase() ?? "",
        status: order.status,
        timeLeft: order.time_left,
        ends: order.ends,
      });
    }
  }
  return rows;
}

/** Which accounts already leave from, or point at, each IP. */
export function markUse(ips, accounts, assigned = new Map()) {
  return ips.map((ip) => {
    if (ip.pending) {
      return ip;
    }
    const users = accounts.filter((row) => row.check?.ip === ip.ip || (row.proxy && row.proxy.includes(`@${ip.ip}:`)));
    const waiting = accounts.filter((row) => !users.includes(row) && assigned.get(`${row.provider}\u0000${row.account}`) === ip.ip);
    return { ...ip, usedBy: users.map((row) => noteFor(row, accounts)), waitingFor: waiting.map((row) => noteFor(row, accounts)), free: users.length === 0 && waiting.length === 0 };
  });
}

export function createAccountRoutes({ proxylane, open, getAccounts, picksFile = "" }) {
  let ipCache = [];
  const assigned = new Map();
  // Which IP was copied for which account, kept across restarts of the plugin.
  const loaded = picksFile
    ? readFile(picksFile, "utf8").then((text) => {
        for (const [k, v] of Object.entries(JSON.parse(text))) {
          assigned.set(k, v);
        }
      }, () => {})
    : Promise.resolve();
  const savePicks = () =>
    picksFile ? mkdir(dirname(picksFile), { recursive: true }).then(() => writeFile(picksFile, JSON.stringify(Object.fromEntries(assigned)), { mode: 0o600 })).catch(() => {}) : null;

  async function myIps() {
    const listed = await proxylane.call("isp_list_orders", { protocol: "http" });
    ipCache = ipsFrom(listed);
    return { ips: ipCache, manageUrl: listed.manage_url };
  }

  async function guard(work) {
    try {
      return await work();
    } catch (error) {
      if (error.code === 401) {
        return json({ connected: false, error: "signed out" }, 401);
      }
      return json({ error: String(error.message || error).slice(0, 300) }, 502);
    }
  }

  return async function route(req, url) {
    await loaded;
    const path = url.pathname;
    if (req.method === "GET" && path === "/oauth/callback") {
      try {
        await proxylane.finishLogin(url.searchParams);
        return page("ProxyLane is connected", "Go back to novadesk. Your static IPs are on the ProxyLane page now.");
      } catch (error) {
        return page("Not connected", escape(error.message));
      }
    }
    if (!path.startsWith("/api/proxylane")) {
      return null;
    }
    if (req.method === "POST" && path === "/api/proxylane/connect") {
      return guard(async () => {
        const link = await proxylane.loginUrl();
        open(link);
        return json({ url: link });
      });
    }
    if (req.method === "POST" && path === "/api/proxylane/logout") {
      await proxylane.logout();
      return json({ connected: false });
    }
    if (req.method === "GET" && path === "/api/proxylane") {
      if (!(await proxylane.signedIn())) {
        return json({ connected: false });
      }
      return guard(async () => {
        const [account, mine] = await Promise.all([proxylane.call("get_account"), myIps()]);
        return json({
          connected: true,
          email: account.email ?? "",
          ips: markUse(mine.ips, getAccounts(), assigned).map(({ url: _url, ...ip }) => ip),
          assigned: Object.fromEntries(assigned),
          manageUrl: mine.manageUrl,
        });
      });
    }
    const body = req.method === "POST" ? await req.json().catch(() => ({})) : {};
    if (req.method === "POST" && path === "/api/proxylane/assign") {
      return guard(async () => {
        const row = getAccounts().find((r) => r.provider === body.provider && r.account === body.account);
        const ip = ipCache.find((i) => !i.pending && i.ip === body.ip);
        if (!row || !ip) {
          return json({ error: "Check the accounts and IPs again." }, 409);
        }
        const accounts = getAccounts();
        const note = noteFor(row, accounts);
        assigned.set(`${row.provider}\u0000${row.account}`, ip.ip);
        await savePicks();
        // A name the person gave the IP stays. A nameless IP, or one named after
        // another of these accounts (a name this plugin gave), takes this account's.
        const current = ip.note || ip.label || "";
        const accountName = accounts.some((o) => noteFor(o, accounts) === current);
        let labeled = false;
        if ((!current || accountName) && current !== note) {
          labeled = await proxylane.call("isp_label_ips", { ips: [ip.ip], note }).then(() => true, () => false);
          if (labeled) {
            ip.note = note;
            ip.label = note;
          }
        }
        return json({ url: ip.url, note, labeled });
      });
    }
    if (req.method === "POST" && path === "/api/proxylane/plan") {
      return guard(async () => {
        const accounts = getAccounts();
        const marked = markUse(ipCache, accounts, assigned);
        // An IP already named after an account goes back to that account first.
        const own = new Map();
        for (const row of accounts) {
          const mine = marked.find((i) => i.free && !own.has(i.ip) && (i.note || i.label) === noteFor(row, accounts));
          if (mine) {
            own.set(mine.ip, row);
          }
        }
        // Then only nameless IPs: one the person named is likely meant for something else.
        const free = marked.filter((i) => i.free && !i.label && !i.note && !own.has(i.ip)).map((i) => ({ url: i.url, check: { ok: true, ip: i.ip } }));
        const byAccount = new Map([...own].map(([ip, row]) => [row, ip]));
        const plan = assignProxies(
          accounts.map((row) => (byAccount.has(row) ? { ...row, level: "account", direct: false, check: { ok: true, ip: byAccount.get(row) }, issues: [], reuse: byAccount.get(row) } : row)),
          free,
          { replaceAll: Boolean(body.replaceAll) },
        ).map((r) => (r.reuse ? { ...r, keep: false, suggested: { check: { ip: r.reuse } } } : r));
        return json({
          plan: plan.map((r) => ({ provider: r.provider, account: r.account, note: noteFor(r, accounts), keep: r.keep, ip: r.suggested?.check.ip ?? null })),
          missing: plan.filter((r) => !r.keep && !r.suggested).length,
          picked: plan.filter((r) => r.suggested).length,
        });
      });
    }
    if (req.method === "POST" && path === "/api/proxylane/get-ips") {
      const link = GET_LINKS[body.what === "proxies" ? "proxies" : "ips"][body.lang === "zh" ? "zh" : "en"];
      open(link);
      return json({ url: link });
    }
    if (req.method === "POST" && path === "/api/proxylane/open") {
      const target = String(body.url || "");
      if (!target.startsWith(`${proxylane.origin ?? "https://proxylane.dev"}/`)) {
        return json({ error: "not a ProxyLane link" }, 400);
      }
      open(target);
      return json({ ok: true });
    }
    return json({ error: "not found" }, 404);
  };
}
