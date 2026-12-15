import test from "node:test"
import assert from "node:assert/strict"
import { createCipheriv, randomBytes } from "node:crypto"
import { join } from "node:path"
import {
  candidateDataDirs,
  dedupeAccounts,
  decryptDbKey,
  decryptV2,
  extractAccounts,
  extraClientDirs,
  findCredentialKey,
  userDataDirs,
} from "../src/client-import.mjs"

function sealV10(text, key) {
  const nonce = randomBytes(12)
  const cipher = createCipheriv("aes-256-gcm", key, nonce)
  const ciphertext = Buffer.concat([cipher.update(Buffer.from(text, "utf8")), cipher.final()])
  return Buffer.concat([Buffer.from("v10", "ascii"), nonce, ciphertext, cipher.getAuthTag()])
}

function sealV10Cbc(text, key) {
  const cipher = createCipheriv("aes-128-cbc", key, Buffer.alloc(16, 0x20))
  const ciphertext = Buffer.concat([cipher.update(Buffer.from(text, "utf8")), cipher.final()])
  return Buffer.concat([Buffer.from("v10", "ascii"), ciphertext])
}

function sealV2(text, key) {
  const nonce = randomBytes(12)
  const cipher = createCipheriv("aes-256-gcm", key, nonce)
  const ciphertext = Buffer.concat([cipher.update(Buffer.from(text, "utf8")), cipher.final()])
  return `v2:${nonce.toString("base64")}:${cipher.getAuthTag().toString("base64")}:${ciphertext.toString("base64")}`
}

test("各平台 userData 候选目录", () => {
  const win = userDataDirs({
    platform: "win32",
    home: "C:\\Users\\x",
    env: { APPDATA: "C:\\Users\\x\\AppData\\Roaming" },
  })
  assert.ok(win.includes(join("C:\\Users\\x\\AppData\\Roaming", "floatboat")))

  const mac = userDataDirs({ platform: "darwin", home: "/Users/x", env: {} })
  assert.ok(mac.includes(join("/Users/x", "Library", "Application Support", "Floatboat")))

  const linux = userDataDirs({ platform: "linux", home: "/home/x", env: {} })
  assert.ok(linux.includes(join("/home/x", ".config", "floatboat")))
})

test("解 v10 GCM 的 db key", () => {
  const key = randomBytes(32)
  const hex = "a".repeat(64)
  assert.equal(decryptDbKey(sealV10(hex, key), [{ key }]), hex)
})

test("解 v10 CBC 的 db key（macOS/Linux 布局）", () => {
  const key = randomBytes(16)
  const hex = "b".repeat(64)
  assert.equal(decryptDbKey(sealV10Cbc(hex, key), [{ key }]), hex)
})

test("v2 密文 + credential key 端到端解析成账号", () => {
  const credential = randomBytes(32)
  const access = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig"
  const refresh = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIyIn0.sig"
  const rows = [
    {
      access_token: sealV2(access, credential),
      refresh_token: sealV2(refresh, credential),
      api_key: sealV2("sk-v2", credential),
    },
  ]
  assert.deepEqual(extractAccounts(rows, credential)[0], { access, refresh, apiKey: "sk-v2" })
})

test("错 credential key 解 v2 返回空，不返回乱码", () => {
  const value = sealV2("eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig", randomBytes(32))
  assert.equal(decryptV2(value, randomBytes(32)), "")
})

test("额外目录：显式 dirs 字符串 / 数组 + 环境变量", () => {
  assert.deepEqual(extraClientDirs({ platform: "win32", env: {}, dirs: ["D:\\a"] }), ["D:\\a"])
  assert.deepEqual(extraClientDirs({ platform: "win32", env: {}, dirs: "D:\\a;E:\\b" }), ["D:\\a", "E:\\b"])
  assert.deepEqual(
    extraClientDirs({ platform: "win32", env: { FLOATBOAT_IMPORT_DIRS: "D:\\a;E:\\b" }, dirs: [] }),
    ["D:\\a", "E:\\b"],
  )
  assert.deepEqual(
    extraClientDirs({ platform: "linux", env: { FLOATBOAT_IMPORT_DIRS: "/a:/b" }, dirs: [] }),
    ["/a", "/b"],
  )
})

test("多目录去重：同 access 只留一条，缺 key 的丢弃", () => {
  const out = dedupeAccounts([
    { access: "a", apiKey: "sk-1" },
    { access: "a", apiKey: "sk-2" },
    { access: "", apiKey: "sk-3" },
    { access: "", apiKey: "" },
  ])
  assert.deepEqual(out, [
    { access: "a", apiKey: "sk-1" },
    { access: "", apiKey: "sk-3" },
  ])
})

test("候选目录只保留像客户端的目录", () => {
  const dirs = candidateDataDirs({
    platform: "win32",
    home: "C:\\Users\\x",
    env: { APPDATA: "C:\\Users\\x\\AppData\\Roaming" },
    dirs: ["D:\\backup\\Floatboat"],
    exists: (path) => path === join("D:\\backup\\Floatboat", ".floatboat", "app.db"),
  })
  assert.deepEqual(dirs, ["D:\\backup\\Floatboat"])
})

test("候选目录：尾斜杠 / 大小写重复只留一条", () => {
  const dirs = candidateDataDirs({
    platform: "win32",
    home: "C:\\Users\\x",
    env: {},
    dirs: ["D:\\backup\\Floatboat\\", "d:\\backup\\floatboat"],
    exists: (path) => path.toLowerCase().startsWith("d:\\backup"),
  })
  assert.deepEqual(dirs, ["D:\\backup\\Floatboat"])
})

test("解 user_auth 的 v2 密文", () => {
  const key = randomBytes(32)
  const plain = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig"
  assert.equal(decryptV2(sealV2(plain, key), key), plain)
})

test("db_metadata 里的 credential_master_key_v1", () => {
  const master = randomBytes(32)
  const credential = randomBytes(32)
  const blob = sealV10(credential.toString("base64"), master)
  const rows = [{ credential_master_key_v1: blob.toString("base64") }]
  assert.deepEqual(findCredentialKey(rows, [{ key: master }]), credential)
})

test("user_auth 明文行也能取 token", () => {
  const rows = [
    {
      access_token: "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig",
      refresh_token: "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIyIn0.sig",
      api_key: "sk-test",
    },
  ]
  assert.deepEqual(extractAccounts(rows, null)[0], {
    access: "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig",
    refresh: "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIyIn0.sig",
    apiKey: "sk-test",
  })
})

test("只有 refresh_token 的行也能导出（靠续期恢复）", () => {
  const refresh = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIyIn0.sig"
  const accounts = extractAccounts([{ refresh_token: refresh }], null)
  assert.deepEqual(accounts, [{ access: "", refresh, apiKey: "" }])
})

test("多个 user_auth 行导出多个账号", () => {
  const rows = [
    {
      access_token: "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig",
      refresh_token: "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIyIn0.sig",
      api_key: "sk-one",
    },
    {
      access_token: "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIzIn0.sig",
      refresh_token: "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiI0In0.sig",
      api_key: "sk-two",
    },
  ]
  const accounts = extractAccounts(rows, null)
  assert.equal(accounts.length, 2)
  assert.equal(accounts[0].apiKey, "sk-one")
  assert.equal(accounts[1].apiKey, "sk-two")
})