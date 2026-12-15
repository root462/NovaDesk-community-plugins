import path from "node:path";
import { DEFAULT_PORT, discoverGatewayUrl, resolveDataDir } from "./config.ts";
import { DreamRuntime, getSharedRuntime, setSharedRuntime } from "./scheduler.ts";
import { startLocalService } from "./server.ts";
import { DreamStore, moveStoreData } from "./store.ts";

interface NovaDeskPluginInput {
  directory?: string;
}

let startedServer: ReturnType<typeof startLocalService> | null = null;
let bindRetryTimer: ReturnType<typeof setInterval> | null = null;
let shutdownHooked = false;

function isAddrInUse(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const code = (err as { code?: unknown }).code;
  const msg = String((err as { message?: unknown }).message ?? err);
  return code === "EADDRINUSE" || msg.includes("EADDRINUSE") || msg.includes("in use");
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function registerShutdownCleanup(runtime: DreamRuntime): void {
  if (shutdownHooked) return;
  shutdownHooked = true;
  const cleanup = () => {
    if (bindRetryTimer) {
      clearInterval(bindRetryTimer);
      bindRetryTimer = null;
    }
    runtime.stop();
    if (startedServer) {
      try {
        startedServer.stop(true);
      } catch {
        // ignore
      }
      startedServer = null;
    }
  };
  process.once("SIGTERM", cleanup);
  process.once("SIGINT", cleanup);
  process.stdin?.once("close", cleanup);
  process.stdin?.once("end", cleanup);
}

/**
 * novadesk starts a new Bun host before stopping the previous one during plugin
 * reloads. Retry binding the configured port briefly so the handoff is seamless,
 * and fall back to background retries instead of failing plugin initialization.
 */
async function bindLocalServiceWithRetry(runtime: DreamRuntime, port: number): Promise<void> {
  if (startedServer) return;

  for (let attempt = 0; attempt < 8; attempt++) {
    try {
      startedServer = startLocalService(runtime, { port });
      return;
    } catch (err) {
      if (!isAddrInUse(err)) throw err;
      await sleep(150);
    }
  }

  // Port is still held (e.g. old host draining). Keep retrying in background.
  if (!bindRetryTimer) {
    bindRetryTimer = setInterval(() => {
      if (startedServer) {
        if (bindRetryTimer) {
          clearInterval(bindRetryTimer);
          bindRetryTimer = null;
        }
        return;
      }
      try {
        startedServer = startLocalService(runtime, { port });
        if (bindRetryTimer) {
          clearInterval(bindRetryTimer);
          bindRetryTimer = null;
        }
      } catch (err) {
        if (!isAddrInUse(err) && bindRetryTimer) {
          clearInterval(bindRetryTimer);
          bindRetryTimer = null;
        }
      }
    }, 500);
    if (typeof bindRetryTimer === "object" && "unref" in bindRetryTimer) {
      bindRetryTimer.unref();
    }
  }
}

/**
 * novadesk / OpenCode host entrypoint.
 * Starts the local Bun HTTP service (exposed to the sidebar page via `novadesk.page.service`)
 * and the ambient REM sleep scheduler, sharing state with `src/hooks.ts`.
 */
async function startCyberDreamPlugin(
  input?: NovaDeskPluginInput,
  options?: Record<string, unknown>,
): Promise<Record<string, never>> {
  const dataDir = path.resolve(resolveDataDir(input?.directory));
  const discoveredGateway = discoverGatewayUrl(input?.directory);

  const rawPort = Number(options?.port);
  const port = Number.isInteger(rawPort) && rawPort >= 1 && rawPort <= 65535 ? rawPort : DEFAULT_PORT;

  let runtime = getSharedRuntime();
  if (runtime && path.resolve(runtime.store.dataDir) !== dataDir) {
    // A gateway response got here first and created the runtime without knowing
    // novadesk's plugin directory (it can only fall back to the home dir). Move
    // what it recorded into the directory the host just told us about, instead
    // of either adopting the wrong place or dropping those samples.
    runtime.stop();
    moveStoreData(runtime.store.dataDir, dataDir);
    runtime = null;
  }
  if (!runtime) {
    const store = new DreamStore(dataDir, {
      gatewayUrl: discoveredGateway,
      ...(options ?? {}),
      port,
    });
    runtime = new DreamRuntime(store);
    setSharedRuntime(runtime);
  } else if (options && Object.keys(options).length > 0) {
    runtime.store.updateConfig({ ...options, port });
  }

  registerShutdownCleanup(runtime);
  runtime.start();
  await bindLocalServiceWithRetry(runtime, port);

  return {};
}

export default {
  id: "cyber-dream",
  server: startCyberDreamPlugin,
};
