// Run the page's service outside NovaDesk, for development and for the
// browser checks: node dev.mjs, then open the printed address. The page
// gets its token from its own HTML, so no token is printed or put in a URL.
import { createService } from "./lib/service.mjs";
import { DEFAULT_PORT, parsePort } from "./lib/limits.mjs";

const port = parsePort(process.env.PORT, DEFAULT_PORT);
const service = createService({ port, runtimeFile: null });
const info = await service.start();

if (info.listening) {
  console.log(`Prompt Hub: http://127.0.0.1:${info.port}/`);
} else {
  console.log(`Ports ${info.candidates[0]}-${info.candidates.at(-1)} are held; waiting...`);
  const ready = await info.ready;
  console.log(`Prompt Hub: http://127.0.0.1:${ready.port}/`);
}

const stop = async () => {
  await service.close();
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
