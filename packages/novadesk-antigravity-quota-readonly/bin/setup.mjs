#!/usr/bin/env node
import fs from "node:fs";
import { diagnose, installStatusLine, uninstallStatusLine } from "../lib/statusline-setup.mjs";
import { importManualJson, readCache, formatNovaDeskUsage } from "../lib/cache.mjs";
import { getCacheFile } from "../lib/paths.mjs";

const cmd = process.argv[2] || "help";

async function readAllStdin() {
  return new Promise((resolve) => {
    let data = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (c) => (data += c));
    process.stdin.on("end", () => resolve(data));
  });
}

if (cmd === "install") {
  const res = installStatusLine();
  if (!res.ok) {
    console.error("[error]", res.error);
    process.exit(1);
  }
  console.log("[ok] statusLine hook installed into:", res.settingsFile);
  console.log("[ok] command:", res.command);
  if (res.chained) {
    console.log("[ok] existing statusLine HUD preserved via transparent chaining.");
  }
  console.log("[note] The hook and its recovery record live separately from the repository.");
  console.log("[next] In NovaDesk: Providers -> antigravity-quota-readonly -> activate the local usage card.");
} else if (cmd === "uninstall") {
  const res = uninstallStatusLine({ cleanupRetained: process.argv[3] === "--cleanup-retained" });
  console.log(res.ok ? `[ok] statusLine result: ${res.restored}` : `[error] ${res.error}`);
  if (res.restored === "retained") {
    console.log("[note] The retained hook only forwards the original HUD. Run uninstall --cleanup-retained after confirming no other hook calls it.");
  }
  if (!res.ok) process.exit(1);
} else if (cmd === "doctor") {
  const d = diagnose();
  console.log(JSON.stringify(d, null, 2));
  if (d.hasCachedSnapshot) {
    console.log("\nPreview in NovaDesk Usage page:");
    console.log(JSON.stringify(formatNovaDeskUsage(readCache(getCacheFile())), null, 2));
  }
} else if (cmd === "import") {
  const fileArg = process.argv[3];
  const raw = fileArg ? fs.readFileSync(fileArg, "utf8") : await readAllStdin();
  const res = importManualJson(raw);
  if (!res.ok) {
    console.error("[error]", res.error);
    process.exit(1);
  }
  console.log("[ok] Imported snapshot into:", getCacheFile());
  console.log(JSON.stringify(formatNovaDeskUsage(res.state), null, 2));
} else {
  console.log(`Usage:
  node bin/setup.mjs install              Mount official agy statusLine hook (backs up & chains existing HUD)
  node bin/setup.mjs uninstall            Stop collection and restore settings when safe
  node bin/setup.mjs uninstall --cleanup-retained
                                          Remove a retained hook after checking other plugins no longer call it
  node bin/setup.mjs doctor               Check agy CLI, settings.json and cached snapshot
  node bin/setup.mjs import [file.json]   Import Option C JSON from stdin or file into local cache
                                          Example: agy usage --output-format json | node bin/setup.mjs import`);
}
