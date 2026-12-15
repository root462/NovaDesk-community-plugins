import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { copyFile, writeFile } from "node:fs/promises";
import { icons } from "../ui/icons.mjs";

export const buildOptions = {
  absWorkingDir: fileURLToPath(new URL("../", import.meta.url)),
  entryPoints: ["ui/entry.mjs"], bundle: true, format: "iife", target: "es2020",
  outfile: "ui/page.js", legalComments: "none", charset: "utf8",
};

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  await writeFile(new URL("../ui/icon.svg", import.meta.url), icons.compact + "\n");
  await copyFile(new URL("../node_modules/lucide/LICENSE", import.meta.url), new URL("../ui/THIRD-PARTY-NOTICES.txt", import.meta.url));
  await build(buildOptions);
  console.log("Built ui/page.js (prebuilt classic script, compatible with the NovaDesk page sandbox).");
}
