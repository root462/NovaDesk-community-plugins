// Runs the page's service by itself, to work on the page outside novadesk:
//   node lib/serve.mjs [--port 3462] [--config ~/.config/novadesk] [--gateway http://127.0.0.1:3425]
// then open http://127.0.0.1:<port>/ in a browser. In a browser's tab the
// page isn't in novadesk's sandboxed frame, so pass ?lang=zh&theme=dark by
// hand for the look it has there.
import { NAME, VERSION, startServer } from "./server.mjs";

const arg = (name) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};

const service = await startServer({ port: Number(arg("port")), configDir: arg("config"), gateway: arg("gateway") });
console.log(`[${NAME} ${VERSION}] listening on http://127.0.0.1:${service.port}/`);
