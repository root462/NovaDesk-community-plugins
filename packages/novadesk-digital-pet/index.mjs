// novadesk-digital-pet · plugin entry
//
// Loaded by novadesk's Bun host as an OpenCode v1 plugin (the page-chat
// pattern): the entry registers no providers and no tools — it borrows the
// host process to run
//   1. the pet watcher: polls novadesk's usage API and feeds the engine
//   2. the pet page server: a local HTTP server the sidebar page navigates to
//
// Nothing is injected into any agent's context; requests are never modified.

import { createPetAdapter } from "./lib/pet.adapter.mjs";
import { createPetWatcher } from "./lib/pet.watcher.mjs";
import { createPetServer } from "./lib/pet.server.mjs";

const DEFAULTS = {
  enabled: true,
  notifications: true,
  includeCacheTokens: false,
  backfill: false,
  pollSeconds: 20,
  gatewayUrl: "http://127.0.0.1:3425",
  dbPath: "",
  port: 3571,
};

let adapter = null;
let watcher = null;
let server = null;
let activeKey = null;
let lifecycle = Promise.resolve();

async function applyOptions(options) {
  const opts = { ...DEFAULTS, ...(options && typeof options === "object" ? options : {}) };
  if (opts.enabled === false) {
    if (watcher) {
      await watcher.stop();
      watcher = null;
    }
    if (server) {
      await server.close();
      server = null;
    }
    adapter = null;
    activeKey = null;
    console.log("[novadesk-digital-pet] disabled by options");
    return;
  }

  const dbPath = typeof opts.dbPath === "string" && opts.dbPath.trim() ? opts.dbPath.trim() : undefined;
  const port = Number.isFinite(Number(opts.port)) && Number(opts.port) >= 0 ? Number(opts.port) : 3571;
  const nextKey = `${port}::${dbPath ?? ""}`;

  // 端口和库路径没变且服务仍健康时，绝不拆掉重绑，避免热重载造成前端拒绝连接
  const canReuseServer = server && !server.isClosed() && activeKey === nextKey && adapter;

  if (watcher) {
    await watcher.stop();
    watcher = null;
  }

  if (!canReuseServer) {
    if (server) {
      await server.close();
      server = null;
    }
    adapter = createPetAdapter({ dbPath, notifyGate: () => opts.notifications !== false });
    watcher = createPetWatcher({
      adapter,
      gatewayUrl: opts.gatewayUrl,
      pollSeconds: opts.pollSeconds,
      includeCacheTokens: opts.includeCacheTokens === true,
      notifications: opts.notifications !== false,
      backfill: opts.backfill === true,
    });
    // 页面上的「立即刷新」直接调 watcher 的 pollNow，不用等下一轮
    server = createPetServer({ adapter, port, pollNow: () => watcher?.pollNow() });
    activeKey = nextKey;
    await server.start();
  } else {
    watcher = createPetWatcher({
      adapter,
      gatewayUrl: opts.gatewayUrl,
      pollSeconds: opts.pollSeconds,
      includeCacheTokens: opts.includeCacheTokens === true,
      notifications: opts.notifications !== false,
      backfill: opts.backfill === true,
    });
    if (!server.isServing()) await server.start();
  }

  watcher.start();
}

export default {
  id: "novadesk-digital-pet",
  server: async (_input, options) => {
    // the host calls this on load (and again after a hot reload with new
    // options) — serialize lifecycle transitions so concurrent calls never race
    lifecycle = lifecycle
      .then(() => applyOptions(options))
      .catch((e) => {
        console.log("[novadesk-digital-pet] start failed:", e?.message ?? e);
      });
    await lifecycle;
    return {};
  },
};
