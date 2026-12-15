import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { DashboardStore } from "./parser.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const staticDir = path.join(here, "static");

const INDEX_HTML = fs.readFileSync(path.join(staticDir, "index.html"), "utf8");
const APP_CSS = fs.readFileSync(path.join(staticDir, "app.css"), "utf8");
const APP_JS = fs.readFileSync(path.join(staticDir, "app.js"), "utf8");

function sendJson(res, statusCode, data) {
  const body = JSON.stringify(data);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(body);
}

function sendText(res, statusCode, contentType, text) {
  res.writeHead(statusCode, {
    "Content-Type": contentType,
    "Cache-Control": "no-store",
  });
  res.end(text);
}

function extractConvId(fileName) {
  if (!fileName) return "";
  const norm = String(fileName).replace(/\\/g, "/");
  const m = norm.match(/(?:^|\/)([^/]+)\/\.system_generated\/logs\/transcript\.jsonl$/);
  return m ? m[1] : "";
}

async function probeExistingService(port) {
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 1200);
    const res = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: ctrl.signal });
    clearTimeout(timer);
    if (!res.ok) return false;
    const data = await res.json();
    return data?.ok === true && data?.service === "leafsuns-agy-realtime";
  } catch {
    return false;
  }
}

export async function startServer({ port = 3486, dataDir = "" } = {}) {
  const store = new DashboardStore(dataDir);
  const sseClients = new Set();
  const watchers = [];
  const pending = new Map();

  function broadcastUpdate(conversationId) {
    const payload = `data: ${JSON.stringify({ type: "updated", conversation_id: conversationId })}\n\n`;
    for (const res of sseClients) {
      try {
        res.write(payload);
      } catch {
        sseClients.delete(res);
      }
    }
  }

  function scheduleEvent(key) {
    pending.set(key, Date.now());
  }

  const debounceTimer = setInterval(() => {
    if (pending.size === 0) return;
    const now = Date.now();
    for (const [key, ts] of Array.from(pending.entries())) {
      if (now - ts >= 250) {
        pending.delete(key);
        if (key) store.recordLiveTrailingStep(key);
        broadcastUpdate(key);
      }
    }
  }, 120);

  const keepaliveTimer = setInterval(() => {
    for (const res of sseClients) {
      try {
        res.write(": ping\n\n");
      } catch {
        sseClients.delete(res);
      }
    }
  }, 25000);

  function startWatchers() {
    const brainDir = path.join(store.dataDir, "brain");
    if (fs.existsSync(brainDir)) {
      try {
        const w = fs.watch(brainDir, { recursive: true }, (_eventType, filename) => {
          const cid = extractConvId(filename);
          if (cid) scheduleEvent(cid);
        });
        w.on("error", () => {});
        watchers.push(w);
      } catch {
        // Platforms without recursive fs.watch support fall back to active polling.
      }
    }
    if (fs.existsSync(store.dataDir)) {
      try {
        const w = fs.watch(store.dataDir, { recursive: false }, (_eventType, filename) => {
          if (
            filename === "conversation_summaries.db" ||
            filename === "conversation_summaries.db-wal"
          ) {
            scheduleEvent("");
          }
        });
        w.on("error", () => {});
        watchers.push(w);
      } catch {}
    }
  }

  const server = http.createServer(async (req, res) => {
    const method = req.method || "GET";
    const parsedUrl = new URL(req.url || "/", "http://127.0.0.1");
    const pathname = parsedUrl.pathname;

    if (method !== "GET" && method !== "HEAD") {
      return sendJson(res, 405, { error: "method not allowed" });
    }

    if (pathname === "/" || pathname === "/index.html") {
      return sendText(res, 200, "text/html; charset=utf-8", INDEX_HTML);
    }
    if (pathname === "/app.css") {
      return sendText(res, 200, "text/css; charset=utf-8", APP_CSS);
    }
    if (pathname === "/app.js") {
      return sendText(res, 200, "application/javascript; charset=utf-8", APP_JS);
    }
    if (pathname === "/api/health") {
      return sendJson(res, 200, { ok: true, service: "leafsuns-agy-realtime" });
    }
    if (pathname === "/api/overview") {
      const period = parsedUrl.searchParams.get("period") || "all";
      const data = await store.getOverview(period);
      return sendJson(res, 200, data);
    }
    if (pathname.startsWith("/api/conversation/")) {
      const convId = decodeURIComponent(pathname.slice("/api/conversation/".length));
      const detail = await store.getConversation(convId);
      if (!detail) {
        return sendJson(res, 404, { error: "conversation not found" });
      }
      return sendJson(res, 200, detail);
    }
    if (pathname === "/api/events") {
      res.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
      });
      res.write(": connected\n\n");
      sseClients.add(res);
      req.on("close", () => {
        sseClients.delete(res);
      });
      return;
    }

    return sendJson(res, 404, { error: "not found" });
  });

  return await new Promise((resolve, reject) => {
    const onError = async (err) => {
      if (err && err.code === "EADDRINUSE" && port > 0) {
        const sameService = await probeExistingService(port);
        if (sameService) {
          clearInterval(debounceTimer);
          clearInterval(keepaliveTimer);
          resolve({ port, reused: true, close: async () => {} });
          return;
        }
      }
      clearInterval(debounceTimer);
      clearInterval(keepaliveTimer);
      reject(err);
    };

    server.once("error", onError);
    server.listen(port, "127.0.0.1", () => {
      server.off("error", onError);
      startWatchers();
      const addr = server.address();
      const boundPort = typeof addr === "object" && addr ? addr.port : port;
      resolve({
        port: boundPort,
        reused: false,
        close: () =>
          new Promise((done) => {
            clearInterval(debounceTimer);
            clearInterval(keepaliveTimer);
            for (const w of watchers) {
              try {
                w.close();
              } catch {}
            }
            for (const client of sseClients) {
              try {
                client.end();
              } catch {}
            }
            sseClients.clear();
            server.close(() => done());
          }),
      });
    });
  });
}
