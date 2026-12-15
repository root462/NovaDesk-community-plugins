// The host part. NovaDesk loads this once when the plugin loads; it starts
// the local service the Maki page navigates to and keeps it running for
// the life of the host. It never re-binds an already-running service.

import { startService } from "./service.mjs";

const instance = Symbol.for("novadesk.maki-agent.service.v1");

export default async function MakiAgent(input, options = {}) {
  if (process.env.NOVADESK_MAKI_SKIP_SERVICE === "1") return {};

  if (!globalThis[instance]) {
    const service = await startService(options);
    globalThis[instance] = service;
    // The host owns shutdown; never install signal handlers or terminate a
    // process shared with other plugins.
    process.once("exit", () => {
      void globalThis[instance]?.stop?.();
    });
  }
  return {};
}
