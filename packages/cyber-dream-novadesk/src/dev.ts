import path from "node:path";
import { DEFAULT_PORT, discoverGatewayUrl } from "./config.ts";
import { DreamRuntime, setSharedRuntime } from "./scheduler.ts";
import { startLocalService } from "./server.ts";
import { DreamStore } from "./store.ts";

const port = Number(process.env.PORT) || DEFAULT_PORT;
const dataDir = process.env.CYBER_DREAM_DATA_DIR || path.resolve(".cyber-dream-dev-data");
const store = new DreamStore(dataDir, {
  port,
  gatewayUrl: discoverGatewayUrl(),
});
const runtime = new DreamRuntime(store);
setSharedRuntime(runtime);
runtime.start();

const server = startLocalService(runtime, { port });
console.log(`ELECTRIC SHEEP (cyber-dream-novadesk) dev service running at http://127.0.0.1:${server.port}/`);
console.log(`Data directory: ${dataDir}`);
