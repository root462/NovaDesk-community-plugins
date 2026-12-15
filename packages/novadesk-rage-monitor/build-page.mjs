// Package the same report assets used by the local daemon for NovaDesk's offline page.
import { readFileSync, writeFileSync, mkdirSync, copyFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const web = fileURLToPath(new URL("../src/rage/web/", import.meta.url));
const page = fileURLToPath(new URL("./page/", import.meta.url));
const assets = join(page, "report-assets");
mkdirSync(join(assets, "vendor"), { recursive: true });

for (const name of ["report-common.js", "report.js", "report-simple.js", "vendor/tailwindcss.js"]) {
  copyFileSync(join(web, name), join(assets, name));
}
for (const [source, target] of [["report.html", "index.html"], ["report-simple.html", "simple.html"]]) {
  const html = readFileSync(join(web, source), "utf8")
    .replace('<html lang="zh-CN"', '<html lang="zh-CN" data-novadesk-report')
    .replaceAll('src="/static/', 'src="./report-assets/')
    .replace('</head>', '<script src="./_novadesk/bridge.js"></script>\n<script src="./data.js"></script>\n</head>');
  writeFileSync(join(page, target), html);
}
