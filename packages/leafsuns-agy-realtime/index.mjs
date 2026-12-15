import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
let starting = null;

const plugin = {
  id: "leafsuns-agy-realtime",
  server: async (_input, options) => {
    if (!starting) {
      const n = Number(options?.port);
      const port = Number.isInteger(n) && n > 0 && n < 65536 ? n : undefined;
      const dataDir = typeof options?.dataDir === "string" ? options.dataDir : "";
      starting = import(pathToFileURL(path.join(here, "server.mjs")).href)
        .then((m) => m.startServer({ port, dataDir }))
        .then((res) => ({ ok: true, port: res.port }))
        .catch((err) => {
          starting = null;
          console.error("[leafsuns-agy-realtime] server not started:", err?.message || err);
          throw err;
        });
    }
    return await starting;
  },
};

export default plugin;

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const portArgIdx = process.argv.indexOf("--port");
  const cliPort = portArgIdx !== -1 ? Number(process.argv[portArgIdx + 1]) : undefined;
  plugin.server({}, Number.isInteger(cliPort) ? { port: cliPort } : {}).then(
    (r) => {
      console.log(`leafsuns-agy-realtime listening on http://127.0.0.1:${r.port}/`);
    },
    (e) => {
      console.error(`[leafsuns-agy-realtime] failed: ${e?.message || e}`);
      process.exit(1);
    }
  );
}
