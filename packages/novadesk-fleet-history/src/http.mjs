// Page service on 127.0.0.1:<port>. novadesk's page proxy forwards here with
// Host 127.0.0.1:<port>; anything else is refused.
import { dataVersion, queryHourly, queryMeta, queryRequests, querySessions, queryView } from "./store.mjs";
import { esc, HEAT_DAYS, machineHealth, PAGE_SIZE, pageLang, parseQuery, rangeBounds, renderError, renderPage, renderSettingsHelp, settingsHref, withoutTokenError } from "./render.mjs";
import { translator } from "./i18n.mjs";
import { readLook, redact, VERSION } from "./config.mjs";
import { NAV_HASH } from "./nav.mjs";

// The page's one inline script (src/nav.mjs) is allowed by its hash; nothing else runs.
const CSP = `default-src 'none'; style-src 'unsafe-inline'; img-src data:; script-src ${NAV_HASH}; base-uri 'none'`;

function html(body, status = 200) {
  return new Response(body, {
    status,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "content-security-policy": CSP,
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
    },
  });
}

export function allowedHost(host, port) {
  return host === `127.0.0.1:${port}` || host === `localhost:${port}` || host === `[::1]:${port}`;
}

const PAGE_TTL = 60000;
const PAGE_CACHE_MAX = 30;
const caches = new WeakMap();
const cacheOf = (engine) => caches.get(engine) || (caches.set(engine, new Map()), caches.get(engine));
function remember(cache, k, v) {
  cache.delete(k);
  cache.set(k, v);
  while (cache.size > PAGE_CACHE_MAX) cache.delete(cache.keys().next().value);
}
const metaMemo = new WeakMap();

/** Token units: the plugin's own choice, else novadesk's "Number units" setting. */
const novadeskUnits = (engine) => (readLook(engine.configDir).chineseUnits ? "zh" : "en");
const unitsFor = (engine) => engine.prefs?.().units || novadeskUnits(engine);

function renderFor(engine, db, q, s, now) {
  if (q.cache == null) q = { ...q, cache: !!(engine.prefs && engine.prefs().tokenCache) };
  q = { ...q, units: unitsFor(engine) };
  const t = translator(pageLang(q, engine.options));
  const { since, until } = rangeBounds(q, engine.options.timeZone, now);
  const base = { since, until, computer: q.computer, model: q.model, agent: q.agent, cache: q.cache };
  const view = queryView(db, base);
  const v = dataVersion(db);
  let m = metaMemo.get(db);
  if (!m || m.v !== v) metaMemo.set(db, (m = { v, meta: queryMeta(db) }));
  const meta = m.meta;
  let extra = null;
  if (q.view === "requests") extra = queryRequests(db, { ...base, search: q.search }, { limit: q.size || PAGE_SIZE.requests, offset: q.page * (q.size || PAGE_SIZE.requests) });
  else if (q.view === "sessions") extra = querySessions(db, base, { sort: q.sort, limit: q.size || PAGE_SIZE.sessions, offset: q.page * (q.size || PAGE_SIZE.sessions) });
  const health = machineHealth(meta, { staleHours: engine.options.staleHours, now, selfId: engine.identity.id });
  const notice = !meta.calls && !s.lastRunAt ? t("firstSync") : "";
  // The daily heatmap always covers the last 53 weeks, whatever the range.
  const hours = q.view === "sessions" ? null : queryHourly(db, { since: now - (HEAT_DAYS + 9) * 86400000, computer: q.computer, model: q.model, agent: q.agent, cache: q.cache });
  const tokenMissing = !!engine.options.repo && !engine.credentials().present;
  return renderPage({ q, view, meta, health, status: s, options: engine.options, now, notice, extra, hours, look: readLook(engine.configDir), tokenMissing });
}

export function handle(engine, req, port, now = Date.now(), warm = true) {
  const url = new URL(req.url);
  if (!allowedHost(req.headers.get("host") || "", port)) return new Response("forbidden", { status: 403 });
  if (req.method !== "GET" && req.method !== "HEAD") return new Response("method not allowed", { status: 405 });
  const p = url.pathname.replace(/\/+$/, "");

  if (p.endsWith("/healthz")) {
    const s = engine.status();
    const body = JSON.stringify({ ok: !s.lastError, version: VERSION, role: engine.options.role, computer: engine.identity.id, ...s }, null, 1);
    return new Response(redact(body), { headers: { "content-type": "application/json", "cache-control": "no-store" } });
  }

  if (p.endsWith("/settings")) {
    const q = parseQuery(url.searchParams);
    return html(renderSettingsHelp(q, pageLang(q, engine.options), engine.options));
  }

  if (url.searchParams.get("sync") === "1") {
    engine.trigger("page");
    // Drop ?sync so a reload does not trigger again.
    url.searchParams.delete("sync");
    const qs = url.searchParams.toString();
    // Query-only relative Location: stays on whatever path the proxy put the page at.
    return new Response(null, { status: 303, headers: { location: `?${qs}`, "cache-control": "no-store" } });
  }

  let lang = "en";
  try {
    const s = engine.status();
    const q = parseQuery(url.searchParams);
    lang = pageLang(q, engine.options);
    const db = engine.store();
    if (!db) return html(renderReporterOnly(engine, s, q, lang));
    // An explicit ?tc= is the choice from now on; pages opened without one use it.
    if (q.cache != null) engine.setPref?.("tokenCache", q.cache);
    // Picking what novadesk itself uses clears the plugin's own choice, so it follows novadesk again.
    if (q.units) engine.setPref?.("units", q.units === novadeskUnits(engine) ? undefined : q.units);
    const pc = `${engine.prefs?.().tokenCache ? 1 : 0}${unitsFor(engine)}`;
    const key = `${url.search}|${pc}|${dataVersion(db)}|${s.lastRunAt}|${s.running}|${s.lastError ? 1 : 0}`;
    const cache = cacheOf(engine);
    const hit = cache.get(url.search);
    if (hit && hit.key === key && now - hit.at < PAGE_TTL) return html(hit.body);
    const body = renderFor(engine, db, q, s, now);
    remember(cache, url.search, { key, at: now, body });
    // Render the other tabs in the background so switching to them is instant.
    if (warm) setTimeout(() => {
      for (const v of ["overview", "requests", "sessions"]) {
        if (v === q.view) continue;
        const p = new URLSearchParams(url.searchParams);
        if (v === "overview") p.delete("v"); else p.set("v", v);
        p.delete("p");
        p.delete("u"); // saved above; the tabs' links don't carry it
        const search = p.toString() ? `?${p}` : "";
        try {
          const st = engine.status();
          const k = `${search}|${pc}|${dataVersion(db)}|${st.lastRunAt}|${st.running}|${st.lastError ? 1 : 0}`;
          const c = cache.get(search);
          if (c && c.key === k) continue;
          const t0 = Date.now();
          remember(cache, search, { key: k, at: t0, body: renderFor(engine, db, parseQuery(p), st, t0) });
        } catch { /* best effort */ }
      }
    }, 30);
    return html(body);
  } catch (e) {
    return html(renderError(translator(lang)("pageFailed", { e: redact(e && e.message) }), lang), 500);
  }
}

function renderReporterOnly(engine, s, q, lang) {
  const t = translator(lang);
  const T = (k, v) => esc(t(k, v));
  const r = s.reporter || {};
  const cred = engine.credentials();
  const qs = new URLSearchParams();
  if (q.theme) qs.set("theme", q.theme);
  if (q.back) qs.set("back", q.back);
  if (q.lang) qs.set("lang", q.lang);
  const again = qs.toString();
  qs.set("sync", "1");
  const tokenRow = cred.present
    ? T("found")
    : `<span class="bad">${T("missing")}</span>: ${T("tokenPaste")} ${t("tokenHow", { json: `<code>{"githubToken": "…"}</code>`, file: `<code>${esc(cred.file)}</code>`, again: `<a href="?${esc(again)}">${T("checkAgain")}</a>` })}`;
  const problem = engine.options.repo && !cred.present ? withoutTokenError(s.lastError) : s.lastError;
  return `<!doctype html><html lang="${esc(lang)}"><head><meta charset="utf-8"><title>${T("title")}</title>
<style>:root{color-scheme:light dark}body{font:14px/1.5 system-ui,sans-serif;padding:16px 20px;margin:0}td{padding:3px 12px 3px 0}.bad{color:#d70015}
.top{display:flex;align-items:center;gap:8px;margin:0 0 8px}.top h1{font-size:18px;margin:0;flex:1}
.btn{display:inline-flex;align-items:center;gap:6px;padding:3px 10px;border-radius:6px;background:color-mix(in srgb,CanvasText 6%,transparent);color:inherit;font-size:12.5px;text-decoration:none}
.btn:hover{background:color-mix(in srgb,CanvasText 12%,transparent)}</style></head><body>
<div class="top"><h1>${T("repTitle")}</h1><a class="btn" href="?${esc(qs.toString())}" title="${T("syncTitle")}">↻ ${T("sync")}</a>${q.back ? `<a class="btn" href="${esc(settingsHref(q))}" target="_self" title="${T("settingsTitle")}">⚙ ${T("settings")}</a>` : ""}</div>
<p>${T("repIntro")}</p>
<table>
<tr><td>${T("repMachine")}</td><td>${esc(engine.identity.name)} (${esc(engine.identity.id)})</td></tr>
<tr><td>${T("repRows")}</td><td>${T("repRowsVal", { rows: r.rows ?? 0, days: r.days ?? 0, first: r.firstCall || "—" })}</td></tr>
<tr><td>${T("repDirty")}</td><td>${esc(r.dirtyDays ?? 0)}</td></tr>
<tr><td>${T("repLastPush")}</td><td>${esc(r.lastPushAt || "—")}</td></tr>
<tr><td>${T("repRole")}</td><td>${T("repRoleVal", { role: engine.options.role, since: engine.role?.since || "—" })}</td></tr>
<tr><td>${T("repRepo")}</td><td>${engine.options.repo ? esc(engine.options.repo) : T("repRepoNone")}</td></tr>
<tr><td>${T("repToken")}</td><td>${tokenRow}</td></tr>
</table>
${problem ? `<p class="bad">${T("lastProblemRep", { e: problem })}</p>` : ""}
</body></html>`;
}

export function startHttp(engine, port) {
  return Bun.serve({
    hostname: "127.0.0.1",
    port,
    fetch: (req) => handle(engine, req, port),
    error: () => html(renderError("Internal error"), 500),
  });
}

/**
 * Serve the page, retrying while the port is taken. When novadesk reloads the plugin, the old
 * plugin host can still hold the port for a moment; giving up then left the page down until
 * the next restart while syncing carried on.
 */
export function serveWithRetry(engine, port, { every = 5000, log = () => {} } = {}) {
  let server = null;
  let timer = null;
  let failures = 0;
  const attempt = () => {
    timer = null;
    try {
      server = startHttp(engine, port);
      if (failures) log(`page on port ${port} after ${failures} retries`);
    } catch (e) {
      if (!failures) log(`port ${port} busy (${e?.code || e?.message || e}); retrying every ${every / 1000}s`);
      failures++;
      timer = setTimeout(attempt, every);
    }
  };
  attempt();
  return {
    get server() { return server; },
    stop() {
      if (timer) clearTimeout(timer);
      timer = null;
      try { server?.stop(true); } catch {}
      server = null;
    },
  };
}
