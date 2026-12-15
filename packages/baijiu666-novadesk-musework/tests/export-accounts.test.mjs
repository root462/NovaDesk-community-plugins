import test from "node:test"
import assert from "node:assert/strict"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { MuseWorkAuthPlugin } from "../index.mjs"
import {
  EXPORT_ACTION,
  accountsPayloadOf,
  exportAccountsMessage,
  exportAccountsToFile,
  readProviderStore,
} from "../src/export-accounts.mjs"

const SAMPLE = {
  musework: {
    type: "oauth",
    access: "fake-access-primary",
    refresh: "fake-refresh-1",
    expires: 1796786333000,
    accountId: "user-1",
    uid: "10000000001",
    metadata: { source: "browser", refreshToken: "fake-refresh-1" },
  },
  "musework#abc123": {
    type: "oauth",
    access: "fake-access-second",
    refresh: "fake-refresh-2",
    expires: 1796786333000,
    accountId: "user-2",
    uid: "10000000002",
    metadata: { source: "desktop", refreshToken: "fake-refresh-2" },
  },
  qoder: { type: "oauth", access: "other-provider" },
}

function sandbox(store = SAMPLE) {
  const home = mkdtempSync(join(tmpdir(), "novadesk-export-"))
  const configHome = join(home, ".config")
  mkdirSync(join(configHome, "novadesk"), { recursive: true })
  writeFileSync(join(configHome, "novadesk", "plugin-auth.json"), JSON.stringify(store))
  return {
    home,
    env: { XDG_CONFIG_HOME: configHome },
    cleanup: () => rmSync(home, { recursive: true, force: true }),
  }
}

test("导出动作的 id、label 与确认文案，usage 每个返回都带动作", async () => {
  assert.equal(EXPORT_ACTION.id, "export-accounts")
  assert.equal(EXPORT_ACTION.label, "导出账号")
  assert.equal(EXPORT_ACTION.confirm, "导出包含有效登录凭据，确认导出？")
  const plugin = await MuseWorkAuthPlugin({}, {})
  const usage = await plugin.auth.usage(async () => ({}))
  assert.equal(usage.actions[0].id, "export-accounts")
  assert.equal(usage.actions[0].label, "导出账号")
})

test("整渠道导出：只取 musework 与 musework#*，字段原样不裁剪", () => {
  const box = sandbox()
  try {
    const { entries } = readProviderStore({ providers: ["musework"], home: box.home, env: box.env })
    assert.equal(entries.length, 2)
    const payload = accountsPayloadOf(entries, ["musework"])
    assert.deepEqual(Object.keys(payload), ["musework"])
    assert.deepEqual(Object.keys(payload.musework).sort(), ["user-1", "user-2"])
    assert.deepEqual(payload.musework["user-1"], SAMPLE.musework)
    assert.equal(payload.musework["user-2"].metadata.refreshToken, "fake-refresh-2")
  } finally {
    box.cleanup()
  }
})

test("多 provider 合并导出到 multi 文件", () => {
  const box = sandbox()
  try {
    const { entries } = readProviderStore({ home: box.home, env: box.env, providerIds: ["musework", "qoder"] })
    const now = () => new Date(2026, 11, 9, 14, 5, 6).getTime()
    const result = exportAccountsToFile({ entries, providerIds: ["musework", "qoder"], home: box.home, now, platform: "linux" })
    assert.equal(result.count, 3)
    assert.match(result.file, /novadesk-multi-accounts-20261209-140506\.json$/)
    const content = JSON.parse(readFileSync(result.file, "utf8"))
    assert.deepEqual(Object.keys(content).sort(), ["musework", "qoder"])
  } finally {
    box.cleanup()
  }
})

test("导出文件：文件名、内容与权限", () => {
  const box = sandbox()
  try {
    const { entries } = readProviderStore({ providers: ["musework"], home: box.home, env: box.env })
    const now = () => new Date(2026, 11, 9, 14, 5, 6).getTime()
    const result = exportAccountsToFile({ entries, providers: ["musework"], home: box.home, now, platform: "linux" })
    assert.equal(result.count, 2)
    assert.match(result.file, /novadesk-musework-accounts-20261209-140506\.json$/)
    const content = JSON.parse(readFileSync(result.file, "utf8"))
    assert.equal(Object.keys(content.musework).length, 2)
    assert.equal(content.musework["user-1"].refresh, "fake-refresh-1")
    if (process.platform !== "win32") assert.equal(statSync(result.file).mode & 0o777, 0o600)
  } finally {
    box.cleanup()
  }
})

test("没有账号时返回提示，不写文件", () => {
  const box = sandbox({ qoder: { type: "oauth", access: "other" } })
  try {
    const message = exportAccountsMessage({ providers: ["musework"], home: box.home, env: box.env })
    assert.equal(message.message, "没有可导出的账号")
    assert.equal(existsSync(join(box.home, "Downloads")), false)
  } finally {
    box.cleanup()
  }
})

test("写失败时抛错，action 返回明确错误", async () => {
  const box = sandbox()
  try {
    const { entries } = readProviderStore({ providers: ["musework"], home: box.home, env: box.env })
    assert.throws(
      () => exportAccountsToFile({ entries, providers: ["musework"], home: box.home, writeFile: () => { throw new Error("EACCES: permission denied") } }),
      /permission denied/,
    )
    const blocked = sandbox()
    try {
      writeFileSync(join(blocked.home, "Downloads"), "not a directory")
      const plugin = await MuseWorkAuthPlugin({}, { homeDirectory: blocked.home })
      const result = await plugin.auth.action(async () => ({}), {}, { id: "export-accounts" })
      assert.match(result.message, /导出失败/)
    } finally {
      blocked.cleanup()
    }
  } finally {
    box.cleanup()
  }
})

test("action 正常导出并返回消息，未知动作返回明确提示", async () => {
  const box = sandbox()
  try {
    const plugin = await MuseWorkAuthPlugin({}, { homeDirectory: box.home })
    const result = await plugin.auth.action(async () => ({}), {}, { id: "export-accounts" })
    assert.match(result.message, /^已导出 2 个账号到 .+novadesk-musework-accounts-\d{8}-\d{6}\.json/)
    assert.match(result.message, /含有效登录凭据/)
    assert.ok(result.message.length <= 300)
    const unknown = await plugin.auth.action(async () => ({}), {}, { id: "nope" })
    assert.match(unknown.message, /未知动作/)
  } finally {
    box.cleanup()
  }
})
