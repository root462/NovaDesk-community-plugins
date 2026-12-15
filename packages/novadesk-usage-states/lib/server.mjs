// The page's local part: an HTTP service on 127.0.0.1 that novadesk's plugin
// host runs with the plugin (package.json's novadesk.page.service) and the
// page goes to. novadesk's web window passes it to a browser on another
// computer under its own address. It gives the page its files and the
// figures createStateReader gathers — never a key.
//
// The page runs sandboxed, in an origin of its own ("null"), so it can
// only be talked to with CORS; and every /api route wants the key this
// start made, which only the page is given: another site's own page can't
// read the page's HTML to find it. As the chat and account-map pages do.
import { randomBytes, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createStateReader } from "./state.mjs";
import { configFolder } from "./novadesk.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PKG = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
export const NAME = PKG.name;
export const VERSION = PKG.version;
export const DEFAULT_PORT = PKG.novadesk.page.service.port;

const HOST = "127.0.0.1"; // only this computer is listened on
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);
const TAKEOVER_MS = 1000; // how soon the port is tried again while another of this plugin holds it
const FILES = { "/app.js": "app.js", "/model.js": "model.js", "/style.css": "style.css" };
// a provider's mark, by its name and kind, as novadesk's own page loads them (icons/<name>.svg): novadesk's, in ui/icons
const MARK = /^\/icons\/([a-z0-9-]+)\.(svg|png)$/;
// What the page may load and reach: its own files, and nothing else. In
// novadesk web novadesk adds the service's own address after each 'self'. No
// sandbox of this own's: novadesk web adds its own, and the window's frame
// is sandboxed already. wails: is the desktop window on macOS and Linux,
// which CSP's * doesn't match.
const POLICY = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors * wails:";

const loopbackPeer = (socket) => {
  const addr = String(socket?.remoteAddress || "");
  return addr === "::1" || addr.startsWith("127.") || addr.startsWith("::ffff:127.");
};

// Host is what a rebinding attack gets wrong: the page asks for a name of
// its own on 127.0.0.1, and novadesk's proxy sends the service's own.
function allowedHost(header) {
  const host = String(header || "").trim();
  if (!host || /[@/\\\s]/.test(host)) return false;
  try { return LOOPBACK_HOSTS.has(new URL(`http://${host}`).hostname.toLowerCase()); } catch { return false; }
}

function send(res, status, type, body, heads = {}) {
  res.writeHead(status, { "Content-Type": type, "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", ...heads });
  res.end(body);
}
const json = (res, status, payload, heads = {}) => send(res, status, "application/json; charset=utf-8", JSON.stringify(payload), { "Cache-Control": "no-store", ...heads });
const text = (res, status, body) => send(res, status, "text/plain; charset=utf-8", body, { "Cache-Control": "no-store" });

export function createService({ configDir, gateways, gateway, env = process.env, fetchImpl = fetch } = {}) {
  const key = randomBytes(24).toString("hex");
  // the key, as the page sends it: a header of its own, or a bearer
  const keyGiven = (req) => {
    const header = req.headers["x-plugin-key"];
    const auth = String(req.headers.authorization || "");
    const given = header !== undefined ? String(header) : auth.toLowerCase().startsWith("bearer ") ? auth.slice(7).trim() : "";
    const a = Buffer.from(given, "utf8"), b = Buffer.from(key, "utf8");
    return a.length === b.length && timingSafeEqual(a, b);
  };
  const state = createStateReader({ configDir: configFolder({ explicit: configDir, env }), gateways, gateway, env, fetchImpl });

  async function handle(req, res) {
    let url;
    try { url = new URL(req.url || "/", `http://${HOST}`); } catch { return text(res, 400, "bad url"); }
    if (!loopbackPeer(req.socket)) return text(res, 403, "only this computer is served");
    if (!allowedHost(req.headers.host)) return text(res, 421, "misdirected request: only loopback hosts are served");
    // for another instance of this plugin to know who holds the port
    if (url.pathname === "/api/ping") return json(res, 200, { service: NAME, version: VERSION });

    // the page's frame is sandboxed, so its origin is "null"; a page of
    // another site's sends its own, and has no business here
    const origin = req.headers.origin;
    const foreign = origin !== undefined && origin !== "null";
    const cors = { "Access-Control-Allow-Origin": "null", Vary: "Origin" };
    const readable = req.method === "GET" || req.method === "HEAD";

    if (url.pathname.startsWith("/api/")) {
      if (foreign) return json(res, 403, { error: "cross-origin reads not allowed" }, cors);
      if (req.method === "OPTIONS") return send(res, 204, "text/plain", "", { ...cors, "Access-Control-Allow-Methods": "GET, OPTIONS", "Access-Control-Allow-Headers": "x-plugin-key, authorization", "Access-Control-Max-Age": "86400" });
      if (!keyGiven(req)) return json(res, 401, { error: "unauthorized" }, cors);
      if (url.pathname === "/api/state" && readable) {
        return json(res, 200, await state({ refresh: url.searchParams.has("refresh") }), cors);
      }
      return json(res, 404, { error: "not found" }, cors);
    }

    // the page: its key is in a meta tag, so no script is ever inline
    if (url.pathname === "/" || url.pathname === "/index.html") {
      if (!readable) return text(res, 405, "GET only");
      if (foreign) return text(res, 403, "cross-origin read not allowed");
      const html = readFileSync(join(ROOT, "ui", "index.html"), "utf8")
        .replace("<!--__KEY__-->", `<meta name="usage-states-key" content="${key}" data-version="${VERSION}">`);
      return send(res, 200, "text/html; charset=utf-8", html, { "Cache-Control": "no-store", "Content-Security-Policy": POLICY });
    }
    const mark = MARK.exec(url.pathname);
    if (mark && readable) {
      let body;
      try { body = readFileSync(join(ROOT, "ui", "icons", `${mark[1]}.${mark[2]}`)); } catch { return text(res, 404, "Not found"); }
      // A mono mark is a mask, which a browser asks for across origins, as it
      // does a fetch: the page's frame, sandboxed, is of the origin "null",
      // and is let in whatever way the mark is asked for — a picture of it
      // may be kept from a request that said no origin, and given to the
      // mask's after (a mark is a vendor's own, secret to nobody)
      return send(res, 200, mark[2] === "svg" ? "image/svg+xml" : "image/png", body, {
        "Cache-Control": "max-age=3600", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'",
        "Access-Control-Allow-Origin": "null",
      });
    }
    const file = FILES[url.pathname];
    if (file && readable) {
      return send(res, 200, file.endsWith(".css") ? "text/css; charset=utf-8" : "text/javascript; charset=utf-8", readFileSync(join(ROOT, "ui", file)), { "Cache-Control": "no-cache" });
    }
    return text(res, 404, "Not found");
  }
  return { key, handle, state };
}

const listen = (server, port) => new Promise((resolve, reject) => {
  const done = (err) => { server.off("listening", done); server.off("error", done); err ? reject(err) : resolve(); };
  server.once("error", done);
  server.once("listening", () => done());
  server.listen(port, HOST);
});

// holding is who listens on port, as its /api/ping says; null for no one.
async function holding(port) {
  try {
    const res = await fetch(`http://${HOST}:${port}/api/ping`, { signal: AbortSignal.timeout(1500) });
    return res.ok ? await res.json() : null;
  } catch { return null; }
}

// startServer listens on port — DEFAULT_PORT when none is given, 0 for any
// free one — and answers { port, key, listening, close }.
export async function startServer({ port, ...options } = {}) {
  const n = Number(port);
  port = Number.isInteger(n) && n >= 0 && n < 65536 ? n : DEFAULT_PORT;
  const service = createService(options);
  const server = createServer((req, res) => service.handle(req, res).catch((err) => {
    console.error(`[${NAME}]`, err?.message || err);
    if (res.headersSent) return res.destroy();
    json(res, 500, { error: "internal error" });
  }));
  // The key is made whatever becomes of the port: the page is given it when
  // the port is listened on, and the host is told it is loaded meanwhile.
  const own = { port, key: service.key, listening: false, close: () => Promise.resolve() };
  let closed = null;
  const owned = () => {
    own.port = server.address().port;
    own.listening = true;
    own.close = () => (closed ??= new Promise((done) => server.close(done)));
  };
  try {
    await listen(server, port);
    owned();
    return own;
  } catch (err) {
    if (err?.code !== "EADDRINUSE") throw err;
  }
  if ((await holding(port))?.service !== NAME) {
    throw new Error(`port ${port} is taken by another program. Set this plugin's "port" option to a free one: novadesk plugin options ${NAME} '{"port": ${port + 1}}'`);
  }
  // Another process of this plugin holds the port: the host novadesk is
  // retiring while it answers its last calls, or one of novadesk's commands.
  // It lets go when it ends, and this one takes the port then — without
  // that, the page would be left with no service. So the plugin is loaded
  // at once, whatever the host that ran before it still does.
  let timer = null;
  const takeOver = async () => {
    try {
      await listen(server, port);
    } catch (err) {
      if (err?.code === "EADDRINUSE") return void (timer = setTimeout(takeOver, TAKEOVER_MS)).unref?.();
      console.error(`[${NAME}] port ${port} couldn't be taken over: ${err?.message || err}`);
      return;
    }
    owned();
    console.log(`[${NAME}] took over http://${HOST}:${port}/ once the plugin host before it let go of it`);
  };
  timer = setTimeout(takeOver, TAKEOVER_MS);
  timer.unref?.();
  own.close = () => { clearTimeout(timer); return Promise.resolve(); };
  return own;
}
