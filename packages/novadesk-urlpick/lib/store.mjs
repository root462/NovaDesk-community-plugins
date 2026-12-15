import { randomBytes } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { DEFAULTS, ID_RE, sanitizeConfig } from "./decision.mjs"

const configName = "urlpick.config.json"
const stateName = "urlpick.state.json"
const tokenName = "urlpick.token"

// The files live outside the plugin's folder on purpose: a plugin added by
// its path is stamped by its files, and a write inside it would have novadesk
// start its host again and again.
export function dataDirFor(base) {
  const dir = join(base, "plugin-work", "urlpick")
  try {
    mkdirSync(dir, { recursive: true })
    return dir
  } catch {
    return ""
  }
}

export const configFile = (dir) => join(dir, configName)
export const stateFile = (dir) => join(dir, stateName)

function readJSON(path) {
  if (!path || !existsSync(path)) return null
  try {
    return JSON.parse(readFileSync(path, "utf8"))
  } catch {
    return null
  }
}

// writeJSON writes beside the file and renames over it, so a reader never
// sees half a file.
function writeJSON(path, value) {
  const tmp = `${path}.tmp`
  writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, "utf8")
  renameSync(tmp, path)
}

export function loadConfig(dir) {
  const raw = readJSON(configFile(dir))
  return raw ? sanitizeConfig(raw) : null
}

// saveConfig keeps the config the graphical UI sends. It lives beside the
// state, outside the plugin's folder, so writing it never has novadesk stamp
// the plugin and start its host again.
export function saveConfig(dir, cfg) {
  try {
    writeJSON(configFile(dir), cfg)
    return true
  } catch {
    return false
  }
}

// loadToken is the secret the UI's HTML carries. It is kept beside the state
// rather than made anew for every host, so a page that is open while novadesk
// restarts the plugin's host (every saved option) goes on talking to the new
// service without a reload. Another site still cannot learn it: the HTML it
// is in is not readable cross-origin, and the frame's ancestors are limited
// to this computer's own addresses.
export function loadToken(dir) {
  const path = join(dir, tokenName)
  const kept = readJSON(path)
  if (typeof kept?.token === "string" && /^[0-9a-f]{32}$/.test(kept.token)) return kept.token
  const token = randomBytes(16).toString("hex")
  try {
    writeJSON(path, { token })
  } catch {
    // a folder that cannot be written still serves: the token lasts as long
    // as this host does
  }
  return token
}

// seedConfig is the first run's config: every provider of this novadesk whose
// base URL names the vendor this plugin was written for, each with the URL
// it has now. Nothing is switched until a second URL is added.
export function seedConfig(chats, match = "nyro") {
  const providers = {}
  for (const [id, chat] of Object.entries(chats || {})) {
    if (!ID_RE.test(id)) continue
    let host = ""
    try {
      host = new URL(chat).host.toLowerCase()
    } catch {
      continue
    }
    if (!host.includes(match)) continue
    providers[id] = { urls: [{ url: chat, enabled: true }] }
  }
  return sanitizeConfig({ ...DEFAULTS, providers })
}

export function loadState(dir) {
  const raw = readJSON(stateFile(dir))
  if (!raw || typeof raw !== "object") return { providers: {}, rounds: 0, lastRoundAt: 0 }
  return {
    providers: raw.providers && typeof raw.providers === "object" ? raw.providers : {},
    rounds: Number(raw.rounds) || 0,
    lastRoundAt: Number(raw.lastRoundAt) || 0,
    lastRoundWhy: typeof raw.lastRoundWhy === "string" ? raw.lastRoundWhy : "",
  }
}

export function saveState(dir, state) {
  writeJSON(stateFile(dir), state)
}
