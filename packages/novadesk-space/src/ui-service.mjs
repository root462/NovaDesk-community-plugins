import { randomBytes, timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";

/** Header required on every API request. The token is only delivered in the UI HTML. */
export const UI_TOKEN_HEADER = "x-novadesk-space-token";

const TOKEN_PLACEHOLDER = "__NOVADESK_SPACE_UI_TOKEN__";
const MAX_BODY_BYTES = 16 * 1024;
const ACCESS = new Set(["read", "write", "sensitive"]);
const PAGE_DIR = fileURLToPath(new URL("../page/", import.meta.url));

class RequestError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function messageOf(error) {
  return String(error?.message || error || "Unknown error").slice(0, 1000);
}

function isObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function parseSpaceId(value, { allowEmpty = false } = {}) {
  if (allowEmpty && value === "") return "";
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.length > 512 ||
    /[\u0000-\u001f\u007f]/.test(value)
  ) {
    throw new RequestError(400, "invalid_space_id", "spaceId must be a non-empty string of at most 512 characters.");
  }
  return value.trim();
}

async function readJsonObject(req, { optional = false } = {}) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) {
      throw new RequestError(413, "body_too_large", `JSON body exceeds ${MAX_BODY_BYTES} bytes.`);
    }
    chunks.push(chunk);
  }
  if (!size) {
    if (optional) return {};
    throw new RequestError(400, "missing_body", "A JSON request body is required.");
  }
  const contentType = String(req.headers["content-type"] || "").toLowerCase();
  if (!/^application\/json(?:\s*;|$)/.test(contentType)) {
    throw new RequestError(415, "unsupported_media_type", "Content-Type must be application/json.");
  }
  let body;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new RequestError(400, "invalid_json", "Request body is not valid JSON.");
  }
  if (!isObject(body)) {
    throw new RequestError(400, "invalid_body", "JSON body must be an object.");
  }
  return body;
}

/**
 * Create the Space selector's local HTTP service. Nothing listens until start().
 *
 * backend must implement getUiState(), refreshSpaces(), saveSelection({spaceId,
 * access}), and testConnection(spaceId). start() resolves to the returned service
 * object; close() is idempotent. url and port reflect the ephemeral port after
 * start(). host is intentionally restricted to 127.0.0.1.
 *
 * Security follows NovaDesk's page-chat example: exact loopback Host and allowed
 * Origin checks, plus a random token injected into the service-served HTML.
 * The token is never logged or exposed by an unauthenticated API endpoint.
 */
export function createUiService({ backend, host = "127.0.0.1", port = 0 } = {}) {
  if (host !== "127.0.0.1") {
    throw new RangeError("The Space UI service only binds to 127.0.0.1.");
  }
  const requestedPort = Number(port);
  if (!Number.isInteger(requestedPort) || requestedPort < 0 || requestedPort > 65535) {
    throw new RangeError("port must be an integer from 0 to 65535.");
  }
  for (const method of ["getUiState", "refreshSpaces", "saveSelection", "testConnection"]) {
    if (typeof backend?.[method] !== "function") {
      throw new TypeError(`backend.${method} must be a function.`);
    }
  }

  const token = randomBytes(32).toString("hex");
  let starting = null;
  let closing = null;
  let closed = false;

  const server = createServer((req, res) => {
    handle(req, res).catch((error) => {
      if (res.headersSent) {
        res.destroy();
        return;
      }
      const status = error instanceof RequestError ? error.status : 500;
      const code = error instanceof RequestError ? error.code : "internal_error";
      const message = error instanceof RequestError ? error.message : `UI service failed: ${messageOf(error)}`;
      sendJson(req, res, status, { error: message, code });
    });
  });

  function actualPort() {
    const address = server.address();
    return address && typeof address === "object" ? address.port : requestedPort;
  }

  function ownOrigins() {
    const p = actualPort();
    return new Set([`http://127.0.0.1:${p}`, `http://localhost:${p}`]);
  }

  function assertRequestSource(req) {
    const p = actualPort();
    const requestHost = String(req.headers.host || "").toLowerCase();
    if (!new Set([`127.0.0.1:${p}`, `localhost:${p}`]).has(requestHost)) {
      throw new RequestError(403, "forbidden_host", "Forbidden Host: use the Space page served by this loopback service.");
    }
    const origin = req.headers.origin;
    if (origin !== undefined && origin !== "null" && !ownOrigins().has(origin)) {
      throw new RequestError(403, "forbidden_origin", "Forbidden Origin: use the Space page served by NovaDesk.");
    }
  }

  function corsHeaders(req) {
    const origin = req.headers.origin;
    const allow = origin === "null" ? "null" : origin && ownOrigins().has(origin) ? origin : "null";
    return {
      "access-control-allow-origin": allow,
      "access-control-allow-headers": `content-type, ${UI_TOKEN_HEADER}`,
      "access-control-allow-methods": "GET, POST, OPTIONS",
      vary: "Origin",
    };
  }

  function tokenMatches(req) {
    const supplied = Buffer.from(String(req.headers[UI_TOKEN_HEADER] || ""));
    const expected = Buffer.from(token);
    return supplied.length === expected.length && timingSafeEqual(supplied, expected);
  }

  function sendJson(req, res, status, body) {
    res.writeHead(status, {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      ...corsHeaders(req),
    });
    res.end(JSON.stringify(body));
  }

  function sendAsset(req, res, status, body, contentType, { html = false } = {}) {
    const p = actualPort();
    const own = `http://127.0.0.1:${p}`;
    const local = `http://localhost:${p}`;
    const headers = {
      "content-type": contentType,
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
    };
    if (html) {
      // Explicit whole sources are required by WebKit in NovaDesk's opaque frame.
      headers["content-security-policy"] = [
        "default-src 'none'",
        `script-src 'self' ${own} ${local}`,
        `style-src 'self' ${own} ${local}`,
        `connect-src 'self' ${own} ${local}`,
        "img-src data:",
        "base-uri 'none'",
        "form-action 'none'",
      ].join("; ");
    } else {
      // JS and CSS contain no credentials. The opaque frame loads them cross-origin.
      headers["access-control-allow-origin"] = "*";
    }
    res.writeHead(status, headers);
    res.end(body);
  }

  async function backendCall(method, args, action) {
    try {
      return await backend[method](...args);
    } catch (error) {
      throw new RequestError(502, "backend_error", `${action}: ${messageOf(error)}`);
    }
  }

  async function backendState(method, args, action) {
    const state = await backendCall(method, args, action);
    if (!isObject(state)) {
      throw new RequestError(502, "invalid_backend_response", `${action}: backend did not return a state object.`);
    }
    return state;
  }

  async function handleApi(req, res, path) {
    if (req.method === "OPTIONS") {
      res.writeHead(204, corsHeaders(req));
      res.end();
      return;
    }
    if (!tokenMatches(req)) {
      sendJson(req, res, 403, {
        error: "Unauthorized: reload the Space page to obtain a new page token.",
        code: "unauthorized",
        reload: true,
      });
      return;
    }

    if (path === "/api/state") {
      if (req.method !== "GET") {
        res.setHeader("allow", "GET");
        throw new RequestError(405, "method_not_allowed", "Use GET for /api/state.");
      }
      sendJson(req, res, 200, await backendState("getUiState", [], "Could not load Space state"));
      return;
    }

    if (path === "/api/refresh") {
      if (req.method !== "POST") {
        res.setHeader("allow", "POST");
        throw new RequestError(405, "method_not_allowed", "Use POST for /api/refresh.");
      }
      await readJsonObject(req, { optional: true });
      sendJson(req, res, 200, await backendState("refreshSpaces", [], "Could not refresh Spaces"));
      return;
    }

    if (path === "/api/test") {
      if (req.method !== "POST") {
        res.setHeader("allow", "POST");
        throw new RequestError(405, "method_not_allowed", "Use POST for /api/test.");
      }
      const body = await readJsonObject(req);
      const spaceId = parseSpaceId(body.spaceId);
      const result = await backendCall("testConnection", [spaceId], "Connection test failed");
      if (!isObject(result) || typeof result.ok !== "boolean" || typeof result.message !== "string") {
        throw new RequestError(502, "invalid_backend_response", "Connection test failed: backend returned an invalid result.");
      }
      sendJson(req, res, 200, result);
      return;
    }

    if (path === "/api/selection") {
      if (req.method !== "POST") {
        res.setHeader("allow", "POST");
        throw new RequestError(405, "method_not_allowed", "Use POST for /api/selection.");
      }
      const body = await readJsonObject(req);
      const spaceId = parseSpaceId(body.spaceId, { allowEmpty: true });
      if (typeof body.access !== "string" || !ACCESS.has(body.access)) {
        throw new RequestError(400, "invalid_access", "access must be one of: read, write, sensitive.");
      }
      const selection = { spaceId, access: body.access };
      sendJson(req, res, 200, await backendState("saveSelection", [selection], "Could not save Space selection"));
      return;
    }

    throw new RequestError(404, "not_found", `Unknown API endpoint: ${path}`);
  }

  async function serveAsset(req, res, path) {
    if (req.method !== "GET") {
      res.setHeader("allow", "GET");
      throw new RequestError(405, "method_not_allowed", "UI assets only support GET.");
    }
    if (path === "/" || path === "/selector.html") {
      const source = await readFile(`${PAGE_DIR}selector.html`, "utf8");
      if (!source.includes(TOKEN_PLACEHOLDER)) {
        throw new Error("selector.html is missing its page-token placeholder.");
      }
      sendAsset(req, res, 200, source.replaceAll(TOKEN_PLACEHOLDER, token), "text/html; charset=utf-8", { html: true });
      return;
    }
    if (path === "/app.js") {
      sendAsset(req, res, 200, await readFile(`${PAGE_DIR}app.js`), "text/javascript; charset=utf-8");
      return;
    }
    if (path === "/style.css") {
      sendAsset(req, res, 200, await readFile(`${PAGE_DIR}style.css`), "text/css; charset=utf-8");
      return;
    }
    throw new RequestError(404, "not_found", "UI asset not found.");
  }

  async function handle(req, res) {
    assertRequestSource(req);
    let path;
    try {
      path = new URL(req.url || "/", "http://127.0.0.1").pathname;
    } catch {
      throw new RequestError(400, "invalid_url", "Invalid request URL.");
    }
    if (path.startsWith("/api/")) {
      await handleApi(req, res, path);
      return;
    }
    await serveAsset(req, res, path);
  }

  async function start() {
    if (closed) throw new Error("The Space UI service has been closed.");
    if (server.listening) return service;
    if (!starting) {
      starting = new Promise((resolve, reject) => {
        const onError = (error) => {
          server.off("listening", onListening);
          reject(error);
        };
        const onListening = () => {
          server.off("error", onError);
          resolve();
        };
        server.once("error", onError);
        server.once("listening", onListening);
        server.listen(requestedPort, host);
      });
    }
    try {
      await starting;
      return service;
    } catch (error) {
      starting = null;
      throw error;
    }
  }

  async function close() {
    closed = true;
    if (!server.listening) return;
    if (!closing) {
      closing = new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
        server.closeAllConnections?.();
      });
    }
    await closing;
  }

  const service = {
    server,
    start,
    close,
    get port() {
      return actualPort();
    },
    get url() {
      return `http://127.0.0.1:${actualPort()}`;
    },
  };
  return service;
}
