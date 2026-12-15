// Loads every package's plugin the way OpenCode (and novadesk) do and checks
// the shape of what it returns: an auth hook with a provider, a loader and
// methods OpenCode knows, or, for a plugin of tools alone, its tools. It
// signs in to nothing and sends no request.
import { readdirSync, readFileSync, existsSync } from "node:fs"
import { basename, join, resolve } from "node:path"
import { pathToFileURL } from "node:url"

const here = resolve(import.meta.dirname, "..")
const packRoot = join(here, "packages")
// a monorepo copy checks every package under packages/; this repository's
// copy checks the one package at the repository's root
const atRoot = !existsSync(packRoot)
const root = atRoot ? here : packRoot
const only = process.argv[2]
let failed = 0
for (const name of atRoot ? [basename(here)] : readdirSync(root)) {
  if (only && name !== only) continue
  const dir = atRoot ? here : join(root, name)
  const pj = join(dir, "package.json")
  if (!existsSync(pj)) continue
  const pkg = JSON.parse(readFileSync(pj, "utf8"))
  // gateway middleware and routings, agents and pages have no OpenCode
  // plugin; their own tests check them
  if (pkg.novadesk?.middleware || pkg.novadesk?.gateway || pkg.novadesk?.agent) continue
  if (pkg.novadesk?.page && !pkg.main && !pkg.exports) continue
  const problems = []
  try {
    const mod = await import(pathToFileURL(join(dir, pkg.main ?? "index.mjs")).href)
    const fns = Object.values(mod).filter((v) => typeof v === "function")
    if (!fns.length) problems.push("exports no plugin function")
    const client = { app: { log: async () => {} }, auth: { set: async () => {} }, tui: { showToast: async () => {} }, config: { get: async () => ({ data: {} }) } }
    for (const fn of fns) {
      const hooks = await fn({ client, directory: process.cwd(), worktree: process.cwd(), $: undefined, project: {} })
      // a plugin of tools alone: each one a name an MCP client takes, a
      // description, arguments and an execute
      if (!hooks?.auth && hooks?.tool) {
        const tools = Object.entries(hooks.tool)
        if (!tools.length) problems.push(`${fn.name}: no tools`)
        for (const [n, t] of tools) {
          if (!/^[A-Za-z0-9_-]{1,48}$/.test(n)) problems.push(`${fn.name}: tool name ${n}`)
          if (typeof t?.execute !== "function") problems.push(`${fn.name}: ${n} has no execute`)
          if (typeof t?.description !== "string" || !t.description) problems.push(`${fn.name}: ${n} has no description`)
          if (!t?.args || typeof t.args !== "object") problems.push(`${fn.name}: ${n} has no args`)
        }
        continue
      }
      const auth = hooks?.auth
      if (!auth) { problems.push(`${fn.name}: no auth hook`); continue }
      if (typeof auth.provider !== "string" || !auth.provider) problems.push(`${fn.name}: auth.provider`)
      if (typeof auth.loader !== "function") problems.push(`${fn.name}: auth.loader`)
      if (!Array.isArray(auth.methods) || !auth.methods.length) problems.push(`${fn.name}: auth.methods`)
      for (const m of auth.methods ?? []) {
        if (!["oauth", "api"].includes(m.type)) problems.push(`${fn.name}: method type ${m.type}`)
        if (m.type === "oauth" && typeof m.authorize !== "function") problems.push(`${fn.name}: ${m.label} has no authorize`)
      }
      if (hooks.config) {
        const cfg = { provider: {} }
        await hooks.config(cfg)
        const p = cfg.provider[auth.provider]
        if (p && (!p.npm || !p.models || !Object.keys(p.models).length)) problems.push(`${fn.name}: config gives ${auth.provider} no npm or models`)
      }
    }
    // the opencode v2 loader reads none of the above: its plugin is the
    // default export — an id and a setup — and the setup has to survive a
    // bare context (every domain it registers against is feature-detected)
    // and answer the cleanup. The two forms ship together: a package
    // carrying the v2 default carries its V1 plugin function beside it, and
    // this repository's package — the one checked here — is required to
    // carry both, either one alone a broken release.
    const def = mod.default
    if (def !== undefined) {
      if (typeof def?.id !== "string" || !def.id) problems.push("default export: no id")
      if (typeof def?.setup !== "function") problems.push("default export: no setup")
      if (!fns.length) problems.push("default export without a plugin function beside it")
      if (typeof def?.setup === "function") {
        try {
          const cleanup = await def.setup({})
          if (typeof cleanup === "function") await cleanup()
        } catch (e) {
          problems.push(`default export: setup failed (${String(e?.message ?? e)})`)
        }
      }
    }
    if (atRoot && def === undefined) problems.push("exports no default definition (the opencode v2 adapter)")
  } catch (e) {
    problems.push(String(e?.stack ?? e))
  }
  if (problems.length) failed++
  console.log(problems.length ? `✗ ${name}\n  ${problems.join("\n  ")}` : `✓ ${name}`)
}
process.exit(failed ? 1 : 0)
