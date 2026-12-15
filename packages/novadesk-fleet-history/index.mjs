// Plugin entry: novadesk's plugin host calls `server(input, options)`.
// input.directory is novadesk's config directory (read only); everything this
// plugin writes goes to its own data dir (see src/config.mjs).
import { createEngine } from "./src/engine.mjs";
import { serveWithRetry } from "./src/http.mjs";
import { DEFAULTS, PLUGIN_ID, normalizeOptions } from "./src/config.mjs";

let state = null; // { engine, server }

export function start(input = {}, options = {}) {
  if (state) return state;
  const configDir = typeof input?.directory === "string" && input.directory.trim() ? input.directory.trim() : undefined;
  const engine = createEngine({ options, configDir });
  const port = normalizeOptions(options).port || DEFAULTS.port;
  // Port taken (the old plugin host during a reload, or another service): keep syncing and retry.
  const server = serveWithRetry(engine, port, { log: engine.log });
  engine.start();
  state = { engine, server };
  return state;
}

export function stop() {
  if (!state) return;
  state.server.stop();
  state.engine.stop();
  state = null;
}

export default {
  id: PLUGIN_ID,
  server: async (input = {}, options = {}) => {
    try {
      start(input, options);
    } catch {
      // Never take the plugin host down.
    }
    return {};
  },
};
