import { randomBytes, timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import http from "node:http";
import { Readable } from "node:stream";
import { setTimeout as delay } from "node:timers/promises";
import { openReadiness } from "./lib/readiness.mjs";
import { fileURLToPath, pathToFileURL } from "node:url";
import sessionCodec from "./page/session.js";
import {
  getDefaultAccountsDir,
  listAccounts,
  readAccountRefreshToken,
} from "./lib/accounts.mjs";

const DEFAULT_PORT = 34973;
const MAX_API_BODY_BYTES = 4096;
const BODY_TIMEOUT_MS = 5000;
const REQUEST_TIMEOUT_MS = 10000;
const STATIC_ASSETS = new Map([
  ["/theme.js", { path: "./page/theme.js", contentType: "text/javascript; charset=utf-8" }],
  ["/session.js", { path: "./page/session.js", contentType: "text/javascript; charset=utf-8" }],
  ["/app.js", { path: "./page/app.js", contentType: "text/javascript; charset=utf-8" }],
  ["/style.css", { path: "./page/style.css", contentType: "text/css; charset=utf-8" }],
]);
const EXPORT_ERROR_STATUS = {
  invalid_profile: 400,
  not_found: 404,
  invalid_token: 422,
  email_mismatch: 422,
  read_failed: 500,
};

const resolveAssetPath = (relativePath) => fileURLToPath(new URL(relativePath, import.meta.url));


function isValidNonce(candidate, expected) {
  if (typeof candidate !== "string") return false;
  const a = Buffer.from(candidate, "utf8");
  const b = Buffer.from(expected, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

function buildSecurityHeaders(origin) {
  return {
    "Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": [
      "default-src 'none'",
      `script-src 'self' ${origin}`,
      `style-src 'self' ${origin}`,
      `connect-src 'self' ${origin}`,
      "base-uri 'none'",
      "form-action 'none'",
      "frame-ancestors 'self' http://127.0.0.1:* http://localhost:* http://novadesk.localhost:* http://wails.localhost",
    ].join("; "),
  };
}

function hostedDocument(html, nonce) {
  return html.replace(/\s*<script\s+src="_novadesk\/bridge\.js"><\/script>/u, "")
    .replace("<head>", nonce ? `<head>\n<meta name="agy-session" content="${nonce}">` : "<head>")
    .replace('<body data-hosted="static">', '<body data-hosted="service">');
}

async function readBoundedText(request, maxBytes) {
  const declaredLength = request.headers.get("content-length");
  if (declaredLength !== null) {
    const parsedLength = Number(declaredLength);
    if (!Number.isFinite(parsedLength) || parsedLength < 0 || parsedLength > maxBytes) {
      return { ok: false, tooLarge: true };
    }
  }

  const body = request.body;
  if (!body) return { ok: true, text: "" };
  const reader = body.getReader();
  const chunks = [];
  let total = 0;
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    reader.releaseLock(); // Reject a pending read without destroying the response socket.
  }, BODY_TIMEOUT_MS);
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        return { ok: false, tooLarge: true };
      }
      chunks.push(value);
    }
  } catch {
    return { ok: false, timedOut };
  } finally {
    clearTimeout(timer);
    reader.releaseLock();
  }
  return { ok: true, text: Buffer.concat(chunks, total).toString("utf8") };
}

function createServiceHandler({
  port,
  nonce = randomBytes(32).toString("hex"),
  configDir = "",
  accountsDir = getDefaultAccountsDir(),
  hostedSession = false,
}) {
  const expectedHost = `127.0.0.1:${port}`;
  const origin = new URL(`http://${expectedHost}`).origin;
  const securityHeaders = buildSecurityHeaders(origin);
  const sessionKey = sessionCodec.importKey(nonce);

  const jsonResponse = (payload, status, extraHeaders = {}) =>
    new Response(JSON.stringify(payload), {
      status,
      headers: {
        ...securityHeaders,
        "Content-Type": "application/json; charset=utf-8",
        ...extraHeaders,
      },
    });

  async function fetchHandler(request) {
    const host = request.headers.get("host");
    if (host !== expectedHost && !(port === 80 && host === "127.0.0.1")) {
      return new Response(null, { status: 403, headers: securityHeaders });
    }

    const url = new URL(request.url, origin);
    const { pathname } = url;

    if (request.method === "GET") {
      if (pathname === "/" || pathname === "/index.html") {
        const html = await readFile(resolveAssetPath("./page/index.html"), "utf8");
        return new Response(hostedDocument(html, hostedSession ? nonce : ""), {
          status: 200,
          headers: { ...securityHeaders, "Content-Type": "text/html; charset=utf-8" },
        });
      }

      if (pathname === "/manage") {
        return new Response(null, {
          status: 302,
          headers: { ...securityHeaders, Location: "./" },
        });
      }

      const asset = STATIC_ASSETS.get(pathname);
      if (asset) {
        const body = await readFile(resolveAssetPath(asset.path));
        return new Response(body, {
          status: 200,
          headers: { ...securityHeaders, "Content-Type": asset.contentType },
        });
      }

      return new Response(null, { status: 404, headers: securityHeaders });
    }

    if (request.method === "POST" && (pathname === "/api/accounts" || pathname === "/api/export")) {
      const requestOrigin = request.headers.get("origin");
      if (requestOrigin !== null && requestOrigin !== origin && requestOrigin !== "null") {
        return jsonResponse({ error: "forbidden" }, 403);
      }
      const corsHeaders = requestOrigin !== null
        ? { "Access-Control-Allow-Origin": requestOrigin, Vary: "Origin" }
        : {};

      const rawBody = await readBoundedText(request, MAX_API_BODY_BYTES);
      if (!rawBody.ok) {
        if (rawBody.timedOut) return jsonResponse({ error: "request_timeout" }, 408, corsHeaders);
        return jsonResponse(
          { error: rawBody.tooLarge ? "payload_too_large" : "forbidden" },
          rawBody.tooLarge ? 413 : 403,
          corsHeaders
        );
      }

      let payload;
      try {
        payload = JSON.parse(rawBody.text);
      } catch {
        return jsonResponse({ error: "forbidden" }, 403, corsHeaders);
      }

      const packet = payload?.sealed ? payload : null;
      if (packet) {
        try {
          payload = await sessionCodec.unseal(await sessionKey, "request:" + pathname, packet);
        } catch {
          return jsonResponse({ error: "forbidden" }, 403, corsHeaders);
        }
      }
      const reply = async (data, status) => {
        if (!packet) return jsonResponse(data, status, corsHeaders);
        const message = await sessionCodec.seal(await sessionKey, "response:" + pathname + ":" + packet.iv, { data, status });
        return jsonResponse(message, 200, corsHeaders);
      };

      if (!payload || typeof payload !== "object" || Array.isArray(payload) || (!packet && !isValidNonce(payload.nonce, nonce))) {
        return jsonResponse({ error: "forbidden" }, 403, corsHeaders);
      }

      if (pathname === "/api/accounts") {
        try {
          const result = await listAccounts({ configDir, accountsDir });
          return reply(result, 200);
        } catch {
          return reply({ error: "read_failed" }, 500);
        }
      }

      const exported = await readAccountRefreshToken(accountsDir, payload.profile, configDir);
      if (!exported.ok) {
        const status = EXPORT_ERROR_STATUS[exported.error] || 500;
        return reply({ error: exported.error }, status);
      }

      return reply({ profile: exported.profile, refreshToken: exported.refreshToken }, 200);
    }

    return new Response(null, { status: 404, headers: securityHeaders });
  }

  return { fetch: fetchHandler, nonce, origin, port };
}

async function bindService(port, options) {
  let handler;
  if (typeof globalThis.Bun?.serve === "function") {
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port,
      idleTimeout: REQUEST_TIMEOUT_MS / 1000,
      fetch: (request) => handler.fetch(request),
    });
    handler = createServiceHandler({ ...options, port: server.port });
    return { port: server.port, stop: () => server.stop(true) };
  }

  const server = http.createServer({
    requestTimeout: REQUEST_TIMEOUT_MS,
    headersTimeout: REQUEST_TIMEOUT_MS,
    connectionsCheckingInterval: 1000,
  }, async (req, res) => {
    try {
      const response = await handler.fetch({
        method: req.method,
        url: req.url,
        headers: new Headers(req.headers),
        // The handler checks Host, method, path, Origin and length before pulling.
        get body() { return Readable.toWeb(req); },
      });
      res.statusCode = response.status;
      response.headers.forEach((value, key) => res.setHeader(key, value));
      if (!req.complete) res.setHeader("Connection", "close");
      res.end(Buffer.from(await response.arrayBuffer()));
    } catch {
      res.writeHead(500, { Connection: "close" }).end();
    }
  });
  server.setTimeout(REQUEST_TIMEOUT_MS);
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
  handler = createServiceHandler({ ...options, port: server.address().port });
  return {
    port: handler.port,
    stop: () => new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
      server.closeAllConnections();
    }),
  };
}

function addressInUse(error, port) {
  if (error?.code) return error.code === "EADDRINUSE";
  return typeof globalThis.Bun?.serve === "function"
    && error?.message === `Failed to start server. Is port ${port} in use?`;
}

async function startService({
  port = DEFAULT_PORT, configDir, accountsDir, hostedSession = false,
  nonce = randomBytes(32).toString("hex"), pageDir,
} = {}) {
  port = port === 0 ? 0 : sessionCodec.servicePort(port);
  const options = { configDir, accountsDir, hostedSession, nonce };
  const controller = new AbortController();
  let bound, readiness, retry, stopping;

  async function bind() {
    if (readiness && !readiness.current()) return;
    const handle = await bindService(port, options);
    try {
      if (!controller.signal.aborted && (!readiness || readiness.current())) {
        readiness?.listening();
        bound = handle;
        port = handle.port;
        return;
      }
    } finally {
      if (bound !== handle) await handle.stop();
    }
  }

  async function retryBinding() {
    for (let ms = 100; ; ms = Math.min(ms * 2, 1600)) {
      try {
        await delay(ms, undefined, { signal: controller.signal, ref: false });
        await bind();
        return;
      } catch (error) {
        if (controller.signal.aborted) return;
        if (!addressInUse(error, port)) {
          console.error("AGY service could not bind:", error.message);
          return;
        }
      }
    }
  }

  if (pageDir) {
    try {
      readiness = await openReadiness(pageDir, port);
    } catch (error) {
      console.error("AGY page readiness is unavailable:", error.message);
    }
  }
  try {
    await bind();
  } catch (error) {
    if (!port || !addressInUse(error, port)) {
      readiness?.stop();
      throw error;
    }
    retry = retryBinding();
  }
  return {
    port, origin: `http://127.0.0.1:${port}`, nonce,
    stop() {
      controller.abort();
      return stopping ??= (async () => {
        try {
          readiness?.stop();
        } finally {
          await retry;
          await bound?.stop();
        }
      })();
    },
  };
}

// Reloads can import a fresh copy in the same host process. Retire that
// process's previous listener or waiter before the replacement starts.
const serviceSlot = Symbol.for("novadesk-agy-rt-import.service");
let instance, shutdown;
export default {
  id: "novadesk-agy-rt-import",
  async server(input, options) {
    if (!instance) {
      const previous = globalThis[serviceSlot];
      instance = (async () => {
        const old = await previous?.catch(() => undefined);
        await old?.stop();
        return startService({
          port: sessionCodec.servicePort(options?.port),
          configDir: input.directory,
          hostedSession: true,
          pageDir: resolveAssetPath("./page/"),
        });
      })();
      globalThis[serviceSlot] = instance;
    }
    const current = instance;
    try {
      await current;
    } catch (error) {
      if (instance === current) instance = undefined;
      if (globalThis[serviceSlot] === current) delete globalThis[serviceSlot];
      throw error;
    }
    return {};
  },
  async stop() {
    const current = instance;
    if (!current) return shutdown;
    instance = undefined;
    shutdown = (async () => {
      try {
        await (await current).stop();
      } finally {
        if (globalThis[serviceSlot] === current) delete globalThis[serviceSlot];
      }
    })();
    return shutdown;
  },
};

export const _internal = { startService, createServiceHandler };

// A standalone session is started explicitly by its owner, outside NovaDesk.
// Its key is shown only on an interactive terminal and expires with the process.
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url
    && process.argv[2] === "--workbench") {
  if (!process.stdout.isTTY) {
    console.error("Open an interactive terminal to start a private workbench session.");
    process.exitCode = 1;
  } else {
    const session = await startService({ port: 0, configDir: process.argv[3] || "" });
    console.log("Open this local file in your browser:", resolveAssetPath("./page/index.html"));
    console.log("Local session code:", session.port + "." + session.nonce);
    console.log("Press Ctrl+C to end this session.");
  }
}
