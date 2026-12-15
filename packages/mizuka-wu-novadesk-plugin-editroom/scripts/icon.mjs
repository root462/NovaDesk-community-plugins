// Keeps package.json's novadesk.icon the svg in assets/editroom.svg, inlined the
// way novadesk reads it (an https:// or data: URL, at most 1 MB). Run it after
// drawing: npm publish ships package.json, not the folder.
import { readFileSync, writeFileSync } from "node:fs";

const svg = readFileSync(new URL("../assets/editroom.svg", import.meta.url), "utf8");
const file = new URL("../package.json", import.meta.url);
const pkg = JSON.parse(readFileSync(file, "utf8"));
pkg.novadesk ??= {};
pkg.novadesk.icon = `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
writeFileSync(file, `${JSON.stringify(pkg, null, 2)}\n`);
console.log(`novadesk.icon: ${pkg.novadesk.icon.length} chars from assets/editroom.svg`);
