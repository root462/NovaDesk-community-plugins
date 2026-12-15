import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { dirname, join } from "node:path"

import { PATHS } from "./config.mjs"
import { WEB_BASE } from "./manifest.mjs"
import { ApiError, apiFetch, deepFind, numberOrNull } from "./http.mjs"

const DEVICE_ID_FILE = join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "novadesk", "floatboat-device.json")
const DEVICE_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}$/iu

export function unwrap(body) {
  if (!body || typeof body !== "object") return body
  if (body.data && typeof body.data === "object" && !Array.isArray(body.data)) return body.data
  return body
}

export function persistentDeviceId(file = DEVICE_ID_FILE) {
  try {
    const saved = JSON.parse(readFileSync(file, "utf8"))
    const value = String(saved?.deviceId ?? "").trim()
    if (DEVICE_ID_PATTERN.test(value)) return value
  } catch {}

  const created = `${hex(8)}-${hex(4)}-4${hex(3)}-a${hex(3)}-${hex(12)}`
  try {
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, JSON.stringify({ deviceId: created }), "utf8")
  } catch {}
  return created
}

function hex(length) {
  return Array.from({ length }, () => Math.floor(Math.random() * 16).toString(16)).join("")
}

function tokensOf(raw) {
  const body = unwrap(raw)
  const accessToken = body?.access_token ?? body?.accessToken
  const refreshToken = body?.refresh_token ?? body?.refreshToken
  const expiresIn = Number(body?.expires_in ?? body?.expiresIn ?? 0)
  if (!accessToken || !refreshToken) {
    throw new ApiError(502, "bad_response", "上游 token 响应无效（缺 access_token / refresh_token）", raw)
  }
  return { accessToken, refreshToken, expiresIn }
}

async function postTokens(path, json, signal) {
  const raw = await apiFetch(`${WEB_BASE}${path}`, {
    method: "POST",
    json,
    signal,
    timeoutMs: 30_000,
    retries: 0,
  })
  return tokensOf(raw)
}

export async function exchangeCode({ code, state, deviceId, signal }) {
  return postTokens(PATHS.exchange, { code, state, deviceId: deviceId ?? null }, signal)
}

export async function refreshTokens({ refreshToken, signal }) {
  return postTokens(PATHS.refresh, { refresh_token: refreshToken }, signal)
}

export async function fetchUser(accessToken, { signal } = {}) {
  const raw = await apiFetch(`${WEB_BASE}${PATHS.user}`, { token: accessToken, signal })
  const body = unwrap(raw)
  const user = body?.user ?? body

  const id = String(user?.id ?? user?.userId ?? "").trim()
  const email = typeof user?.email === "string" ? user.email : ""
  const name = typeof user?.name === "string" ? user.name : typeof user?.nickname === "string" ? user.nickname : ""

  const creditsObj = body?.credits ?? deepFind(body, "credits") ?? null
  const billing = body?.billing ?? deepFind(body, "billing") ?? null

  return {
    id,
    email,
    name,
    credits: numberOrNull(creditsObj?.remainingCredits),
    hasActiveSubscription: billing?.hasActiveSubscription === true,
    membershipLevel: typeof billing?.membershipLevel === "string" ? billing.membershipLevel : null,
    expiresAt: typeof billing?.expiresAt === "string" ? billing.expiresAt : null,
  }
}

export async function fetchNewApiKey(accessToken, { signal } = {}) {
  const raw = await apiFetch(`${WEB_BASE}${PATHS.newapiKey}`, {
    method: "POST",
    json: {},
    token: accessToken,
    signal,
    retries: 0,
  })
  const key = extractApiKey(raw)
  if (!key) {
    throw new ApiError(502, "bad_response", "上游没有返回 api_key（账号可能未开通模型网关）", raw)
  }
  return key
}

function extractApiKey(raw) {
  const body = unwrap(raw)
  const candidates = [body?.api_key, body?.apiKey, body?.key, deepFind(raw, "api_key"), deepFind(raw, "apiKey")]
  for (const c of candidates) {
    if (typeof c === "string" && c.trim()) return c.trim()
  }
  return null
}

const USER_CACHE_TTL_MS = 60_000
const userCache = new Map()
const userInflight = new Map()

export function resetUserCache() {
  userCache.clear()
  userInflight.clear()
}

function pruneUserCache(now) {
  if (userCache.size < 64) return
  for (const [key, entry] of userCache) if (now - entry.at >= USER_CACHE_TTL_MS) userCache.delete(key)
}

export async function fetchUserCached(accessToken, { signal, now = Date.now() } = {}) {
  const key = String(accessToken ?? "")
  const hit = userCache.get(key)
  if (hit && now - hit.at < USER_CACHE_TTL_MS) return hit.user
  const running = userInflight.get(key)
  if (running) return running
  const task = fetchUser(accessToken, { signal })
    .then((user) => {
      pruneUserCache(now)
      userCache.set(key, { user, at: now })
      return user
    })
    .finally(() => {
      if (userInflight.get(key) === task) userInflight.delete(key)
    })
  userInflight.set(key, task)
  return task
}
