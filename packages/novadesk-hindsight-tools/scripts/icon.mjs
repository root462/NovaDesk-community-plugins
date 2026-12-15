// Puts icon.svg into package.json as novadesk.icon. novadesk reads a plugin's
// picture from that field alone, as an https URL or a data:image URI; inline
// is the one that needs no host a network may block.
import { readFileSync, writeFileSync } from "node:fs"

const pkg = "package.json"
const text = readFileSync(pkg, "utf8")
const svg = readFileSync(new URL("../icon.svg", import.meta.url))
const icon = "data:image/svg+xml;base64," + svg.toString("base64")

const line = /("icon": ")data:image\/[^"]*(")/
const next = line.test(text)
  ? text.replace(line, `$1${icon}$2`)
  : text.replace(/("middleware": "[^"]*",)/, `$1\n    "icon": "${icon}",`)
if (next === text) throw new Error("package.json has no novadesk.middleware line to put the icon after")
writeFileSync(pkg, next)
console.log(`package.json: novadesk.icon is icon.svg, ${icon.length} characters`)
