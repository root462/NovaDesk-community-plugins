// Run the page's service by hand:
//   node dist/serve.js [--port 3517] [--source cli|ledger] [--units zh|en] [--time-zone Asia/Tokyo]
import { startServer } from "./server";

function arg(name: string, fallback = ""): string {
  const at = process.argv.indexOf(name);
  return at >= 0 && process.argv[at + 1] ? process.argv[at + 1] : fallback;
}

const info = await startServer({
  port: Number(arg("--port", process.env.NOVADESK_KEY_USAGE_PORT || "3517")),
  source: arg("--source") as "" | "cli" | "ledger",
  novadesk: arg("--novadesk"),
  dir: arg("--dir"),
  currency: arg("--currency", "auto"),
  units: arg("--units", "auto"),
  timeZone: arg("--time-zone", "auto"),
});
console.log(`[key-usage] listening on http://127.0.0.1:${info.port}/`);
