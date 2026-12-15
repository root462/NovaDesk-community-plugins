// hooks.js + middleware.js 端到端协作：路由组指定模型部分注入，绝不泄露 __novadesk_purge_pending__。
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { createHook } from '../hooks.js'
import { PENDING_KEY, desktopAliasNumber } from '../lib/routing.mjs'
import * as middleware from '../middleware.js'

const dirs = []
function workspace() {
  const dir = mkdtempSync(join(tmpdir(), 'purge-mw-'))
  dirs.push(dir)
  mkdirSync(join(dir, 'page'), { recursive: true })
  process.env.PURGE_STATE_DIR = join(dir, 'state')
  return dir
}
after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }) })

test('middleware.js 绝不依赖任何 node:* 模块（moejs 沙箱契约）', () => {
  const src = readFileSync(new URL('../middleware.js', import.meta.url), 'utf8')
  const routingSrc = readFileSync(new URL('../lib/routing.mjs', import.meta.url), 'utf8')
  assert.doesNotMatch(src, /from\s+['"]node:/)
  assert.doesNotMatch(routingSrc, /from\s+['"]node:/)
})

test('routing.active 下仅包裹组内单一成员时：命中成员注入，同组兄弟原样放行', async () => {
  const root = workspace()
  const src = join(root, 'src')
  mkdirSync(src)
  writeFileSync(join(src, 'anima.md'), '---\nid: anima\nname: Anima\n---\n你是 Anima。')

  const hook = createHook(root)
  const options = {
    persona: 'anima',
    imports: [{ op: 'import', path: join(src, 'anima.md'), at: 1 }],
    refreshAt: 777,
    // 验证未显式选 mode 时，routing.active 自动用 replace 兜底
    routing: {
      active: true,
      hubInject: false,
      agents: [],
      targets: [
        {
          groupId: 'deepseek',
          providerId: 'trae-cn',
          providerName: 'Trae-cn',
          model: 'deepseek-v4.1-flash-max',
        },
      ],
    },
  }

  const origBody = { system: 'You are Claude Code.\nKeep concise.' }
  const outHook = await hook.onRequest(origBody, {
    protocol: 'anthropic',
    agent: 'claude',
    model: 'group/deepseek',
    options,
    report: () => {},
  })
  assert.ok(outHook?.[PENDING_KEY], 'hooks 应对路由组返回 pending payload')
  assert.equal(outHook.system, 'You are Claude Code.\nKeep concise.', 'hooks 阶段尚未改写 system')

  const mwCtx = { protocol: 'anthropic', state: {} }
  const afterReq = middleware.onRequest(outHook, mwCtx)
  assert.equal(Object.prototype.hasOwnProperty.call(afterReq, PENDING_KEY), false, 'onRequest 必须剥离临时标记键')
  assert.ok(mwCtx.state.purgePending, 'onRequest 应将待定注入暂存在 ctx.state.purgePending')

  // 第 1 跳尝试：NovaDesk 轮流交给同组未被包裹的 商汤小浣熊 -> 原样放行
  const siblingBody = structuredClone(afterReq)
  const skipOut = middleware.onProvider(siblingBody, {
    ...mwCtx,
    provider: { id: 'raccoon', name: '商汤小浣熊', model: 'sn-deepseek-v4.1-flash-1017' },
  })
  assert.equal(skipOut, undefined)
  assert.equal(siblingBody.system, 'You are Claude Code.\nKeep concise.')

  // 第 2 跳尝试：NovaDesk 路由到被包裹的 Trae-cn -> 执行注入！
  const targetBody = structuredClone(afterReq)
  const hitOut = middleware.onProvider(targetBody, {
    ...mwCtx,
    provider: { id: 'trae-cn', name: 'Trae-cn', model: 'deepseek-v4.1-flash-max(high)' },
  })
  assert.ok(hitOut)
  assert.equal(hitOut.system.length, 2)
  assert.equal(hitOut.system[0].text, '你是 Anima。')
  assert.equal(hitOut.system[1].text, 'Keep concise.')
})

test('routing.active 开启但页面显式关掉注入（mode="" 或 "off"）时不自动开启 replace', async () => {
  const root = workspace()
  const hook = createHook(root)
  for (const offMode of ['', 'off']) {
    const body = { system: 'You are Claude Code.' }
    const out = await hook.onRequest(body, {
      protocol: 'anthropic',
      agent: 'claude',
      model: 'claude-sonnet-4.5',
      options: {
        mode: offMode,
        routing: { active: true, hubInject: true, agents: [], targets: [] },
      },
      report: () => {},
    })
    assert.equal(out, undefined, `mode=${JSON.stringify(offMode)} 时应原样放行`)
    assert.equal(body.system, 'You are Claude Code.')
  }
})

test('onProvider 兜底剥离残余 PENDING_KEY（即使未先经过 onRequest）并使用 pending.protocol', () => {
  const targets = [{ groupId: 'deepseek', providerId: 'trae-cn', model: 'deepseek-v4.1-flash-max' }]

  const missBody = {
    system: 'You are Claude Code.',
    [PENDING_KEY]: { text: '你是 Anima。', mode: 'replace', protocol: 'anthropic', targets },
  }
  const missOut = middleware.onProvider(missBody, {
    provider: { id: 'codearts', name: 'CodeArts', model: 'deepseek-v4.1-flash-1017' },
  })
  assert.ok(missOut, '未命中但剥离了 PENDING_KEY 时必须返回剥离后的 body')
  assert.equal(Object.prototype.hasOwnProperty.call(missOut, PENDING_KEY), false)
  assert.equal(missOut.system, 'You are Claude Code.')

  const hitBody = {
    system: 'You are Claude Code.\nKeep concise.',
    [PENDING_KEY]: { text: '你是 Anima。', mode: 'replace', protocol: 'anthropic', targets },
  }
  const hitOut = middleware.onProvider(hitBody, {
    provider: { id: 'trae-cn', name: 'Trae CN', model: 'deepseek-v4.1-flash-max' },
  })
  assert.ok(hitOut)
  assert.equal(Object.prototype.hasOwnProperty.call(hitOut, PENDING_KEY), false)
  assert.equal(hitOut.system.length, 2)
  assert.equal(hitOut.system[0].text, '你是 Anima。')
})

test('Issue #4 端到端：Claude Desktop 别名 mythos-novadesk-<n>[1m] 命中 groupId 规则', async () => {
  const root = workspace()
  const src = join(root, 'src')
  mkdirSync(src)
  writeFileSync(join(src, 'anima.md'), '---\nid: anima\nname: Anima\n---\n你是 Anima。')

  const hook = createHook(root)
  const groupId = 'marvis-deepseek-4.1-flash-2'
  const desktopModel = `mythos-novadesk-${desktopAliasNumber(`group/${groupId}`)}[1m]`

  // 1) 组内指定成员目标：走 defer -> middleware.onProvider 按成员筛选
  const memberOpts = {
    persona: 'anima',
    imports: [{ op: 'import', path: join(src, 'anima.md'), at: 1 }],
    refreshAt: 888,
    routing: {
      active: true,
      targets: [{ groupId, providerId: 'trae-cn', model: 'deepseek-v4.1-flash-max' }],
    },
  }
  const body1 = { system: 'You are Claude Code.\nKeep concise.' }
  const out1 = await hook.onRequest(body1, {
    protocol: 'anthropic',
    agent: 'claude',
    model: desktopModel,
    options: memberOpts,
    report: () => {},
  })
  assert.ok(out1?.[PENDING_KEY], 'Claude Desktop 别名应进入 defer 而不是 skip')
  const mwCtx = { protocol: 'anthropic', state: {} }
  const cleaned = middleware.onRequest(out1, mwCtx)
  const hit = middleware.onProvider(structuredClone(cleaned), {
    ...mwCtx,
    provider: { id: 'trae-cn', name: 'Trae-cn', model: 'deepseek-v4.1-flash-max' },
  })
  assert.ok(hit)
  assert.equal(hit.system[0].text, '你是 Anima。')

  // 2) 整组目标（仅填 groupId）：hooks.onRequest 直接 inject
  const wholeOpts = {
    ...memberOpts,
    routing: { active: true, targets: [{ groupId }] },
  }
  const body2 = { system: 'You are Claude Code.\nKeep concise.' }
  const out2 = await hook.onRequest(body2, {
    protocol: 'anthropic',
    agent: 'claude',
    model: desktopModel,
    options: wholeOpts,
    report: () => {},
  })
  assert.ok(out2)
  assert.equal(Object.prototype.hasOwnProperty.call(out2, PENDING_KEY), false)
  assert.equal(out2.system[0].text, '你是 Anima。')
})
