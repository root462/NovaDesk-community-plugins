// NovaDesk plugin host entry: starts the local loopback service for the
// Antigravity Quota sidebar page when NovaDesk loads the plugin.
// Never writes to stdout (stdout is NovaDesk plugin-host's JSON-RPC channel).

import { DEFAULT_PORT, startService } from "./service/server.mjs";

let started = null;

export const AgyQuotaService = async (input = {}, options = {}) => {
  if (!started) {
    const port = Number(process.env.NOVADESK_PAGE_PORT || process.env.PORT || DEFAULT_PORT);
    const novadeskDir = typeof input?.directory === "string" ? input.directory.trim() : "";
    const rawMode = process.env.NOVADESK_AGY_DATA_DIR_MODE || options?.dataDirMode;
    const dataDirMode = rawMode === "default" ? "default" : "auto";
    started = startService({
      port,
      host: "127.0.0.1",
      novadeskDir,
      dataDirMode,
      unref: true,
      quiet: true,
      retryOnBusy: true,
    }).catch((err) => {
      console.error("[novadesk-agy-usage] failed to start:", err?.message || err);
      started = null;
      return null;
    });
  }
  await started;
  return {};
};
