// Builds the plugin: the host part (src → dist/plugin.js, dist/serve.js)
// with esbuild, and the page (web → dist/ui) with Vite.
import { build as esbuild } from "esbuild";
import { build as vite } from "vite";
import { rmSync } from "node:fs";

rmSync(new URL("../dist", import.meta.url), { recursive: true, force: true });

const common = {
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node18",
  packages: "external",
  logLevel: "warning",
  banner: { js: "// novadesk-key-usage — built file, see src/ in the repository" },
};
await esbuild({ ...common, entryPoints: ["src/plugin.ts"], outfile: "dist/plugin.js" });
await esbuild({ ...common, entryPoints: ["src/serve.ts"], outfile: "dist/serve.js" });
await vite({ configFile: "vite.config.ts", logLevel: "warn" });
console.log("built dist/plugin.js, dist/serve.js, dist/ui/");
