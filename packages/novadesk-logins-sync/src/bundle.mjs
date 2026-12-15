// The sealed bundle: the only artifact that travels to the remote.
//
// Design note (deliberate, and different from logins-portable):
//   The user asked for "no passphrase". So the bundle is sealed with a key that
//   is derived from a sync secret the user pastes once (a GitHub token is *not*
//   used as the key: it can be rotated, and a rotated token must not lock the
//   user out of their own backup). That secret is kept in novadesk's own
//   plugin-auth.json under our pseudo provider, so it never lives in plaintext
//   on disk and never appears in plugins.json (which is not secret).
//
//   Encryption is still worth it: the remote is a GitHub repository whose
//   visibility the user may change, and a leaked OAuth/API credential is
//   account takeover. A plaintext JSON of `plugin-auth.json` must never be
//   uploaded.
//
// Pure crypto: no I/O, no globals, no secret ever logged.

import { createCipheriv, createDecipheriv, pbkdf2Sync, randomBytes, createHash, timingSafeEqual } from "node:crypto"

const FORMAT = "novadesk-logins-sync"
const VERSION = 1
const KDF_NAME = "pbkdf2-sha256"
const CIPHER_NAME = "aes-256-gcm"
const DEFAULT_ITERATIONS = 600000
const SALT_BYTES = 16
const IV_BYTES = 12

// A sync secret is typed by the user once. 12 characters is the floor we
// accept; the real guidance is "a generated 32-char string".
export const MIN_SECRET_LENGTH = 12

export class BundleError extends Error {
  constructor(code, message) {
    super(message ?? code)
    this.name = "BundleError"
    this.code = code
  }
}

function aadFor(iterations, salt) {
  return `${FORMAT}/${VERSION}/${KDF_NAME}/${iterations}/${salt.toString("hex")}`
}

function deriveKey(secret, salt, iterations) {
  return pbkdf2Sync(Buffer.from(String(secret), "utf8"), salt, iterations, 32, "sha256")
}

// seal(entries, meta, secret, opts) -> the envelope text.
// `entries` is [{ provider, key, credential }]; the credential is the secret.
export function seal(entries, meta = {}, secret, opts = {}) {
  if (typeof secret !== "string" || secret.length < MIN_SECRET_LENGTH) {
    throw new BundleError("BAD_SECRET", `the sync secret must be at least ${MIN_SECRET_LENGTH} characters`)
  }
  const salt = opts.salt ?? randomBytes(SALT_BYTES)
  const iv = opts.iv ?? randomBytes(IV_BYTES)
  const iterations = opts.iterations ?? DEFAULT_ITERATIONS
  const now = opts.now ?? (() => new Date())

  const plaintext = JSON.stringify({
    entries,
    // machine and timestamp are inside the seal too: a manifest is public,
    // the authoritative copy of both lives here.
    source: meta.source ?? {},
    writtenAt: now().toISOString(),
  })
  const checksum = createHash("sha256").update(plaintext).digest("hex")
  const key = deriveKey(secret, salt, iterations)

  const cipher = createCipheriv(CIPHER_NAME, key, iv)
  cipher.setAAD(Buffer.from(aadFor(iterations, salt), "utf8"))
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()])
  const tag = cipher.getAuthTag()

  return JSON.stringify({
    format: FORMAT,
    version: VERSION,
    created: now().toISOString(),
    source: meta.source ?? {},
    kdf: { name: KDF_NAME, iterations, salt: salt.toString("hex") },
    cipher: { name: CIPHER_NAME, iv: iv.toString("base64"), tag: tag.toString("base64") },
    ciphertext: ciphertext.toString("base64"),
    checksum,
  })
}

// open(text, secret) -> { entries, source, created, version }.
export function open(text, secret) {
  let env
  try {
    env = JSON.parse(text)
  } catch {
    throw new BundleError("BAD_FORMAT", "not a novadesk-logins-sync bundle")
  }
  if (typeof env !== "object" || env === null || Array.isArray(env) || env.format !== FORMAT) {
    throw new BundleError("BAD_FORMAT", "not a novadesk-logins-sync bundle")
  }
  if (env.version !== VERSION) {
    throw new BundleError("UNSUPPORTED_VERSION", `unsupported bundle version ${env.version}`)
  }
  if (env.kdf?.name !== KDF_NAME || env.cipher?.name !== CIPHER_NAME) {
    throw new BundleError("BAD_FORMAT", "unsupported bundle algorithms")
  }
  const iterations = env.kdf.iterations
  if (!Number.isInteger(iterations) || iterations < 1) {
    throw new BundleError("BAD_FORMAT", "invalid kdf parameters")
  }
  if (typeof secret !== "string" || secret.length < MIN_SECRET_LENGTH) {
    throw new BundleError("BAD_SECRET", "the sync secret is missing")
  }

  const salt = Buffer.from(String(env.kdf.salt), "hex")
  const iv = Buffer.from(String(env.cipher.iv), "base64")
  const tag = Buffer.from(String(env.cipher.tag), "base64")
  const key = deriveKey(secret, salt, iterations)

  let plaintext
  try {
    const decipher = createDecipheriv(CIPHER_NAME, key, iv)
    decipher.setAAD(Buffer.from(aadFor(iterations, salt), "utf8"))
    decipher.setAuthTag(tag)
    plaintext = Buffer.concat([
      decipher.update(Buffer.from(String(env.ciphertext), "base64")),
      decipher.final(),
    ]).toString("utf8")
  } catch {
    // GCM auth failure is the wrong secret or tampered bytes; indistinguishable
    // on purpose. A user who lost the secret must re-push from a machine that
    // still has it.
    throw new BundleError("BAD_SECRET", "wrong sync secret, or the remote bundle is corrupt")
  }

  const expected = createHash("sha256").update(plaintext).digest("hex")
  const a = Buffer.from(expected, "hex")
  const b = Buffer.from(String(env.checksum), "hex")
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    throw new BundleError("BAD_CHECKSUM", "bundle checksum mismatch")
  }

  let body
  try {
    body = JSON.parse(plaintext)
  } catch {
    throw new BundleError("BAD_FORMAT", "bundle payload is not valid JSON")
  }
  if (!Array.isArray(body?.entries)) {
    throw new BundleError("BAD_FORMAT", "bundle entries are not a list")
  }
  return {
    entries: body.entries,
    source: body.source ?? env.source ?? {},
    writtenAt: body.writtenAt ?? env.created,
    created: env.created,
    version: env.version,
  }
}

// isBundle tells a bundle from a manifest without decrypting.
export function isBundle(text) {
  try {
    const v = JSON.parse(text)
    return v?.format === FORMAT
  } catch {
    return false
  }
}
