// CARD-08：调度不再只挂 WorkBuddy 的请求。
//
// 回归点：早期 'chat.headers' 里写着 `providerID === 'workbuddy'`，
// 只用 Trae / Qoder / MiniMax 的人永远等不到自动签到与保活。
// 这里断言任何 provider 的请求都会推进 tick 的节流时钟。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// 每个 provider 一次：都不应该被 providerID 挡掉。
const PROVIDERS = ['workbuddy', 'trae-cn', 'qoder-cn', 'minimax-code', 'some-other-provider']

test('任何 provider 的 chat 请求都会推进 tick 节流时钟（不再只认 workbuddy）', async () => {
  const home = mkdtempSync(join(tmpdir(), 'allkit-tick-'))
  const cfg = join(home, '.config', 'novadesk')
  mkdirSync(cfg, { recursive: true })
  writeFileSync(join(cfg, 'plugin-auth.json'), JSON.stringify({
    workbuddy: { uid: 'u1', access: 'a', refresh: 'r', accountId: 'acc', domain: 'www.workbuddy.cn', expires: Date.now() + 86400000 },
  }))

  const oldCfg = process.env.NOVADESK_CONFIG_DIR
  const oldSync = process.env.ALLKIT_LOAD_SYNC
  process.env.NOVADESK_CONFIG_DIR = cfg
  process.env.ALLKIT_LOAD_SYNC = '1'
  try {
    for (const providerID of PROVIDERS) {
      // 每个 provider 用一份全新的模块实例：tickLater 的节流时钟是模块级状态，
      // 复用同一个实例的话，5 分钟窗口会把后面的 provider 全部挡掉。
      const mod = await import(`../index.mjs?tick=${providerID}`)
      const plugin = await mod.WorkBuddyKit({ client: null }, { service: 'off' })
      const headers = plugin['chat.headers']
      assert.equal(typeof headers, 'function')

      const before = mod._internal.tickState().lastTickAt
      await headers({ model: { providerID } })
      const after = mod._internal.tickState().lastTickAt
      assert.ok(
        after > before,
        `providerID=${providerID} 的请求应触发 tick（before=${before} after=${after}）`,
      )

      // 节流窗口内第二次请求不应再推进时钟（ticking 标志与 TICK_GAP_MS 仍生效）
      const mid = mod._internal.tickState().lastTickAt
      await headers({ model: { providerID } })
      assert.equal(mod._internal.tickState().lastTickAt, mid, '5 分钟节流窗口内不应重复触发')
    }
  } finally {
    if (oldCfg === undefined) delete process.env.NOVADESK_CONFIG_DIR
    else process.env.NOVADESK_CONFIG_DIR = oldCfg
    if (oldSync === undefined) delete process.env.ALLKIT_LOAD_SYNC
    else process.env.ALLKIT_LOAD_SYNC = oldSync
    // tickLater 的异步链还在跑（会读认证文件），先让它落地再删临时目录，
    // 否则收尾时报一串 ENOENT 噪音。
    await new Promise((r) => setTimeout(r, 500))
    rmSync(home, { recursive: true, force: true })
  }
})
