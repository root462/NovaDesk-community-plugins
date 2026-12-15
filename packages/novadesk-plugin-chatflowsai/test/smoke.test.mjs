import assert from "node:assert/strict"
import { mkdtemp, readFile, readdir, realpath, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { test } from "node:test"
import { runSmoke, saveSmokeSession } from "../scripts/smoke.mjs"

test("只读验证在访问网络前拒绝续期与签到组合", async () => {
  for (const option of [{ refresh: true }, { checkin: true }]) {
    await assert.rejects(runSmoke({ readOnly: true, ...option }), /--read-only/)
  }
})

test("保存及续期写回会话文件，仅保留网页凭据并清理临时文件", async t => {
  const directory = await mkdtemp(join(tmpdir(), "chatflowsai-session-"))
  t.after(async () => {
    assert.equal(dirname(await realpath(directory)), await realpath(tmpdir()))
    await rm(directory, { recursive: true, force: true })
  })
  const file = join(directory, "session.json")
  await saveSmokeSession(file, { panelToken: "test-access", refresh: "test-refresh", expires: 1000, access: "test-model-key" })
  await saveSmokeSession(file, { panelToken: "test-renewed", refresh: "test-rotated", expires: 2000 })
  assert.deepEqual(JSON.parse(await readFile(file, "utf8")), {
    access_token: "test-renewed", refresh_token: "test-rotated", expires_at: 2000,
  })
  assert.deepEqual(await readdir(directory), ["session.json"])
})
