// The host side of the plugin: NovaDesk's Bun host loads this module (the
// OpenCode v1 shape), calls server(), and the local service starts. The
// page is only a guide page: it navigates its own frame to the service.
import { createService } from "./lib/service.mjs";
import { DEFAULT_PORT, parsePort } from "./lib/limits.mjs";

let started = null;

function portFrom(options) {
  return parsePort(options?.port, DEFAULT_PORT);
}

function start(options) {
  if (!started) {
    // Do not write runtime.js inside the plugin directory: NovaDesk's pathsStamp
    // watcher restarts the plugin host whenever files in the plugin folder change.
    const service = createService({
      port: portFrom(options),
      portSpan: 1,
      runtimeFile: null,
    });
    started = service
      .start()
      .then((info) => {
        if (info.listening) {
          console.log(`[prompt-hub] listening on http://127.0.0.1:${info.port}`);
        } else {
          // The previous host may still hold the configured port for a moment.
          // Keep waiting on that port rather than drifting to another port
          // that novadesk.page.service does not proxy to.
          console.log(`[prompt-hub] port ${info.port} is held; waiting...`);
          info.ready?.then(
            (ready) => {
              if (ready?.listening) {
                console.log(`[prompt-hub] listening on http://127.0.0.1:${ready.port}`);
              }
            },
            (error) => console.error(`[prompt-hub] could not start: ${error?.message || error}`),
          );
        }
        return info;
      })
      .catch((error) => {
        console.error(`[prompt-hub] could not start: ${error?.message || error}`);
        started = null;
        return null;
      });
  }
  return started;
}

export default {
  id: "novadesk-prompt-hub",
  server: async (_input, options) => {
    await start(options);
    return {};
  },
};
