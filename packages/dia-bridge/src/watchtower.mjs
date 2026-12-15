import crypto from "node:crypto"

export const WATCHTOWER_LABEL = Buffer.from("ai-watchtower/e2e/v1", "utf8")
export const NONCE_LEN = 12
export const CONTEXT_LEN = 16
export const TAG_LEN = 16

export class WatchtowerError extends Error {
  constructor(message) {
    super(message)
    this.name = "WatchtowerError"
  }
}

// ── RFC 8439 ChaCha20-Poly1305 AEAD (native OpenSSL when available, pure-JS fallback for Bun) ──

const HAS_NATIVE_CHACHA20_POLY1305 = (() => {
  try {
    crypto.createCipheriv("chacha20-poly1305", Buffer.alloc(32), Buffer.alloc(12), { authTagLength: 16 })
    return true
  } catch {
    return false
  }
})()

const POLY1305_P = (1n << 130n) - 5n
const POLY1305_CLAMP = 0x0ffffffc0ffffffc0ffffffc0fffffffn

function rotl32(v, n) {
  return ((v << n) | (v >>> (32 - n))) >>> 0
}

function quarterRound(s, a, b, c, d) {
  s[a] = (s[a] + s[b]) >>> 0
  s[d] = rotl32(s[d] ^ s[a], 16)
  s[c] = (s[c] + s[d]) >>> 0
  s[b] = rotl32(s[b] ^ s[c], 12)
  s[a] = (s[a] + s[b]) >>> 0
  s[d] = rotl32(s[d] ^ s[a], 8)
  s[c] = (s[c] + s[d]) >>> 0
  s[b] = rotl32(s[b] ^ s[c], 7)
}

function chacha20Block(key, counter, nonce) {
  const state = new Uint32Array(16)
  state[0] = 0x61707865
  state[1] = 0x3320646e
  state[2] = 0x79622d32
  state[3] = 0x6b206574
  for (let i = 0; i < 8; i++) state[4 + i] = key.readUInt32LE(i * 4)
  state[12] = counter >>> 0
  for (let i = 0; i < 3; i++) state[13 + i] = nonce.readUInt32LE(i * 4)

  const working = new Uint32Array(state)
  for (let i = 0; i < 10; i++) {
    quarterRound(working, 0, 4, 8, 12)
    quarterRound(working, 1, 5, 9, 13)
    quarterRound(working, 2, 6, 10, 14)
    quarterRound(working, 3, 7, 11, 15)
    quarterRound(working, 0, 5, 10, 15)
    quarterRound(working, 1, 6, 11, 12)
    quarterRound(working, 2, 7, 8, 13)
    quarterRound(working, 3, 4, 9, 14)
  }

  const out = Buffer.allocUnsafe(64)
  for (let i = 0; i < 16; i++) {
    out.writeUInt32LE((working[i] + state[i]) >>> 0, i * 4)
  }
  return out
}

function chacha20Xor(key, counter, nonce, input) {
  const out = Buffer.allocUnsafe(input.length)
  let blockCounter = counter >>> 0
  for (let offset = 0; offset < input.length; offset += 64) {
    const ks = chacha20Block(key, blockCounter, nonce)
    blockCounter = (blockCounter + 1) >>> 0
    const end = Math.min(64, input.length - offset)
    for (let i = 0; i < end; i++) {
      out[offset + i] = input[offset + i] ^ ks[i]
    }
  }
  return out
}

function bytesToBigIntLE(buf, start, len) {
  let n = 0n
  for (let i = len - 1; i >= 0; i--) {
    n = (n << 8n) | BigInt(buf[start + i])
  }
  return n
}

function poly1305Mac(otk, msg) {
  const r = bytesToBigIntLE(otk, 0, 16) & POLY1305_CLAMP
  const s = bytesToBigIntLE(otk, 16, 16)
  let acc = 0n
  for (let offset = 0; offset < msg.length; offset += 16) {
    const chunkLen = Math.min(16, msg.length - offset)
    const n = bytesToBigIntLE(msg, offset, chunkLen) | (1n << BigInt(chunkLen * 8))
    acc = ((acc + n) * r) % POLY1305_P
  }
  acc = (acc + s) & ((1n << 128n) - 1n)
  const tag = Buffer.allocUnsafe(16)
  for (let i = 0; i < 16; i++) {
    tag[i] = Number((acc >> BigInt(i * 8)) & 0xffn)
  }
  return tag
}

function buildPoly1305MacData(aad, ciphertext) {
  const aadPad = (16 - (aad.length % 16)) % 16
  const ctPad = (16 - (ciphertext.length % 16)) % 16
  const lens = Buffer.alloc(16)
  lens.writeBigUInt64LE(BigInt(aad.length), 0)
  lens.writeBigUInt64LE(BigInt(ciphertext.length), 8)
  return Buffer.concat([aad, Buffer.alloc(aadPad), ciphertext, Buffer.alloc(ctPad), lens])
}

function pureJsSeal(key, nonce, plaintext, aad) {
  const keyBuf = Buffer.from(key)
  const nonceBuf = Buffer.from(nonce)
  const plainBuf = Buffer.from(plaintext)
  const aadBuf = Buffer.from(aad)
  const otk = chacha20Block(keyBuf, 0, nonceBuf).subarray(0, 32)
  const ciphertext = chacha20Xor(keyBuf, 1, nonceBuf, plainBuf)
  const tag = poly1305Mac(otk, buildPoly1305MacData(aadBuf, ciphertext))
  return { ciphertext, tag }
}

function pureJsOpen(key, nonce, ciphertext, tag, aad) {
  const keyBuf = Buffer.from(key)
  const nonceBuf = Buffer.from(nonce)
  const ctBuf = Buffer.from(ciphertext)
  const tagBuf = Buffer.from(tag)
  const aadBuf = Buffer.from(aad)
  const otk = chacha20Block(keyBuf, 0, nonceBuf).subarray(0, 32)
  const expectedTag = poly1305Mac(otk, buildPoly1305MacData(aadBuf, ctBuf))
  if (tagBuf.length !== 16 || !crypto.timingSafeEqual(expectedTag, tagBuf)) {
    throw new Error("Unsupported state or unable to authenticate data")
  }
  return chacha20Xor(keyBuf, 1, nonceBuf, ctBuf)
}

export const _pureJsChacha20Poly1305 = { seal: pureJsSeal, open: pureJsOpen }

function aeadEncrypt(key, nonce, plaintext, aad) {
  if (HAS_NATIVE_CHACHA20_POLY1305) {
    const cipher = crypto.createCipheriv("chacha20-poly1305", Buffer.from(key), Buffer.from(nonce), {
      authTagLength: TAG_LEN,
    })
    cipher.setAAD(aad)
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()])
    const tag = cipher.getAuthTag()
    return { ciphertext, tag }
  }
  return pureJsSeal(key, nonce, plaintext, aad)
}

function aeadDecrypt(key, nonce, ciphertext, tag, aad) {
  if (HAS_NATIVE_CHACHA20_POLY1305) {
    const decipher = crypto.createDecipheriv("chacha20-poly1305", Buffer.from(key), Buffer.from(nonce), {
      authTagLength: TAG_LEN,
    })
    decipher.setAAD(aad)
    decipher.setAuthTag(tag)
    return Buffer.concat([decipher.update(ciphertext), decipher.final()])
  }
  return pureJsOpen(key, nonce, ciphertext, tag, aad)
}

function uint64be(value) {
  const buf = Buffer.alloc(8)
  buf.writeBigUInt64BE(BigInt(value))
  return buf
}

export function base64UrlEncode(buf) {
  return Buffer.from(buf).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "")
}

export function base64UrlDecode(str) {
  const normalized = String(str || "").replace(/-/g, "+").replace(/_/g, "/")
  const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4)
  return Buffer.from(padded, "base64")
}

export function generateEcdhKeyPair() {
  const ecdh = crypto.createECDH("prime256v1")
  ecdh.generateKeys()
  return {
    ecdh,
    clientPublicKeyBase64: ecdh.getPublicKey("base64"),
  }
}

export function deriveSessionKey(ecdh, serverPublicKeyBase64) {
  let serverPub = Buffer.from(String(serverPublicKeyBase64 || ""), "base64")
  if (serverPub.length === 64) {
    serverPub = Buffer.concat([Buffer.from([0x04]), serverPub])
  }
  if (serverPub.length !== 65 || serverPub[0] !== 0x04) {
    throw new WatchtowerError("Invalid server ECDH public key length")
  }
  const shared = ecdh.computeSecret(serverPub)
  return crypto.createHash("sha256").update(shared).digest()
}

export function createEncryptionContext(sessionKey, context) {
  const keyBuf = Buffer.from(sessionKey)
  if (keyBuf.length !== 32) {
    throw new WatchtowerError("Session key must be 32 bytes")
  }
  const ctxBuf = context ? Buffer.from(context) : crypto.randomBytes(CONTEXT_LEN)
  if (ctxBuf.length !== CONTEXT_LEN) {
    throw new WatchtowerError("Encryption context must be 16 bytes")
  }
  return {
    sessionKey: keyBuf,
    context: ctxBuf,
    contextHeader: `v1:${base64UrlEncode(ctxBuf)}`,
  }
}

export function parseContextHeader(header) {
  const text = String(header || "")
  if (!text.startsWith("v1:")) {
    throw new WatchtowerError("Unsupported encryption context version")
  }
  const decoded = base64UrlDecode(text.slice(3))
  if (decoded.length !== CONTEXT_LEN) {
    throw new WatchtowerError("Decoded encryption context must be 16 bytes")
  }
  return decoded
}

export function buildRequestAad(context, method = "POST", path = "/claude/messages") {
  const ctxBuf = Buffer.from(context)
  if (ctxBuf.length !== CONTEXT_LEN) {
    throw new WatchtowerError("Encryption context must be 16 bytes")
  }
  const methodBuf = Buffer.from(method, "utf8")
  const pathBuf = Buffer.from(path, "utf8")
  return Buffer.concat([
    WATCHTOWER_LABEL,
    Buffer.from([0x00, 0x00]),
    ctxBuf,
    uint64be(methodBuf.length),
    methodBuf,
    uint64be(pathBuf.length),
    pathBuf,
    Buffer.alloc(16),
    uint64be(4),
    Buffer.from("body", "utf8"),
  ])
}

export function sealBody(plaintext, encryptionCtx, { method = "POST", path = "/claude/messages", nonce } = {}) {
  const plainBuf = Buffer.isBuffer(plaintext) ? plaintext : Buffer.from(String(plaintext), "utf8")
  const nonceBuf = nonce ? Buffer.from(nonce) : crypto.randomBytes(NONCE_LEN)
  if (nonceBuf.length !== NONCE_LEN) {
    throw new WatchtowerError("Nonce must be 12 bytes")
  }
  const aad = buildRequestAad(encryptionCtx.context, method, path)
  const { ciphertext, tag } = aeadEncrypt(encryptionCtx.sessionKey, nonceBuf, plainBuf, aad)
  return Buffer.concat([nonceBuf, ciphertext, tag])
}

export function openBody(wireBody, sessionKey, context, { method = "POST", path = "/claude/messages" } = {}) {
  const buf = Buffer.from(wireBody)
  if (buf.length < NONCE_LEN + TAG_LEN) {
    throw new WatchtowerError("Ciphertext too short")
  }
  const nonce = buf.subarray(0, NONCE_LEN)
  const tag = buf.subarray(buf.length - TAG_LEN)
  const ciphertext = buf.subarray(NONCE_LEN, buf.length - TAG_LEN)
  const aad = buildRequestAad(context, method, path)
  try {
    return aeadDecrypt(sessionKey, nonce, ciphertext, tag, aad)
  } catch (err) {
    throw new WatchtowerError(`Watchtower decrypt failed: ${err.message}`)
  }
}

export function buildResponseAad(
  context,
  { path = "/claude/messages", seq = 0, status = "200", event = "sse:message" } = {},
) {
  const ctxBuf = Buffer.from(context)
  if (ctxBuf.length !== CONTEXT_LEN) {
    throw new WatchtowerError("Encryption context must be 16 bytes")
  }
  const pathBuf = Buffer.from(String(path), "utf8")
  const statusBuf = Buffer.from(String(status), "utf8")
  const eventBuf = Buffer.from(String(event), "utf8")
  return Buffer.concat([
    WATCHTOWER_LABEL,
    Buffer.from([0x00, 0x01]),
    ctxBuf,
    uint64be(4),
    Buffer.from("POST", "utf8"),
    uint64be(pathBuf.length),
    pathBuf,
    uint64be(seq),
    uint64be(statusBuf.length),
    statusBuf,
    uint64be(eventBuf.length),
    eventBuf,
  ])
}

export function openResponseEvent(
  dataB64,
  sessionKey,
  context,
  { path = "/claude/messages", seq = 0, status = "200", event = "sse:message" } = {},
) {
  const raw = Buffer.isBuffer(dataB64)
    ? dataB64
    : Buffer.from(String(dataB64) + "=".repeat((4 - (String(dataB64).length % 4)) % 4), "base64")
  if (raw.length < NONCE_LEN + TAG_LEN) {
    throw new WatchtowerError("SSE ciphertext too short")
  }
  const nonce = raw.subarray(0, NONCE_LEN)
  const tag = raw.subarray(raw.length - TAG_LEN)
  const ciphertext = raw.subarray(NONCE_LEN, raw.length - TAG_LEN)
  const aad = buildResponseAad(context, { path, seq, status, event })
  try {
    return aeadDecrypt(sessionKey, nonce, ciphertext, tag, aad)
  } catch (err) {
    throw new WatchtowerError(`Watchtower response decrypt failed: ${err.message}`)
  }
}

export function sealResponseEvent(
  plaintext,
  sessionKey,
  context,
  { path = "/claude/messages", seq = 0, status = "200", event = "sse:message", nonce } = {},
) {
  const plainBuf = Buffer.isBuffer(plaintext) ? plaintext : Buffer.from(String(plaintext), "utf8")
  const nonceBuf = nonce ? Buffer.from(nonce) : crypto.randomBytes(NONCE_LEN)
  const aad = buildResponseAad(context, { path, seq, status, event })
  const { ciphertext, tag } = aeadEncrypt(sessionKey, nonceBuf, plainBuf, aad)
  return Buffer.concat([nonceBuf, ciphertext, tag]).toString("base64")
}

export async function* iterLinesFromBody(readable) {
  if (!readable) return
  const decoder = new TextDecoder("utf-8")
  let buffer = ""
  for await (const chunk of readable) {
    buffer += typeof chunk === "string" ? chunk : decoder.decode(chunk, { stream: true })
    let idx
    while ((idx = buffer.indexOf("\n")) !== -1) {
      const line = buffer.slice(0, idx).replace(/\r$/, "")
      buffer = buffer.slice(idx + 1)
      yield line
    }
  }
  buffer += decoder.decode()
  if (buffer.length > 0) {
    yield buffer.replace(/\r$/, "")
  }
}

export async function* decryptSseLines(
  lines,
  sessionKey,
  context,
  { path = "/claude/messages", status = "200" } = {},
) {
  let seq = 0
  let eventName = ""
  for await (const rawLine of lines) {
    const line = String(rawLine || "").trim()
    if (line.startsWith("event:")) {
      eventName = line.slice(6).trim()
      continue
    }
    if (!line.startsWith("data:")) continue
    const dataText = line.slice(5).trim()
    if (!dataText || dataText === "[DONE]") continue
    try {
      const plain = openResponseEvent(dataText, sessionKey, context, {
        path,
        seq,
        status,
        event: `sse:${eventName}`,
      })
      seq += 1
      yield { event: eventName, plain }
    } catch {
      seq += 1
    }
  }
}

export function decryptErrorBody(text, headers, sessionKey, { path = "/claude/messages", status = "500" } = {}) {
  if (!sessionKey) return null
  const getHeader = (name) => {
    if (!headers) return ""
    if (typeof headers.get === "function") return headers.get(name) || ""
    const lower = name.toLowerCase()
    for (const [k, v] of Object.entries(headers)) {
      if (k.toLowerCase() === lower) return String(v || "")
    }
    return ""
  }
  if (getHeader("x-response-encrypted").toLowerCase() !== "true") return null
  const ctxHeader = getHeader("x-bcny-encryption-context")
  if (!ctxHeader) return null
  let context
  try {
    context = parseContextHeader(ctxHeader)
  } catch {
    return null
  }
  let data = String(text || "").trim()
  if (data.startsWith("data:")) data = data.slice(5).trim()
  for (const seq of [1, 0]) {
    try {
      const plain = openResponseEvent(data, sessionKey, context, {
        path,
        seq,
        status: String(status),
        event: "body",
      })
      return plain.toString("utf8")
    } catch {
      // try next seq
    }
  }
  return null
}
