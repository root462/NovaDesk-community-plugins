import { existsSync, readFileSync } from "node:fs"
import { homedir } from "node:os"
import { dirname, join, resolve } from "node:path"

// providersPath finds novadesk's providers.json. Only the base URL of each
// provider is ever read: the file holds keys, and nothing here touches them.
export function providersPath(override) {
  const candidates = []
  if (override) candidates.push(join(override, "providers.json"))
  if (process.env.NOVADESK_CONFIG) candidates.push(join(process.env.NOVADESK_CONFIG, "providers.json"))
  if (process.env.XDG_CONFIG_HOME) {
    candidates.push(join(process.env.XDG_CONFIG_HOME, "novadesk", "providers.json"))
  }
  candidates.push(join(homedir(), ".config", "novadesk", "providers.json"))
  if (process.env.APPDATA) candidates.push(join(process.env.APPDATA, "novadesk", "providers.json"))
  for (const path of candidates) {
    if (existsSync(path)) return path
  }
  return ""
}

// configDir is the folder novadesk keeps its settings in, or "" when it is not
// found.
export function configDir(override) {
  const path = providersPath(override)
  return path ? dirname(path) : ""
}

// ownOptions is what the user set on this plugin in plugins.json. The host
// may hand the plugin a port of its own (a command's host moves a page's
// service off the port the app's host holds), and this tells the two apart.
export function ownOptions(dir, override) {
  const base = configDir(override)
  if (!base) return {}
  let parsed
  try {
    parsed = JSON.parse(readFileSync(join(base, "plugins.json"), "utf8"))
  } catch {
    return {}
  }
  const mine = resolve(dir)
  for (const entry of parsed?.plugins ?? []) {
    const spec = typeof entry?.spec === "string" ? entry.spec.replace(/^file:\/\//, "") : ""
    if (!spec) continue
    try {
      if (resolve(spec) === mine) return entry.options && typeof entry.options === "object" ? entry.options : {}
    } catch {
      // a spec that is no path is another plugin's
    }
  }
  return {}
}

export function readChats(override) {
  const path = providersPath(override)
  if (!path) return { path: "", chats: {} }
  let parsed
  try {
    parsed = JSON.parse(readFileSync(path, "utf8"))
  } catch {
    return { path, chats: {} }
  }
  const chats = {}
  for (const provider of parsed?.providers ?? []) {
    if (!provider || typeof provider.id !== "string") continue
    const chat = typeof provider.chat === "string" ? provider.chat.trim().replace(/\/+$/, "") : ""
    if (chat) chats[provider.id] = chat
  }
  return { path, chats }
}

// setProviderUrl hands the change to novadesk's own CLI, which validates it,
// backs the file up and keeps every other provider as it is.
export async function setProviderUrl(id, url) {
  const exe = process.env.NOVADESK_EXE
  if (!exe) return { ok: false, error: "no NOVADESK_EXE" }
  try {
    // Awaiting the shell promise is what runs it; the promise itself settles
    // with { stdout, stderr, exitCode }.
    const out = await Bun.$`${exe} provider set ${id} url=${url}`.quiet().nothrow()
    const code = out?.exitCode
    if (code !== 0) return { ok: false, error: `novadesk exited ${code ?? "?"}: ${firstLine(out?.stderr)}` }
    // Read it back: a zero exit is not the same as the file having changed.
    const { chats } = readChats()
    const now = typeof chats[id] === "string" ? chats[id].trim().replace(/\/+$/, "") : ""
    if (now !== String(url).trim().replace(/\/+$/, "")) {
      return { ok: false, error: "novadesk kept the old url" }
    }
    return { ok: true }
  } catch (err) {
    return { ok: false, error: String(err?.name || "spawn failed") }
  }
}

// firstLine is the start of what novadesk printed on stderr, short enough to
// show in the page and with nothing of a key in it (novadesk prints none).
function firstLine(stream) {
  const text = stream ? String(stream) : ""
  const line = text.split(/\r?\n/).find((l) => l.trim())
  return line ? line.trim().slice(0, 160) : "no output"
}
