import path from "node:path";
import { fileURLToPath } from "node:url";
import { createWorkbenchServer, DEFAULT_PORT, parsePort } from "./core.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const port = parsePort(process.env.NOVADESK_IMAGE_PORT, DEFAULT_PORT);
const dataDir = process.env.NOVADESK_IMAGE_DATA_DIR || path.resolve(__dirname, "..", ".data");
const envToken = String(process.env.NOVADESK_IMAGE_TOKEN || "").trim();
const allowUnauth = process.env.NOVADESK_IMAGE_ALLOW_NO_AUTH === "1" || !envToken;

createWorkbenchServer({ dataDir, port, token: envToken, allowUnauthenticated: allowUnauth })
  .then(async (srv) => {
    const bound = await srv.listen(port);
    console.log(
      `[novadesk-image-workbench] listening on http://127.0.0.1:${bound} (gateway: ${srv.novadesk.getBaseUrl()})`,
    );
    const stop = async () => {
      await srv.close();
      process.exit(0);
    };
    process.on("SIGINT", stop);
    process.on("SIGTERM", stop);
  })
  .catch((err) => {
    console.error("[novadesk-image-workbench] failed to start:", err);
    process.exit(1);
  });
