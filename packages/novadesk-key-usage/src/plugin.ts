// NovaDesk's plugin host loads dist/plugin.js as an OpenCode v1 plugin and
// calls `server` with the plugin's options. The page's local service runs
// inside that host, so it stops when NovaDesk stops the plugin.
import { startServer, type ServerOptions } from "./server";

let started: Promise<unknown> | null = null;
let startedKey = "";

const str = (v: unknown, d = "") => (typeof v === "string" ? v : d);

export default {
  id: "novadesk-key-usage",
  server: async (_input: unknown, options: Record<string, unknown> = {}) => {
    const opts: ServerOptions = {
      port: Number(options?.port) || 3517,
      novadesk: str(options?.novadesk),
      dir: str(options?.dir),
      currency: str(options?.currency, "auto"),
      units: str(options?.units, "auto"),
      timeZone: str(options?.timeZone, "auto"),
      allowHosts: str(options?.allowHosts),
      trustProxy: options?.trustProxy !== false,
      digestWebhook: str(options?.digestWebhook),
      digestTime: str(options?.digestTime, "09:00"),
    };
    const key = JSON.stringify(opts);
    if (!started || startedKey !== key) {
      startedKey = key;
      started = startServer(opts).catch((e) => {
        started = null;
        console.error(`[key-usage] ${(e as Error)?.message || e}`);
        throw e;
      });
    }
    // never hold up NovaDesk's plugin load for long: the launcher retries
    await Promise.race([started.catch(() => {}), new Promise((r) => setTimeout(r, 3000))]);
    return {};
  },
};
