// The local service the Maki page navigates to.
//
// The page runs in a sandboxed frame (connect-src 'none'), so it cannot
// fetch anything; it navigates itself here and reads JSON. This service
// runs in the plugin's Bun host, inheriting its file and process access,
// calls maki's CLI, reads maki's files, and serves the page app itself.

import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import {
  listSessions,
  exportSession,
  listModels,
  usageSummary,
  readMcpServers,
  readSkills,
  readCurrentModel,
} from "./maki.mjs";
import { sync, paths } from "./sync.mjs";

const DEFAULT_PORT = 3498;
const here = dirname(fileURLToPath(import.meta.url));
const pageDir = join(here, "page");

// Static assets the app needs, served from the page folder.
const STATIC = {
  "/": ["app.html", "text/html; charset=utf-8"],
  "/app.html": ["app.html", "text/html; charset=utf-8"],
  "/app.js": ["app.js", "text/javascript; charset=utf-8"],
  "/icon.svg": ["icon.svg", "image/svg+xml"],
};

/** Parse the plugin options (from the host part) with sane defaults. */
export function resolveOptions(options = {}) {
  const port = Number(options?.servicePort);
  return {
    port: Number.isInteger(port) && port > 0 && port < 65536 ? port : DEFAULT_PORT,
    makiBin: options?.makiBin,
    configFile: options?.configFile,
  };
}

/**
 * Start the service. It binds 127.0.0.1 only, serves the app and answers
 * /api/* with JSON, and validates the origin a page hands it (via ?uiOrigin
 * or the Origin header) before echoing it into the response's connect-src
 * policy, as an opaque frame cannot use connect-src 'self'.
 */
export function startService(options = {}) {
  const opts = resolveOptions(options);

  const server = createServer((req, res) => {
    handle(req, res, opts).catch((error) => {
      sendJson(res, 500, { ok: false, error: String(error?.message || error) }, originOf(req));
    });
  });

  return new Promise((resolve, reject) => {
    server.on("error", reject);
    server.listen(opts.port, "127.0.0.1", () => {
      resolve({
        port: server.address().port,
        stop: () =>
          new Promise((done) => {
            server.close(() => done());
          }),
      });
    });
  });
}

async function handle(req, res, opts) {
  const url = new URL(req.url, "http://127.0.0.1");
  const origin = originOf(req, url);
  const path = url.pathname;

  if (req.method === "OPTIONS") {
    return sendEmpty(res, 204, origin);
  }

  if (req.method === "GET") {
    // The app and its assets.
    const asset = STATIC[path];
    if (asset) {
      const body = readFileSync(join(pageDir, asset[0]));
      return sendBytes(res, 200, body, asset[1], origin);
    }

    const makiOptions = { makiBin: opts.makiBin, configFile: opts.configFile };
    let body;
    if (path === "/api/overview") {
      const [sessions, models, mcp, skills] = await Promise.all([
        listSessions(makiOptions),
        listModels(makiOptions),
        Promise.resolve({ ok: true, servers: readMcpServers() }),
        Promise.resolve({ ok: true, skills: readSkills() }),
      ]);
      body = {
        ok: sessions.ok && models.ok,
        currentModel: readCurrentModel(),
        sessions: sessions.sessions,
        models: models.models,
        mcp: mcp.servers,
        skills: skills.skills,
        error: sessions.ok ? null : sessions.error,
      };
    } else if (path === "/api/usage") {
      const sessions = await listSessions(makiOptions);
      if (!sessions.ok) {
        return sendJson(res, 500, { ok: false, error: sessions.error }, origin);
      }
      body = { ok: true, summary: usageSummary(sessions.sessions) };
    } else if (path === "/api/sync") {
      body = sync(makiOptions);
    } else if (path === "/api/paths") {
      body = { ok: true, paths: paths(makiOptions) };
    } else if (path.startsWith("/api/session/")) {
      const id = decodeURIComponent(path.slice("/api/session/".length));
      const result = await exportSession(id, makiOptions);
      if (!result.ok) return sendJson(res, 500, { ok: false, error: result.error }, origin);
      body = { ok: true, transcript: result.transcript };
    } else {
      return sendJson(res, 404, { ok: false, error: "not found" }, origin);
    }
    return sendJson(res, 200, body, origin);
  }

  return sendJson(res, 405, { ok: false, error: "method not allowed" }, origin);
}

/**
 * The concrete origin a page hands us: the `uiOrigin` query parameter the
 * boot frame sets before navigating here, or an Origin/Referer header. Only
 * plain http(s) origins without embedded credentials are accepted.
 */
export function originOf(req, url) {
  const candidates = [url?.searchParams?.get("uiOrigin"), req.headers["origin"], req.headers.referer];
  for (const raw of candidates) {
    const origin = parseOrigin(raw);
    if (origin) return origin;
  }
  return null;
}

function parseOrigin(raw) {
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if ((parsed.protocol === "http:" || parsed.protocol === "https:") && !parsed.username && !parsed.password) {
      return parsed.origin;
    }
  } catch {
    /* A malformed origin is ignored. */
  }
  return null;
}

function sendEmpty(res, status, origin) {
  const headers = { "Access-Control-Allow-Origin": origin || "null", Vary: "Origin" };
  if (origin) headers["Connect-CSP"] = `connect-src 'self' ${origin}`;
  res.writeHead(status, headers);
  res.end();
}

function sendJson(res, status, body, origin) {
  return sendBytes(res, status, Buffer.from(JSON.stringify(body)), "application/json; charset=utf-8", origin);
}

function sendBytes(res, status, body, type, origin) {
  const headers = {
    "Content-Type": type,
    "Cache-Control": "no-store",
    "Access-Control-Allow-Origin": origin || "null",
    Vary: "Origin",
  };
  if (origin) headers["Connect-CSP"] = `connect-src 'self' ${origin}`;
  res.writeHead(status, headers);
  res.end(body);
}
