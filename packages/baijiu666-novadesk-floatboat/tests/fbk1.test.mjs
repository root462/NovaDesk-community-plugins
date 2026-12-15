import test from "node:test"
import assert from "node:assert/strict"
import {
  constants,
  createCipheriv,
  createDecipheriv,
  createHmac,
  generateKeyPairSync,
  privateDecrypt,
  randomBytes,
} from "node:crypto"
import { FloatboatPlugin } from "../index.mjs"
import { KEY_ENCRYPTION_SECRET } from "../src/config.mjs"
import {
  buildFbk1Token,
  decryptPublicKeyResponse,
  emailOfAuth,
  fbk1Authorization,
  getPublicKey,
  resetFbk1Cache,
} from "../src/fbk1.mjs"
import { json, sseResponse, withStubFetch } from "./helpers.mjs"

const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 })
const publicKeyPem = publicKey.export({ type: "spki", format: "pem" })
const PUBLIC_KEY_PATH = "/api/desktop/key-encryption/public-key"

function envelopeFor(canonical, pem = publicKeyPem) {
  const payload = {
    kid: "test-kid",
    alg: "RSA-OAEP-256",
    enc: "A256GCM",
    publicKeyPem: pem,
    expiresAt: Math.floor(Date.now() / 1000) + 3600,
  }
  const key = createHmac("sha256", KEY_ENCRYPTION_SECRET)
    .update(`desktop-public-key-response:${canonical}`, "utf8")
    .digest()
  const iv = randomBytes(12)
  const cipher = createCipheriv("aes-256-gcm", key, iv)
  cipher.setAAD(Buffer.from(canonical, "utf8"))
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(payload), "utf8"), cipher.final()])
  const tag = cipher.getAuthTag()
  return {
    encrypted: true,
    alg: "A256GCM",
    kdf: "HMAC-SHA256",
    nonce: iv.toString("base64url"),
    ciphertext: Buffer.concat([ciphertext, tag]).toString("base64url"),
  }
}

function canonicalOf(body) {
  return `${body.timestamp}:${body.email.trim()}:${body.platform.toLowerCase()}:${body.appVersion.trim()}`
}

function signatureOf(canonical) {
  return createHmac("sha256", KEY_ENCRYPTION_SECRET).update(canonical, "utf8").digest("hex")
}

test("FBK1 token 是 5 段 JWE，内容可被私钥解开", () => {
  const token = buildFbk1Token({
    rawApiKey: "sk-secret",
    sessionId: "session-1",
    email: "user@example.com",
    appVersion: "0.7.2",
    publicKey: { kid: "test-kid", alg: "RSA-OAEP-256", enc: "A256GCM", publicKeyPem },
    now: 1_800_000_000_000,
  })

  const parts = token.split(".")
  assert.equal(parts.length, 6)
  assert.equal(parts[0], "fbk1")

  const header = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"))
  assert.deepEqual(header, { typ: "fbk1", alg: "RSA-OAEP-256", enc: "A256GCM", kid: "test-kid" })

  const cek = privateDecrypt(
    { key: privateKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" },
    Buffer.from(parts[2], "base64url"),
  )
  const decipher = createDecipheriv("aes-256-gcm", cek, Buffer.from(parts[3], "base64url"))
  decipher.setAAD(Buffer.from(parts[1], "utf8"))
  decipher.setAuthTag(Buffer.from(parts[5], "base64url"))
  const payload = JSON.parse(
    Buffer.concat([decipher.update(Buffer.from(parts[4], "base64url")), decipher.final()]).toString("utf8"),
  )

  assert.equal(payload.v, 1)
  assert.equal(payload.rawApiKey, "sk-secret")
  assert.equal(payload.sessionId, "session-1")
  assert.equal(payload.email, "user@example.com")
  assert.equal(payload.appVersion, "0.7.2")
  assert.equal(payload.exp - payload.iat, 60)
})

test("公钥接口：签名正确、信封能解开、第二次命中缓存", async () => {
  resetFbk1Cache()
  await withStubFetch(
    (url, init) => {
      assert.equal(url, `https://newapi.aoe.chat${PUBLIC_KEY_PATH}`)
      const body = JSON.parse(init.body)
      assert.match(body.email, /@/)
      assert.equal(body.appVersion, "0.7.2")
      assert.equal(body.platform, process.platform)
      const canonical = canonicalOf(body)
      assert.equal(body.signature, signatureOf(canonical))
      return json(envelopeFor(canonical))
    },
    async (calls) => {
      const first = await getPublicKey({
        endpoint: "https://newapi.aoe.chat/v1",
        email: "user@example.com",
      })
      const second = await getPublicKey({
        endpoint: "https://newapi.aoe.chat/v1",
        email: "user@example.com",
      })
      assert.equal(first.kid, "test-kid")
      assert.equal(second.publicKeyPem, first.publicKeyPem)
      assert.equal(calls.length, 1)
    },
  )
  resetFbk1Cache()
})

test("信封被篡改时拒绝", () => {
  const canonical = "1800000000:user@example.com:win32:0.7.2"
  const envelope = envelopeFor(canonical)
  envelope.ciphertext = Buffer.from("tampered").toString("base64url")
  assert.throws(() => decryptPublicKeyResponse(envelope, canonical), /密文|无效|不支持/)
})

test("emailOfAuth：metadata 优先，兼容老账号的 accountId / uid", () => {
  assert.equal(emailOfAuth({ metadata: { email: "meta@example.com" }, accountId: "a@example.com" }), "meta@example.com")
  assert.equal(emailOfAuth({ accountId: "acct@example.com" }), "acct@example.com")
  assert.equal(emailOfAuth({ uid: "uid@example.com" }), "uid@example.com")
  assert.equal(emailOfAuth({ accountId: "Floatboat key deadbeef" }), "")
  assert.equal(emailOfAuth({}), "")
})

test("没有邮箱时直接用裸 Bearer，不发公钥请求", async () => {
  resetFbk1Cache()
  await withStubFetch(
    () => {
      throw new Error("不应该联网")
    },
    async () => {
      const authz = await fbk1Authorization({ rawApiKey: "sk-abc", email: "" })
      assert.equal(authz.usesFbk1, false)
      assert.equal(authz.authorization, "Bearer sk-abc")
    },
  )
})

test("公钥接口失败时回退裸 Bearer，并在冷却期内不再重试", async () => {
  resetFbk1Cache()
  await withStubFetch(
    () => json({ error: "boom" }, 500),
    async (calls) => {
      const first = await fbk1Authorization({ rawApiKey: "sk-abc", email: "user@example.com" })
      const second = await fbk1Authorization({ rawApiKey: "sk-abc", email: "user@example.com" })
      assert.equal(first.usesFbk1, false)
      assert.equal(first.authorization, "Bearer sk-abc")
      assert.equal(second.authorization, "Bearer sk-abc")
      assert.equal(calls.length, 1)
    },
  )
  resetFbk1Cache()
})

test("loader 对带邮箱的账号发 FBK1，而不是裸 sk-", async () => {
  resetFbk1Cache()
  const plugin = await FloatboatPlugin({}, {})
  const auth = {
    access: "tok",
    uid: "u-fbk1",
    accountId: "user@example.com",
    metadata: { newapiKey: "sk-abc", email: "user@example.com" },
  }
  const loader = await plugin.auth.loader(async () => auth, {})

  await withStubFetch(
    (url, init) => {
      if (url.endsWith(PUBLIC_KEY_PATH)) {
        const body = JSON.parse(init.body)
        return json(envelopeFor(canonicalOf(body)))
      }
      return sseResponse()
    },
    async (calls) => {
      const res = await loader.fetch("https://newapi.aoe.chat/v1/chat/completions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ model: "lite", messages: [{ role: "user", content: "hi" }] }),
      })
      assert.equal(res.status, 200)

      const chat = calls.find((c) => c.url.includes("/chat/completions"))
      const authorization = chat.init.headers.get("authorization")
      assert.match(authorization, /^Bearer fbk1\./)
      assert.ok(!authorization.includes("sk-abc"))
    },
  )
  resetFbk1Cache()
})

test("FBK1 401 时先换公钥重试，不立刻换 sk- key", async () => {
  resetFbk1Cache()
  const plugin = await FloatboatPlugin({}, {})
  const auth = {
    access: "tok",
    uid: "u-fbk1-retry",
    accountId: "user@example.com",
    metadata: { newapiKey: "sk-abc", email: "user@example.com" },
  }
  const loader = await plugin.auth.loader(async () => auth, {})

  let keyHits = 0
  let gatewayHits = 0
  await withStubFetch(
    (url, init) => {
      if (url.endsWith(PUBLIC_KEY_PATH)) {
        const body = JSON.parse(init.body)
        return json(envelopeFor(canonicalOf(body)))
      }
      if (url.includes("/api/desktop/newapi/key")) {
        keyHits++
        return json({ api_key: "sk-fresh" })
      }
      gatewayHits++
      if (gatewayHits === 1) return json({ error: { code: "token_expired" } }, 401)
      return sseResponse()
    },
    async (calls) => {
      const res = await loader.fetch("https://newapi.aoe.chat/v1/chat/completions", {
        method: "POST",
        body: JSON.stringify({ model: "lite", messages: [] }),
      })
      assert.equal(res.status, 200)
      assert.equal(keyHits, 0)
      assert.equal(gatewayHits, 2)
      const authz = calls
        .filter((c) => c.url.includes("/chat/completions"))
        .map((c) => c.init.headers.get("authorization"))
      assert.match(authz[0], /^Bearer fbk1\./)
      assert.match(authz[1], /^Bearer fbk1\./)
    },
  )
  resetFbk1Cache()
})

test("公钥 PEM 损坏时不缓存，直接回退裸 Bearer", async () => {
  resetFbk1Cache()
  await withStubFetch(
    (url, init) => {
      const body = JSON.parse(init.body)
      return json(envelopeFor(canonicalOf(body), "-----BEGIN PUBLIC KEY-----\nnot-a-key\n-----END PUBLIC KEY-----"))
    },
    async (calls) => {
      const authz = await fbk1Authorization({ rawApiKey: "sk-abc", email: "bad-pem@example.com" })
      assert.equal(authz.usesFbk1, false)
      assert.equal(authz.authorization, "Bearer sk-abc")
      assert.equal(calls.length, 1)
    },
  )
  resetFbk1Cache()
})

test("用户取消（AbortError）不触发公钥失败冷却", async () => {
  resetFbk1Cache()
  let hits = 0
  const fetchImpl = async () => {
    hits++
    const error = new Error("aborted")
    error.name = "AbortError"
    throw error
  }
  const options = { endpoint: "https://newapi.aoe.chat/v1", email: "abort@example.com", fetchImpl }
  await assert.rejects(() => getPublicKey(options))
  await assert.rejects(() => getPublicKey(options))
  assert.equal(hits, 2)
  resetFbk1Cache()
})

test("强制刷新不复用旧任务，旧响应不能覆盖新公钥", async () => {
  resetFbk1Cache()
  const replies = []
  const options = { endpoint: "https://newapi.aoe.chat/v1", email: "race@example.com" }
  await withStubFetch(
    (_url, init) => new Promise((resolve) => replies.push(() => resolve(json(envelopeFor(canonicalOf(JSON.parse(init.body))))))),
    async (calls) => {
      const old = getPublicKey(options)
      const fresh = getPublicKey({ ...options, force: true })
      const shared = getPublicKey(options)
      replies[1]()
      await Promise.all([fresh, shared])
      replies[0]()
      await old
      await getPublicKey(options)
      assert.equal(calls.length, 2, "普通请求加入新任务，旧任务完成后不重复取公钥")
    },
  )
  resetFbk1Cache()
})

test("FBK1 连续 401 时用同一把 sk- key 回退裸 Bearer，并临时禁用 FBK1", async () => {
  resetFbk1Cache()
  const plugin = await FloatboatPlugin({}, {})
  const auth = {
    access: "tok",
    uid: "u-fbk1-fallback",
    accountId: "fallback@example.com",
    metadata: { newapiKey: "sk-abc", email: "fallback@example.com" },
  }
  const loader = await plugin.auth.loader(async () => auth, {})

  let publicKeyHits = 0
  let chatHits = 0
  const chatAuth = []
  await withStubFetch(
    (url, init) => {
      if (url.endsWith(PUBLIC_KEY_PATH)) {
        publicKeyHits++
        const body = JSON.parse(init.body)
        return json(envelopeFor(canonicalOf(body)))
      }
      chatHits++
      const authorization = init.headers.get("authorization")
      chatAuth.push(authorization)
      if (authorization.startsWith("Bearer fbk1.")) return json({ error: { code: "token_expired" } }, 401)
      return sseResponse()
    },
    async () => {
      const first = await loader.fetch("https://newapi.aoe.chat/v1/chat/completions", {
        method: "POST",
        body: JSON.stringify({ model: "lite", messages: [] }),
      })
      assert.equal(first.status, 200)
      assert.equal(chatHits, 3)
      assert.equal(publicKeyHits, 2)
      assert.match(chatAuth[0], /^Bearer fbk1\./)
      assert.match(chatAuth[1], /^Bearer fbk1\./)
      assert.equal(chatAuth[2], "Bearer sk-abc")

      const second = await loader.fetch("https://newapi.aoe.chat/v1/chat/completions", {
        method: "POST",
        body: JSON.stringify({ model: "lite", messages: [] }),
      })
      assert.equal(second.status, 200)
      assert.equal(chatHits, 4)
      assert.equal(publicKeyHits, 2)
      assert.equal(chatAuth[3], "Bearer sk-abc")
    },
  )
  resetFbk1Cache()
})

test("FBK1 和裸 Bearer 都 401 时换 key，新 key 继续走 FBK1", async () => {
  resetFbk1Cache()
  const plugin = await FloatboatPlugin({}, {})
  const auth = {
    access: "tok",
    uid: "u-fbk1-rotate",
    accountId: "rotate@example.com",
    metadata: { newapiKey: "sk-old", email: "rotate@example.com" },
  }
  const loader = await plugin.auth.loader(async () => auth, {})

  let keyHits = 0
  let chatHits = 0
  const chatAuth = []
  await withStubFetch(
    (url, init) => {
      if (url.endsWith(PUBLIC_KEY_PATH)) {
        const body = JSON.parse(init.body)
        return json(envelopeFor(canonicalOf(body)))
      }
      if (url.includes("/api/desktop/newapi/key")) {
        keyHits++
        return json({ api_key: "sk-fresh" })
      }
      chatHits++
      const authorization = init.headers.get("authorization")
      chatAuth.push(authorization)
      if (chatHits < 4) return json({ error: { message: "bad key or token" } }, 401)
      return sseResponse()
    },
    async () => {
      const res = await loader.fetch("https://newapi.aoe.chat/v1/chat/completions", {
        method: "POST",
        body: JSON.stringify({ model: "lite", messages: [] }),
      })
      assert.equal(res.status, 200)
      assert.equal(keyHits, 1)
      assert.equal(chatHits, 4)
      assert.match(chatAuth[0], /^Bearer fbk1\./)
      assert.match(chatAuth[1], /^Bearer fbk1\./)
      assert.equal(chatAuth[2], "Bearer sk-old")
      assert.match(chatAuth[3], /^Bearer fbk1\./)
    },
  )
  resetFbk1Cache()
})
