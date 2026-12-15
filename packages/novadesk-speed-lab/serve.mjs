import { startServer } from "./lib/server.mjs";

const port = Number(process.env.PORT || process.env.NOVADESK_SPEED_LAB_PORT || 0);
const info = await startServer({ port });
console.log(`⚡ NovaDesk Speed & Effort Lab running at: http://127.0.0.1:${info.port}`);
