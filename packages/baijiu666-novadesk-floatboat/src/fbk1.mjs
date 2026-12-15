import {
  constants,
  createCipheriv,
  createDecipheriv,
  createHmac,
  createPublicKey,
  publicEncrypt,
  randomBytes,
  randomUUID,
} from "node:crypto"
import { KEY_ENCRYPTION_SECRET, KEY_ENCRYPTION_TIMEOUT_MS, PATHS } from "./config.mjs"
import { CLIENT_VERSION, GATEWAY_BASE } from "./manifest.mjs"
import { timeoutSignal } from "./http.mjs"

const TOKEN_TTL_SECONDS = 60
const PUBLIC_KEY_REFRESH_SKEW_SECONDS = 120

const publicKeyCache = new Map()
const publicKeyInflight = new Map()
const publicKeyGenerations = new Map()
const publicKeyCooldown = new Map()
const PUBLIC_KEY_FAILURE_COOLDOWN_MS = 60_000

function hmac(message) {
  return createHmac("sha256", KEY_ENCRYPTION_SECRET).update(message, "utf8").digest()
}

function base64url(value) {
  return Buffer.isBuffer(value)
    ? value.toString("base64url")
    : Buffer.from(String(value), "utf8").toString("base64url")
}

function originOf(endpoint) {
  try {
    return new URL(endpoint).origin
  } catch {
    return String(endpoint).replace(/\/+$/, "")
  }
}

function publicKeyContext({ endpoint, email, appVersion }) {
  return JSON.stringify([originOf(endpoint), email.trim().toLowerCase(), process.platform.toLowerCase(), appVersion])
}

function validatePublicKey(body, now = Math.floor(Date.now() / 1000)) {
  if (!body || typeof body !== "object") throw new Error("FBK1 公钥响应无效")
  if (typeof body.kid !== "string" || !body.kid) throw new Error("FBK1 公钥缺少 kid")
  if (body.alg !== "RSA-OAEP-256" || body.enc !== "A256GCM") throw new Error("FBK1 公钥算法不支持")
  if (typeof body.publicKeyPem !== "string" || !body.publicKeyPem.includes("BEGIN PUBLIC KEY")) {
    throw new Error("FBK1 公钥 PEM 无效")
  }
  try {
    createPublicKey(body.publicKeyPem)
  } catch {
    throw new Error("FBK1 公钥 PEM 无效")
  }
  if (!Number.isFinite(body.expiresAt) || body.expiresAt <= now) throw new Error("FBK1 公钥已过期")
  return {
    kid: body.kid,
    alg: body.alg,
    enc: body.enc,
    publicKeyPem: body.publicKeyPem,
    expiresAt: body.expiresAt,
  }
}

export function decryptPublicKeyResponse(envelope, canonical, now = Math.floor(Date.now() / 1000)) {
  if (!envelope || envelope.encrypted !== true || envelope.alg !== "A256GCM" || envelope.kdf !== "HMAC-SHA256") {
    throw new Error("FBK1 公钥响应使用了不支持的加密信封")
  }
  if (typeof envelope.ciphertext !== "string" || typeof envelope.nonce !== "string") {
    throw new Error("FBK1 公钥响应缺少密文")
  }

  const packed = Buffer.from(envelope.ciphertext, "base64url")
  if (packed.length <= 16) throw new Error("FBK1 公钥响应密文无效")
  const ciphertext = packed.subarray(0, packed.length - 16)
  const tag = packed.subarray(packed.length - 16)

  const key = hmac(`desktop-public-key-response:${canonical}`)
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(envelope.nonce, "base64url"))
  decipher.setAAD(Buffer.from(canonical, "utf8"))
  decipher.setAuthTag(tag)
  const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8")
  return validatePublicKey(JSON.parse(plaintext), now)
}

export async function getPublicKey({ endpoint, email, appVersion = CLIENT_VERSION, fetchImpl, signal, force = false } = {}) {
  const trimmedEmail = String(email ?? "").trim()
  if (!trimmedEmail) throw new Error("FBK1 需要账号邮箱")

  const context = publicKeyContext({ endpoint, email: trimmedEmail, appVersion })
  const now = Math.floor(Date.now() / 1000)
  const hit = publicKeyCache.get(context)
  if (!force && hit && hit.expiresAt > now + PUBLIC_KEY_REFRESH_SKEW_SECONDS) return hit

  if (!force && (publicKeyCooldown.get(context) ?? 0) > Date.now()) {
    throw new Error("FBK1 公钥接口刚刚失败，暂时回退裸 Bearer")
  }

  const pending = publicKeyInflight.get(context)
  const currentGeneration = publicKeyGenerations.get(context) ?? 1
  if (!force && pending) return pending.promise
  const generation = currentGeneration + (force ? 1 : 0)
  publicKeyGenerations.set(context, generation)

  const task = (async () => {
    const timestamp = Math.floor(Date.now() / 1000)
    const canonical = `${timestamp}:${trimmedEmail}:${process.platform.toLowerCase()}:${appVersion.trim()}`
    const body = {
      email: trimmedEmail,
      platform: process.platform,
      appVersion,
      timestamp,
      signature: hmac(canonical).toString("hex"),
    }

    const doFetch = fetchImpl ?? fetch
    const res = await doFetch(`${originOf(endpoint)}${PATHS.keyEncryption}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: timeoutSignal(KEY_ENCRYPTION_TIMEOUT_MS, signal),
    })
    if (!res.ok) {
      const text = await res.text().catch(() => "")
      throw new Error(`FBK1 公钥接口 ${res.status}${text ? `：${text.slice(0, 200)}` : ""}`)
    }

    const envelope = await res.json()
    const publicKey = decryptPublicKeyResponse(envelope, canonical)
    if (publicKeyGenerations.get(context) === generation) {
      publicKeyCache.set(context, publicKey)
      publicKeyCooldown.delete(context)
    }
    return publicKey
  })()
    .catch((e) => {
      if (e?.name !== "AbortError" && publicKeyGenerations.get(context) === generation) {
        publicKeyCooldown.set(context, Date.now() + PUBLIC_KEY_FAILURE_COOLDOWN_MS)
      }
      throw e
    })
    .finally(() => {
      if (publicKeyInflight.get(context)?.promise === task) publicKeyInflight.delete(context)
    })

  publicKeyInflight.set(context, { promise: task, generation })
  return task
}

export function invalidatePublicKey({ endpoint, email, appVersion = CLIENT_VERSION } = {}) {
  if (!email) return
  const context = publicKeyContext({ endpoint, email, appVersion })
  publicKeyCache.delete(context)
  publicKeyInflight.delete(context)
  publicKeyCooldown.delete(context)
  publicKeyGenerations.set(context, (publicKeyGenerations.get(context) ?? 0) + 1)
}

export function resetFbk1Cache() {
  publicKeyCache.clear()
  publicKeyInflight.clear()
  publicKeyCooldown.clear()
  publicKeyGenerations.clear()
}

export function buildFbk1Token({ rawApiKey, sessionId, email, appVersion = CLIENT_VERSION, publicKey, now = Date.now() }) {
  if (!publicKey?.publicKeyPem) throw new Error("FBK1 缺少公钥")
  const iat = Math.floor(now / 1000)
  const payload = {
    v: 1,
    rawApiKey,
    sessionId: sessionId || randomUUID(),
    appVersion,
    email,
    iat,
    exp: iat + TOKEN_TTL_SECONDS,
  }

  const header = base64url(
    JSON.stringify({ typ: "fbk1", alg: publicKey.alg, enc: publicKey.enc, kid: publicKey.kid }),
  )

  const cek = randomBytes(32)
  const encryptedKey = publicEncrypt(
    { key: publicKey.publicKeyPem, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" },
    cek,
  )

  const iv = randomBytes(12)
  const cipher = createCipheriv("aes-256-gcm", cek, iv)
  cipher.setAAD(Buffer.from(header, "utf8"))
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(payload), "utf8"), cipher.final()])
  const tag = cipher.getAuthTag()

  return `fbk1.${[header, base64url(encryptedKey), base64url(iv), base64url(ciphertext), base64url(tag)].join(".")}`
}

export async function fbk1Authorization({
  endpoint = GATEWAY_BASE,
  rawApiKey,
  email,
  sessionId,
  appVersion = CLIENT_VERSION,
  fetchImpl,
  signal,
  force = false,
} = {}) {
  const fallback = { authorization: `Bearer ${rawApiKey}`, usesFbk1: false }
  const trimmedKey = String(rawApiKey ?? "").trim()
  const trimmedEmail = String(email ?? "").trim()
  if (!trimmedKey || !trimmedEmail) return fallback

  const options = { endpoint, email: trimmedEmail, appVersion, fetchImpl, signal, force }

  let publicKey
  try {
    publicKey = await getPublicKey(options)
  } catch {
    return fallback
  }

  try {
    const token = buildFbk1Token({
      rawApiKey: trimmedKey,
      sessionId,
      email: trimmedEmail,
      appVersion,
      publicKey,
    })
    return { authorization: `Bearer ${token}`, usesFbk1: true }
  } catch {
    invalidatePublicKey(options)
    return fallback
  }
}

export function emailOfAuth(auth) {
  const metadataEmail = typeof auth?.metadata?.email === "string" ? auth.metadata.email.trim() : ""
  if (metadataEmail) return metadataEmail
  const candidates = [auth?.accountId, auth?.uid, auth?.email]
  for (const value of candidates) {
    const text = typeof value === "string" ? value.trim() : ""
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text)) return text
  }
  return ""
}