import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { createInterface } from "node:readline"
import { fileURLToPath } from "node:url"
import { test } from "node:test"
import { fixture } from "./support/fixture.mjs"

test("真实 NovaDesk 宿主加载、保存两个账号、重启与续期只更新相应账号", {
  skip: !process.env.NOVADESK_HOST || !process.env.NOVADESK_BUN,
}, async t => {
  const f = await fixture(t)
  const authPath = join(f.directory, "host-auth.json")
  const requests = new Map()
  let serial = 0
  let host
  const rpc = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++serial
    const timer = setTimeout(() => { requests.delete(id); reject(new Error(`NovaDesk ${method} 超时`)) }, 20000)
    requests.set(id, { resolve, reject, timer })
    host.stdin.write(JSON.stringify({ id, method, params }) + "\n")
  })
  const start = async () => {
    host = spawn(process.env.NOVADESK_BUN, ["run", process.env.NOVADESK_HOST], { cwd: f.directory, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] })
    const errors = []
    host.stderr.on("data", chunk => errors.push(chunk.toString()))
    createInterface({ input: host.stdout }).on("line", line => {
      const message = JSON.parse(line)
      const request = requests.get(message.id)
      if (!request) return
      clearTimeout(request.timer)
      requests.delete(message.id)
      if (message.error) { request.reject(new Error(JSON.stringify(message.error))); return }
      request.resolve(message.result)
    })
    const pluginDirectory = fileURLToPath(new URL("../", import.meta.url))
    const result = await rpc("init", { directory: f.directory, authPath, plugins: [{ spec: pluginDirectory, target: pluginDirectory,
      options: { baseUrl: f.origin + "/v1", panelBaseUrl: f.origin, createKeysOnLogin: false, probeToolSupport: false } }] })
    assert.equal(result.plugins[0].error, undefined, errors.join("\n"))
  }
  const stop = async () => {
    if (!host || host.exitCode !== null) return
    const done = new Promise(resolve => host.once("exit", resolve))
    host.stdin.end()
    await done
  }
  try {
    await start()
    const providers = await rpc("providers")
    assert.equal(providers.find(provider => provider.id === "chatflowsai").methods.length, 3)
    const login = account => rpc("apiKey", { provider: "chatflowsai", method: 2, inputs: { accessToken: JSON.stringify({
      access_token: `panel-${account}`, refresh_token: `refresh-${account}`, expires_at: Date.now() + 3600000,
    }) } })
    const one = await login("one")
    const two = await login("two")
    assert.ok(one.ok && two.ok)
    assert.notEqual(one.account, two.account)
    const card = await rpc("usage", { provider: "chatflowsai", account: one.account })
    assert.equal(card.balance, "75.00 USD")
    f.state.claimed = true
    assert.equal((await rpc("checkin", { provider: "chatflowsai", account: one.account })).outcome, "done")
    await stop()
    const saved = JSON.parse(await readFile(authPath, "utf8"))
    saved[one.account].expires = 1
    await writeFile(authPath, JSON.stringify(saved))
    f.state.expired = true
    await start()
    await rpc("usage", { provider: "chatflowsai", account: one.account })
    await stop()
    const restored = JSON.parse(await readFile(authPath, "utf8"))
    assert.equal(restored[one.account].panelToken, "panel-one-renewed")
    assert.equal(restored[one.account].type, "oauth")
    assert.equal(restored[two.account].panelToken, "panel-two")
    assert.equal(restored[two.account].accountId, "two@chatflowsai.test")
  } finally { await stop() }
})
