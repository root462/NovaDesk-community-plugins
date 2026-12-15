// Applies the models ticked for iCode in novadesk's Agents page to iCode's own
// model profiles: <config dir>/models/novadesk-<slug>-<hash>.yaml, one per model.
// settings.yaml only changes if iCode's active profile was one of ours when it
// was removed (e.g. on Disconnect).
import crypto from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { readJson, readText, writeJsonIfChanged, writeTextAtomic } from "./icode-files.mjs"
import { getScalar, removeScalar, setScalar } from "./yaml-edit.mjs"

export const PROFILE_MARKER = "novadesk-agent-icode"
const PROFILE_PREFIX = "novadesk-"
const SETTINGS_KEY = ["model", "profile", "active"]
const DEFAULT_MAX_CONTEXT = 200000
const DEFAULT_MAX_OUTPUT = 32000
// chrys.service.context.compaction.budgets.MIN_DERIVABLE_CONTEXT_TOKENS
const MIN_CONTEXT = 100

export function icodeConfigDir(opts = {}) {
  const platform = opts.platform ?? process.platform
  const env = opts.env ?? process.env
  const home = opts.homedir ?? os.homedir()
  if (platform === "win32") {
    const appdata = typeof env.APPDATA === "string" && env.APPDATA.trim() ? env.APPDATA.trim() : path.join(home, "AppData", "Roaming")
    return path.join(appdata, "chrys")
  }
  return path.join(home, ".chrys")
}

export function configPaths(configDir) {
  return {
    modelsDir: path.join(configDir, "models"),
    settings: path.join(configDir, "settings.yaml"),
  }
}

export function profilePathFor(configDir, id) {
  return path.join(configDir, "models", `${id}.yaml`)
}

function positiveInt(value) {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0
}

// Returns null when nothing is connected. A connected iCode with no model
// ticked has `models: []` and stays a selection.
export function selectionFrom(staged) {
  if (!staged || typeof staged !== "object" || Array.isArray(staged)) return null
  const gateway = staged.gateway && typeof staged.gateway === "object" ? staged.gateway : {}
  const v1 = typeof gateway.v1 === "string" ? gateway.v1.trim() : ""
  const key = typeof gateway.key === "string" ? gateway.key.trim() : ""
  if (!v1 || !key || !Array.isArray(staged.models)) return null
  const models = []
  const seen = new Set()
  for (const raw of staged.models) {
    if (!raw || typeof raw !== "object") continue
    const id = typeof raw.id === "string" ? raw.id.trim() : ""
    if (!id || seen.has(id)) continue
    seen.add(id)
    models.push({
      id,
      name: typeof raw.name === "string" ? raw.name : "",
      context: positiveInt(raw.context),
      output: positiveInt(raw.output),
      vision: raw.images === true,
    })
  }
  return {
    gateway: {
      url: typeof gateway.url === "string" ? gateway.url.trim() : "",
      v1,
      key,
    },
    models,
  }
}

// Safe iCode profile id / file name stem, with a hash so models never collide.
export function profileIdFor(modelId) {
  const raw = String(modelId ?? "").trim()
  const hash = crypto.createHash("sha256").update(raw).digest("hex").slice(0, 8)
  let slug = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
  if (slug.length > 32) slug = slug.slice(0, 32).replace(/-+$/g, "")
  return `${PROFILE_PREFIX}${slug || "model"}-${hash}`
}

function cleanName(value) {
  return String(value ?? "")
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80)
}

function yamlQuote(value) {
  return "'" + String(value).replace(/'/g, "''") + "'"
}

export function profileFields(model, gateway) {
  const modelId = typeof model.id === "string" ? model.id.trim() : ""
  const givenContext = positiveInt(model.context)
  const givenOutput = positiveInt(model.output)
  const maxContext = givenContext ? Math.max(givenContext, MIN_CONTEXT) : DEFAULT_MAX_CONTEXT
  const maxOutput = givenOutput
    ? Math.min(givenOutput, maxContext)
    : maxContext >= DEFAULT_MAX_OUTPUT * 2
      ? DEFAULT_MAX_OUTPUT
      : Math.max(1, Math.floor(maxContext / 2))
  return {
    id: profileIdFor(modelId),
    name: "NovaDesk · " + (cleanName(model.name) || modelId),
    provider: "openai",
    api_style: "chat_completions",
    model_id: modelId,
    max_context_tokens: maxContext,
    max_output_tokens: maxOutput,
    base_url: gateway.v1,
    api_key: gateway.key,
    bypass_proxy: true,
    stream: true,
    vision: model.vision === true,
  }
}

export function profileYaml(model, gateway) {
  const f = profileFields(model, gateway)
  return [
    `# Written by ${PROFILE_MARKER}, novadesk's iCode agent plugin.`,
    "# Removed when iCode is disconnected from novadesk.",
    `id: ${f.id}`,
    `name: ${yamlQuote(f.name)}`,
    `provider: ${f.provider}`,
    `api_style: ${f.api_style}`,
    `model_id: ${yamlQuote(f.model_id)}`,
    `max_context_tokens: ${f.max_context_tokens}`,
    `max_output_tokens: ${f.max_output_tokens}`,
    `base_url: ${yamlQuote(f.base_url)}`,
    `api_key: ${yamlQuote(f.api_key)}`,
    `bypass_proxy: ${f.bypass_proxy}`,
    `stream: ${f.stream}`,
    `vision: ${f.vision}`,
    "",
  ].join("\n")
}

function settingsOriginOf(text) {
  const cur = getScalar(text ?? "", SETTINGS_KEY)
  return cur.found
    ? { hadActive: true, raw: cur.raw, comment: cur.comment || "" }
    : { hadActive: false, raw: "", comment: "" }
}

// Puts the previous active pointer back when iCode's active profile is one of
// removedIds; a different profile chosen by the user is left alone.
function restoreSettingsIfOwned(p, state, removedIds) {
  const settingsNow = readText(p.settings)
  if (settingsNow === null || removedIds.size === 0) return false
  const cur = getScalar(settingsNow, SETTINGS_KEY)
  if (!(cur.found && removedIds.has(cur.value))) return false
  const origin = state.settingsOrigin && typeof state.settingsOrigin === "object" ? state.settingsOrigin : { hadActive: false }
  const next = origin.hadActive
    ? setScalar(settingsNow, SETTINGS_KEY, String(origin.raw ?? ""), { comment: String(origin.comment ?? "") })
    : removeScalar(settingsNow, SETTINGS_KEY)
  if (next !== settingsNow) writeTextAtomic(p.settings, next)
  const after = readText(p.settings)
  if (state.settingsExisted === false && after !== null && after.trim() === "") {
    fs.rmSync(p.settings, { force: true })
  }
  return next !== settingsNow
}

function removeOwnedFile(filePath, entry) {
  const backup = entry && typeof entry.backup === "string" ? entry.backup : null
  const now = readText(filePath)
  if (backup !== null) {
    if (now !== backup) {
      writeTextAtomic(filePath, backup)
      return true
    }
    return false
  }
  if (now !== null && now.includes(PROFILE_MARKER)) {
    fs.rmSync(filePath, { force: true })
    return true
  }
  return false
}

export function applySelection({ configDir, statePath, selection }) {
  const p = configPaths(configDir)
  fs.mkdirSync(p.modelsDir, { recursive: true })
  const stateFile = readJson(statePath)
  if (!stateFile.ok && !stateFile.missing) {
    throw new Error(`state file ${statePath} is unreadable; remove it to reconnect cleanly`)
  }
  let state =
    stateFile.ok && stateFile.value && typeof stateFile.value === "object" && stateFile.value.files && typeof stateFile.value.files === "object"
      ? stateFile.value
      : null
  if (!state) {
    const settingsBefore = readText(p.settings)
    state = {
      settingsExisted: settingsBefore !== null,
      settingsOrigin: settingsOriginOf(settingsBefore),
      files: {},
    }
  }

  let changed = false
  const desired = new Map()
  for (const model of selection.models) {
    if (!model || typeof model.id !== "string" || !model.id.trim()) continue
    const id = profileIdFor(model.id.trim())
    if (!desired.has(id)) desired.set(id, profileYaml(model, selection.gateway))
  }

  for (const [id, yaml] of desired) {
    const filePath = profilePathFor(configDir, id)
    const now = readText(filePath)
    if (!Object.prototype.hasOwnProperty.call(state.files, id)) {
      // Remember a user's file with the same name to put back on Disconnect.
      const backup = now !== null && !now.includes(PROFILE_MARKER) ? now : null
      state.files[id] = { backup }
    }
    if (now !== yaml) {
      writeTextAtomic(filePath, yaml)
      changed = true
    }
  }

  const removedIds = new Set()
  for (const id of Object.keys(state.files)) {
    if (desired.has(id)) continue
    if (removeOwnedFile(profilePathFor(configDir, id), state.files[id])) changed = true
    delete state.files[id]
    removedIds.add(id)
  }

  if (restoreSettingsIfOwned(p, state, removedIds)) changed = true
  writeJsonIfChanged(statePath, state)
  return {
    changed,
    profilePaths: [...desired.keys()].map((id) => profilePathFor(configDir, id)),
    removed: [...removedIds],
  }
}

export function restoreIcode({ configDir, statePath }) {
  const p = configPaths(configDir)
  const stateFile = readJson(statePath)
  if (!stateFile.ok && !stateFile.missing) {
    throw new Error(`state file ${statePath} is unreadable; remove it to disconnect cleanly`)
  }
  if (stateFile.missing) return { restored: false, cleared: false }
  if (!stateFile.ok || !stateFile.value || typeof stateFile.value !== "object") {
    fs.rmSync(statePath, { force: true })
    return { restored: false, cleared: true }
  }
  const state = stateFile.value
  let restored = false
  const files = state.files && typeof state.files === "object" ? state.files : {}
  const removedIds = new Set(Object.keys(files))
  for (const id of removedIds) {
    if (removeOwnedFile(profilePathFor(configDir, id), files[id])) restored = true
  }
  if (restoreSettingsIfOwned(p, state, removedIds)) restored = true
  fs.rmSync(statePath, { force: true })
  return { restored, cleared: true }
}
