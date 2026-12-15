import { createJobManager } from "./lib/jobs.mjs";
import { DEFAULT_GATEWAY_URL, ensureLoopbackNoProxy, normalizeGatewayUrl } from "./lib/novadesk.mjs";
import { createScheduler } from "./lib/schedule.mjs";
import { createLoopbackServer, DEFAULT_PORT, hostOK, originOK } from "./lib/server.mjs";
import { createStore } from "./lib/store.mjs";

ensureLoopbackNoProxy();

let activeServer = null;
let activeScheduler = null;
let activeJobs = null;
let activeStore = null;
let activePort = null;
let lastStartError = null;
let pluginOptions = {};
let exitHooksBound = false;

const RETRY_DELAYS_MS = [150, 300, 500];

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parsePort(value) {
  const port = Number(value ?? DEFAULT_PORT);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    return null;
  }
  return port;
}

function isPortBindError(err) {
  const code = String(err?.code || err?.errno || "").toUpperCase();
  const msg = String(err?.message || "").toLowerCase();
  return (
    code === "EADDRINUSE" ||
    code === "EACCES" ||
    msg.includes("in use") ||
    msg.includes("address already") ||
    msg.includes("failed to start server") ||
    msg.includes("port")
  );
}

function getGatewayUrl() {
  const saved = activeStore?.getState?.()?.gatewayUrl;
  return normalizeGatewayUrl(saved || pluginOptions.gatewayUrl || DEFAULT_GATEWAY_URL);
}

function bindExitHooksOnce() {
  if (exitHooksBound) return;
  exitHooksBound = true;
  const cleanup = () => {
    stopRunning();
  };
  try {
    process.once("SIGTERM", cleanup);
    process.once("SIGINT", cleanup);
    process.once("beforeExit", cleanup);
  } catch {
    // ignore
  }
}

function stopRunning() {
  try {
    activeScheduler?.stop();
  } catch {
    // ignore
  }
  try {
    activeJobs?.stopAll();
  } catch {
    // ignore
  }
  try {
    activeServer?.stop();
  } catch {
    // ignore
  }
  activeScheduler = null;
  activeJobs = null;
  activeServer = null;
  activePort = null;
}

async function startOnConfiguredPort(server, port, { retryDelays = RETRY_DELAYS_MS } = {}) {
  // Retry briefly on the exact configured port to smooth over NovaDesk hot-reload handoff.
  // Never silently bind an undeclared fallback port.
  let lastErr = null;
  for (let i = 0; i <= retryDelays.length; i++) {
    try {
      server.start(port);
      return server.port;
    } catch (err) {
      lastErr = err;
      if (!isPortBindError(err)) throw err;
      if (i < retryDelays.length) {
        await sleep(retryDelays[i]);
      }
    }
  }
  throw new Error(
    `Port ${port} is already in use or unavailable (${lastErr?.message || "bind failed"}). Pick another port in plugin settings and reload.`,
  );
}

export default {
  id: "novadesk-fingerprint",
  async server(_input, options) {
    ensureLoopbackNoProxy();
    bindExitHooksOnce();
    pluginOptions = options ?? {};
    lastStartError = null;
    const port = parsePort(pluginOptions.port);
    if (port === null) {
      lastStartError = `Invalid port option: ${pluginOptions.port}`;
      console.error(`[novadesk-fingerprint] ${lastStartError}`);
      return {};
    }

    if (activeServer && activePort === port) {
      return {};
    }
    if (activeServer && activePort !== port) {
      stopRunning();
    }

    try {
      activeStore = createStore({ dataDir: pluginOptions.dataDir });
      activeJobs = createJobManager({ store: activeStore, getGatewayUrl });
      activeScheduler = createScheduler({ store: activeStore, jobs: activeJobs, getGatewayUrl });
      activeServer = createLoopbackServer({
        port,
        store: activeStore,
        jobs: activeJobs,
        scheduler: activeScheduler,
        getGatewayUrl,
      });
      const retryDelays = Array.isArray(pluginOptions._retryDelaysMs) ? pluginOptions._retryDelaysMs : RETRY_DELAYS_MS;
      activePort = await startOnConfiguredPort(activeServer, port, { retryDelays });
      activeScheduler.start();
      console.log(`[novadesk-fingerprint] workbench listening on http://127.0.0.1:${activePort}`);
    } catch (err) {
      lastStartError = err?.message ?? String(err);
      console.error(`[novadesk-fingerprint] ${lastStartError}`);
      stopRunning();
    }
    return {};
  },
};

export const _internal = {
  hostOK,
  originOK,
  getPort: () => activePort,
  getLastError: () => lastStartError,
  getToken: () => activeServer?.token ?? null,
  stop: stopRunning,
};
