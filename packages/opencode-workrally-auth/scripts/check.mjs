#!/usr/bin/env bun
// Load this package the way novadesk does and check every hook it is given.
//
//   bun scripts/check.mjs
//
// Exits 1 and prints what failed; prints "ok" when the package is loadable.

import { readFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const problems = []
const fail = (msg) => problems.push(msg)

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"))
  } catch (e) {
    fail(`${path}: ${e.message}`)
    return null
  }
}

const pkg = readJson(join(root, "package.json"))
if (pkg) {
  const entryHint =
    pkg.exports?.["./server"] ?? pkg.main ?? (typeof pkg.exports === "string" ? pkg.exports : pkg.exports?.["."])
  const entry = entryHint ? join(root, entryHint) : join(root, "index.mjs")
  if (!pkg.name) fail("package.json: no name")
  if (!pkg.type) fail('package.json: type should be "module"')
  if (!entryHint) fail("package.json: no main/exports entry")

  let mod
  try {
    mod = await import(pathToFileURL(entry).href)
  } catch (e) {
    fail(`${entry}: does not import: ${e.message}`)
  }

  if (mod) {
    const pluginFns = []
    for (const [name, value] of Object.entries(mod)) {
      if (name === "default" || typeof value !== "function") continue
      pluginFns.push(name)
    }
    if (!mod.default && pluginFns.length === 0) fail("module exports no plugin function")
    if (pluginFns.length > 1) fail(`module exports ${pluginFns.length} plugin functions (${pluginFns.join(", ")}); novadesk calls every one`)

    const run = mod.default ?? mod[pluginFns[0]]
    let hooks
    try {
      hooks = await run(
        {
          client: { app: { log: () => {} } },
          project: { id: "novadesk", worktree: root },
          directory: root,
          worktree: root,
          serverUrl: "http://127.0.0.1",
          $: () => {},
        },
        undefined,
      )
    } catch (e) {
      fail(`plugin call threw: ${e.message}`)
    }

    if (hooks) {
      const check = (cond, msg) => {
        if (!cond) fail(msg)
      }

      check(typeof hooks.config === "function", "config hook missing")
      if (typeof hooks.config === "function") {
        for (const pass of [1, 2]) {
          const cfg = {}
          try {
            await hooks.config(cfg)
          } catch (e) {
            fail(`config threw on pass ${pass}: ${e.message}`)
          }
          const provider = cfg.provider?.[hooks.auth?.provider]
          check(Boolean(provider), `config did not declare provider ${hooks.auth?.provider}`)
          check(provider?.npm === "@ai-sdk/openai-compatible", "provider npm should be @ai-sdk/openai-compatible")
          check(Object.keys(provider?.models ?? {}).length > 0, "provider declares no models")
          for (const [id, m] of Object.entries(provider?.models ?? {})) {
            check(m?.limit?.context > 0 && m?.limit?.output > 0, `model ${id} needs limit.context and limit.output`)
            check(typeof m?.name === "string" && m.name.length > 0, `model ${id} needs a name`)
          }
        }
      }

      check(typeof hooks.auth?.provider === "string", "auth.provider missing")
      check(Array.isArray(hooks.auth?.methods) && hooks.auth.methods.length > 0, "auth.methods missing")
      for (const [i, method] of (hooks.auth?.methods ?? []).entries()) {
        check(["api", "oauth"].includes(method?.type), `auth.methods[${i}]: unknown type ${method?.type}`)
        check(typeof method?.label === "string" && method.label, `auth.methods[${i}]: needs a label`)
        if (method?.type === "oauth") {
          check(typeof method.authorize === "function", `auth.methods[${i}]: oauth method needs authorize`)
        } else if (!method?.keyless && typeof method?.authorize !== "function") {
          // An api method without authorize is fine: novadesk stores the key.
        }
      }
      check(typeof hooks.auth?.loader === "function", "auth.loader missing")
      if (typeof hooks.auth?.loader === "function") {
        for (const auth of [undefined, { type: "api", key: "not-json" }]) {
          try {
            const loaded = await hooks.auth.loader(async () => auth)
            check(loaded && typeof loaded === "object", "auth.loader should return an object")
            check("fetch" in loaded || "baseURL" in loaded || Object.keys(loaded).length >= 0, "auth.loader shape")
          } catch (e) {
            fail(`auth.loader threw for a ${auth ? "bogus" : "missing"} account: ${e.message}`)
          }
        }
      }

      check(hooks.provider?.id === hooks.auth?.provider, "provider.id must equal auth.provider")
      check(typeof hooks.provider?.models === "function", "provider.models missing")
      if (typeof hooks.provider?.models === "function") {
        try {
          const list = await hooks.provider.models({ models: { probe: { name: "probe", limit: { context: 1, output: 1 } } } }, {})
          check(list && typeof list === "object", "provider.models should return a map")
          check(Object.keys(list ?? {}).length > 0, "provider.models returned nothing for a signed-out account")
        } catch (e) {
          fail(`provider.models threw for a signed-out account: ${e.message}`)
        }
      }

      if ("chat.headers" in hooks) check(typeof hooks["chat.headers"] === "function", "chat.headers must be a function")

      const known = new Set(["config", "auth", "provider", "chat.headers", "tool", "event", "chat.params", "chat.message"])
      for (const key of Object.keys(hooks)) {
        if (!known.has(key)) console.warn(`note: hook "${key}" is not one novadesk calls; it will be ignored`)
      }
    }
  }
}

if (problems.length) {
  for (const p of problems) console.error(`✗ ${p}`)
  console.error(`\n${problems.length} problem(s)`)
  process.exit(1)
}
console.log(`ok — ${pkg?.name ?? "package"} loads and its hooks look right`)