import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { readFile as readFileAsync } from "node:fs/promises";
import { dirname, extname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { analyzeTelemetry, defaultUsagePath } from "./telemetry.mjs";
import { createProbeRunner, DEFAULT_GATEWAY, listGatewayModels, PROBE_MODES } from "./probe.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const UI_ROOT = join(ROOT, "ui");
const VERSION = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).version;

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".json": "application/json; charset=utf-8",
};

function corsHeaders(req) {
  return {
    "access-control-allow-origin": req.headers.origin === "null" ? "null" : "*",
    "access-control-allow-headers": "content-type",
    "access-control-allow-methods": "GET,POST,OPTIONS",
    vary: "Origin",
    "x-content-type-options": "nosniff",
    "cache-control": "no-store",
  };
}

function send(req, res, status, body, type = "application/json; charset=utf-8") {
  const data = typeof body === "string" || body instanceof Uint8Array ? body : JSON.stringify(body);
  res.writeHead(status, { "content-type": type, ...corsHeaders(req) });
  res.end(data);
}

async function readJsonBody(req) {
  const chunks = [];
  let len = 0;
  for await (const chunk of req) {
    len += chunk.length;
    if (len > 512 * 1024) throw new Error("Payload too large (>512KB)");
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

export async function startServer({
  port: customPort,
  usagePath = defaultUsagePath(),
  gateway = DEFAULT_GATEWAY,
  historyPath,
} = {}) {
  const hasCustomPort = customPort !== undefined && customPort !== null;
  const preferredPort = hasCustomPort ? Number(customPort) : Number(process.env.NOVADESK_SPEED_LAB_PORT || 0);
  const probeRunner = createProbeRunner({ historyPath });

  let modelsCache = { at: 0, list: [] };
  async function getModels(force = false) {
    if (!force && modelsCache.list.length && Date.now() - modelsCache.at < 30_000) {
      return modelsCache.list;
    }
    const list = await listGatewayModels(gateway);
    modelsCache = { at: Date.now(), list };
    return list;
  }

  const server = createServer(async (req, res) => {
    const url = new URL(req.url || "/", "http://127.0.0.1");
    const path = url.pathname;

    if (req.method === "OPTIONS") {
      res.writeHead(204, corsHeaders(req));
      return res.end();
    }

    try {
      if (path.startsWith("/api/")) {
        if (path === "/api/ping" && req.method === "GET") {
          return send(req, res, 200, {
            ok: true,
            service: "novadesk-speed-lab",
            version: VERSION,
            port: server.address()?.port,
          });
        }

        if (path === "/api/telemetry" && req.method === "GET") {
          const period = url.searchParams.get("period") || "7d";
          const agentFilter = url.searchParams.get("agent") || "";
          const modelFilter = url.searchParams.get("model") || "";
          const includeProbes = url.searchParams.get("probes") === "1";
          const report = await analyzeTelemetry({
            usagePath,
            period,
            agentFilter,
            modelFilter,
            includeProbes,
          });
          return send(req, res, 200, report);
        }

        if (path === "/api/models" && req.method === "GET") {
          let models = [];
          let gatewayError = "";
          try {
            models = await getModels(url.searchParams.get("refresh") === "1");
          } catch (err) {
            gatewayError = String(err?.message || err);
          }
          return send(req, res, 200, {
            models,
            modes: Object.values(PROBE_MODES),
            error: gatewayError,
          });
        }

        if (path === "/api/probe/status" && req.method === "GET") {
          return send(req, res, 200, {
            run: probeRunner.snapshot(),
            history: probeRunner.history(),
          });
        }

        if (path === "/api/probe/start" && req.method === "POST") {
          const body = await readJsonBody(req);
          try {
            const run = probeRunner.start({
              targets: body.targets,
              mode: body.mode || "code_stream",
              protocol: body.protocol || "auto",
              concurrency: Number(body.concurrency || 4),
              timeoutMs: Number(body.timeoutMs || 60_000),
              gateway,
            });
            return send(req, res, 202, { run });
          } catch (err) {
            return send(req, res, err?.code === "RUNNING" ? 409 : 400, {
              error: String(err?.message || err),
            });
          }
        }

        if (path === "/api/probe/stop" && req.method === "POST") {
          return send(req, res, 200, { stopped: probeRunner.stop(), run: probeRunner.snapshot() });
        }

        return send(req, res, 404, { error: `Unknown endpoint: ${path}` });
      }

      // Serve static UI files
      const decoded = decodeURIComponent(path);
      const file = resolve(UI_ROOT, `.${decoded === "/" ? "/index.html" : decoded}`);
      const rel = relative(UI_ROOT, file);
      if (rel.startsWith(`..${sep}`) || rel === ".." || resolve(file) === resolve(UI_ROOT)) {
        return send(req, res, 403, "Forbidden", "text/plain; charset=utf-8");
      }
      try {
        const data = await readFileAsync(file);
        return send(
          req,
          res,
          200,
          data,
          MIME[extname(file).toLowerCase()] || "application/octet-stream"
        );
      } catch {
        return send(req, res, 404, "Not Found", "text/plain; charset=utf-8");
      }
    } catch (err) {
      if (!res.headersSent) {
        return send(req, res, 500, { error: String(err?.message || err) });
      }
      res.end();
    }
  });

  function bind(p) {
    return new Promise((resolveBind, rejectBind) => {
      const onError = (err) => {
        server.removeListener("listening", onListening);
        rejectBind(err);
      };
      const onListening = () => {
        server.removeListener("error", onError);
        resolveBind();
      };
      server.once("error", onError);
      server.once("listening", onListening);
      server.listen(p, "127.0.0.1");
    });
  }

  const candidates =
    preferredPort === 0
      ? [0]
      : [preferredPort, preferredPort + 1, preferredPort + 2, 0];

  for (const candidate of candidates) {
    if (candidate > 0) {
      try {
        const ping = await fetch(`http://127.0.0.1:${candidate}/api/ping`, {
          signal: AbortSignal.timeout(800),
        });
        if (ping.ok) {
          const info = await ping.json();
          if (info?.service === "novadesk-speed-lab" && candidate === preferredPort) {
            return {
              port: candidate,
              reused: true,
              close: async () => {},
            };
          }
        }
      } catch {
        // Not running on candidate port
      }
    }
    try {
      await bind(candidate);
      break;
    } catch (err) {
      if (err?.code !== "EADDRINUSE") throw err;
    }
  }

  const actualPort = server.address().port;
  return {
    port: actualPort,
    reused: false,
    server,
    close: () => new Promise((r) => server.close(r)),
  };
}
