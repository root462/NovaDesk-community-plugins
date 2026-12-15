import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import { decodeWindowsBlob, importLocalToken } from "../src/local.mjs"

const TOKEN = "TESTONLYaaaaaaaaaaaaaaaaaaaaaaaa"

function windowsBlob(secret) {
  return Buffer.from(`${JSON.stringify(secret)}\u0000`, "utf16le").toString("base64")
}

function fakeRun(handler) {
  const calls = []
  const run = async (file, args, opts = {}) => {
    calls.push({ file, args, env: opts.env })
    return handler(file, args, opts)
  }
  run.calls = calls
  return run
}

test("环境变量优先于任何钥匙串", async () => {
  const run = fakeRun(() => {
    throw new Error("不该走到钥匙串")
  })
  const found = await importLocalToken({
    platform: "win32",
    run,
    env: { NOVADESK_AGENTONE_TOKEN: TOKEN },
    home: os.tmpdir(),
  })
  assert.equal(found.token, TOKEN)
  assert.equal(found.source, "NOVADESK_AGENTONE_TOKEN")
  assert.equal(run.calls.length, 0)
})

test("token 文件：~/.config/agentone/token", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "agentone-home-"))
  fs.mkdirSync(path.join(home, ".config", "agentone"), { recursive: true })
  fs.writeFileSync(path.join(home, ".config", "agentone", "token"), `${TOKEN}\n`)
  const found = await importLocalToken({ platform: "linux", run: fakeRun(() => ({ code: 1, stdout: "", stderr: "" })), env: {}, home })
  assert.equal(found.token, TOKEN)
  assert.equal(found.source, "token file")
})

test("Windows：目标名是 <key>.<service>，blob 是 UTF-16LE 的 JSON 字符串", async () => {
  const run = fakeRun((_file, _args, opts) => {
    const target = opts.env.NOVADESK_AGENTONE_TARGET
    assert.equal(target, "agent-one-web-auth-token.dev.agent-one")
    return { code: 0, stdout: `${windowsBlob(TOKEN)}\r\n`, stderr: "" }
  })
  const found = await importLocalToken({ platform: "win32", run, env: {}, home: os.tmpdir() })
  assert.equal(found.token, TOKEN)
  assert.equal(found.key, "agent-one-web-auth-token")
  assert.equal(found.service, "dev.agent-one")
  assert.equal(found.source, "Windows 凭据管理器")
  assert.equal(run.calls[0].file, "powershell")
  assert.ok(run.calls[0].args.includes("-EncodedCommand"))
})

test("Windows：第一个 key 没有时试第二个（AGENT_ONE_API_KEY）", async () => {
  const run = fakeRun((_file, _args, opts) => {
    const target = opts.env.NOVADESK_AGENTONE_TARGET
    if (target.startsWith("agent-one-web-auth-token")) return { code: 3, stdout: "", stderr: "" }
    return { code: 0, stdout: windowsBlob(TOKEN), stderr: "" }
  })
  const found = await importLocalToken({ platform: "win32", run, env: {}, home: os.tmpdir() })
  assert.equal(found.token, TOKEN)
  assert.equal(found.key, "AGENT_ONE_API_KEY")
})

test("Windows：全都没有时给 notes，不抛异常", async () => {
  const run = fakeRun(() => ({ code: 3, stdout: "", stderr: "" }))
  const found = await importLocalToken({ platform: "win32", run, env: {}, home: os.tmpdir() })
  assert.equal(found.token, "")
  assert.ok(found.notes.some((note) => note.includes("没有这条凭据")))
})

test("Windows：没有 PowerShell 时不再试剩下的组合", async () => {
  const run = fakeRun(() => ({ code: -1, stdout: "", stderr: "spawn powershell ENOENT" }))
  const found = await importLocalToken({ platform: "win32", run, env: {}, home: os.tmpdir() })
  assert.equal(found.token, "")
  assert.equal(run.calls.length, 1)
})

test("macOS：security 找到 general-password", async () => {
  const run = fakeRun((file, args) => {
    assert.equal(file, "security")
    if (args.join(" ") === "find-generic-password -s dev.agent-one -a agent-one-web-auth-token -w") {
      return { code: 0, stdout: `${TOKEN}\n`, stderr: "" }
    }
    return { code: 44, stdout: "", stderr: "" }
  })
  const found = await importLocalToken({ platform: "darwin", run, env: {}, home: os.tmpdir() })
  assert.equal(found.token, TOKEN)
  assert.equal(found.source, "macOS 钥匙串")
})

test("Linux：secret-tool 的属性组合里有能命中的", async () => {
  const run = fakeRun((file, args) => {
    assert.equal(file, "secret-tool")
    if (args.join(" ") === "lookup service dev.agent-one username agent-one-web-auth-token") {
      return { code: 0, stdout: `${TOKEN}\n`, stderr: "" }
    }
    return { code: 1, stdout: "", stderr: "" }
  })
  const found = await importLocalToken({ platform: "linux", run, env: {}, home: os.tmpdir() })
  assert.equal(found.token, TOKEN)
  assert.equal(found.source, "Secret Service")
})

test("Linux：没有 secret-tool 时退回 keyctl", async () => {
  const run = fakeRun((file, args) => {
    if (file === "secret-tool") return { code: -1, stdout: "", stderr: "ENOENT" }
    if (file === "keyctl" && args[0] === "search") return { code: 0, stdout: "1234\n", stderr: "" }
    if (file === "keyctl" && args[0] === "print") return { code: 0, stdout: `${TOKEN}\n`, stderr: "" }
    return { code: 1, stdout: "", stderr: "" }
  })
  const found = await importLocalToken({ platform: "linux", run, env: {}, home: os.tmpdir() })
  assert.equal(found.token, TOKEN)
  assert.equal(found.source, "kernel keyring")
})

test("未知平台：notes 说明，不抛异常", async () => {
  const found = await importLocalToken({ platform: "aix", run: fakeRun(() => ({ code: 1 })), env: {}, home: os.tmpdir() })
  assert.equal(found.token, "")
  assert.ok(found.notes.some((note) => note.includes("不支持的本机平台")))
})

test("decodeWindowsBlob：UTF-16LE、尾部 NUL、UTF-8 兜底", () => {
  assert.equal(decodeWindowsBlob(windowsBlob(TOKEN)), JSON.stringify(TOKEN))
  assert.equal(decodeWindowsBlob(Buffer.from(TOKEN, "utf16le").toString("base64")), TOKEN)
  assert.equal(decodeWindowsBlob(Buffer.from(TOKEN, "utf8").toString("base64")), TOKEN)
  assert.equal(decodeWindowsBlob(""), "")
})
