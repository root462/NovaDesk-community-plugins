// NovaDesk side-page plugin entry for Antigravity Usage Monitor.
//
// Zero import-time side effects: the local HTTP server starts only when NovaDesk invokes
// server(input, options), and globalThis singleton state ensures repeated plugin reloads
// never collide on EADDRINUSE.

import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const PLUGIN_ID = "novadesk-antigravity-usage";
const HERE = path.dirname(fileURLToPath(import.meta.url));
const STATE_KEY = Symbol.for("novadesk-antigravity-usage.server-state");

function getState() {
  if (!globalThis[STATE_KEY]) {
    globalThis[STATE_KEY] = {
      starting: null,
      instance: null,
    };
  }
  return globalThis[STATE_KEY];
}

async function startPluginServer(_input, options = {}) {
  const state = getState();
  if (state.instance?.ok) {
    return {
      ok: true,
      port: state.instance.port,
      reused: true,
      owning: Boolean(state.instance.owning),
    };
  }

  if (!state.starting) {
    state.starting = import(pathToFileURL(path.join(HERE, "server.mjs")).href)
      .then((mod) =>
        mod.startServer({
          port: options?.port,
          autoSyncQuota: options?.autoSyncQuota,
          quotaRefreshSeconds: options?.quotaRefreshSeconds,
          currency: options?.currency,
          usdToCnyRate: options?.usdToCnyRate,
          billingDay: options?.billingDay,
        }),
      )
      .then((started) => {
        state.instance = started;
        return {
          ok: true,
          port: started.port,
          owning: Boolean(started.owning),
          reused: Boolean(started.reused),
        };
      })
      .catch((error) => {
        state.starting = null;
        console.error(`[${PLUGIN_ID}] server failed to start:`, error?.message || error);
        throw error;
      });
  }

  return await state.starting;
}

async function stopPluginServer() {
  const state = globalThis[STATE_KEY];
  if (!state) return;
  const inst = state.instance;
  state.instance = null;
  state.starting = null;
  if (inst?.close) {
    await inst.close();
  }
}

const plugin = {
  id: PLUGIN_ID,
  server: startPluginServer,
};

export default plugin;

// Standalone CLI launch: `node index.mjs`
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const portArg = process.env.PORT ? Number(process.env.PORT) : undefined;
  startPluginServer(null, portArg ? { port: portArg } : {})
    .then((res) => {
      console.log(`[${PLUGIN_ID}] listening on http://127.0.0.1:${res.port}/`);
      const shutdown = async () => {
        await stopPluginServer();
        process.exit(0);
      };
      process.once("SIGINT", shutdown);
      process.once("SIGTERM", shutdown);
    })
    .catch((err) => {
      console.error(`[${PLUGIN_ID}] failed:`, err?.message || err);
      process.exit(1);
    });
}
