// The plugin's part for novadesk's plugin host (package.json's main): the
// page's local service (lib/server.mjs). It runs in the host novadesk starts
// for its plugins, listens on 127.0.0.1 alone, and ends with it.
//
// OpenCode's v1 form, as novadesk and OpenCode load it: server(input,
// options) is called once the module is loaded. input.directory is
// novadesk's config folder; options are the plugin's own, with the port its
// page's service is given (novadesk.page.service).
import { NAME, startServer } from "./lib/server.mjs";

let started;

export default {
  id: NAME,
  async server(input, options) {
    started ??= startServer({ port: options?.port, configDir: input?.directory }).catch((error) => {
      started = undefined;
      throw error;
    });
    await started;
    return {};
  },
};

// For the tests: the service started, and a way to stop it.
export const _internal = {
  stop() {
    const service = started;
    started = undefined;
    return service?.then((s) => s.close());
  },
};
