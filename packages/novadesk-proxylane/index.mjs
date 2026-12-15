// novadesk-proxylane: a page in novadesk's window that shows the IP every
// account leaves from, flags accounts with no proxy or sharing one IP, and
// matches a pasted list of proxies to the accounts, one each.
//
// Loaded by novadesk's Bun host as an OpenCode v1 plugin. It adds no provider;
// it only starts the local service the page navigates to.

import { DEFAULT_PORT, startServer } from "./lib/server.mjs";

let started = null;

function start(options) {
  if (!started) {
    const wanted = Number(options?.port);
    const port = Number.isInteger(wanted) && wanted > 0 ? wanted : DEFAULT_PORT;
    started = Promise.resolve()
      .then(() => startServer({ port }))
      .then((info) => {
        console.log(`[proxylane] listening on http://127.0.0.1:${info.port}`);
        return info;
      })
      .catch((error) => {
        console.error("[proxylane] could not start:", error?.message || error);
        started = null;
        return null;
      });
  }
  return started;
}

export default {
  id: "proxylane",
  server: async (_input, options) => {
    await start(options);
    return {};
  },
};
