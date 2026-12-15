// scripts/check.mjs — load the plugin the way novadesk's host does and check
// what it gets, without starting novadesk. Run: bun scripts/check.mjs
// (or: node scripts/check.mjs)
//
// Checks, in the order the host would trip over them:
//   1. package.json names the entry (main) and novadesk fields
//   2. the entry exports only the plugin function (every exported function
//      is called as a plugin)
//   3. the plugin answers { tool: { … } }, each tool named as the host
//      takes it (^[A-Za-z0-9_-]{1,48}$) with an execute and a description
//      of at most 2000 characters
//   4. each tool's args is a JSON Schema object (the host passes its args
//      through as they are, so the schema is the model's only guardrail)
//   5. the plugin loads with no options and no key set (a missing key may
//      fail a call, never the load)

import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import path from "node:path"

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, "..")
const fail = (why) => {
  console.error(`check: ${why}`)
  process.exit(1)
}

const pkg = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"))
for (const k of ["name", "version", "main"]) if (!pkg[k]) fail(`package.json has no ${k}`)
if (!pkg.novadesk || typeof pkg.novadesk !== "object") fail("package.json has no novadesk field")
if (typeof pkg.description !== "string" || !pkg.description) fail("package.json has no description")

const mod = await import(path.join(root, pkg.main))
const fns = Object.entries(mod).filter(([n, v]) => typeof v === "function")
if (fns.length === 0) fail("the entry exports no plugin function")
const extra = fns.filter(([n]) => n !== "default")
if (extra.length) fail(`the entry exports more than the plugin function: ${extra.map(([n]) => n).join(", ")}`)

const plugin = mod.default ?? fns[0][1]
const input = {
  // the fields the host gives that the plugin may read
  directory: root,
  worktree: root,
  novadesk: { option: () => false, options: () => ({}), load: () => 0 },
}
const hooks = await plugin(input, pkg.novadesk.options ?? {})
if (!hooks || typeof hooks !== "object" || !hooks.tool || typeof hooks.tool !== "object") {
  fail("the plugin answers no { tool: { … } }")
}

const TOOL_NAME = /^[A-Za-z0-9_-]{1,48}$/
let n = 0
for (const [name, t] of Object.entries(hooks.tool)) {
  n++
  if (!TOOL_NAME.test(name)) fail(`tool name "${name}" isn't one the host takes`)
  if (!t || typeof t.execute !== "function") fail(`tool ${name} has no execute`)
  if (typeof t.description !== "string" || !t.description) fail(`tool ${name} has no description`)
  if (t.description.length > 2000) fail(`tool ${name}'s description is over 2000 characters`)
  const a = t.args
  if (!a || typeof a !== "object" || a.type !== "object" || !a.properties) {
    fail(`tool ${name}'s args isn't a JSON Schema object`)
  }
  if (!Array.isArray(a.required) || a.required.length === 0) {
    fail(`tool ${name} requires nothing: without zod, the schema is the only guardrail`)
  }
  console.log(`tool ${name}: ${t.description.length} chars, requires ${a.required.join(", ")}`)
}
if (n === 0) fail("the plugin gives no tool")
console.log(`check: OK — ${pkg.name}@${pkg.version}, ${n} tool${n === 1 ? "" : "s"}`)
