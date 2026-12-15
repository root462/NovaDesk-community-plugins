// lib/routing.mjs 与 page/routing-logic.js 一致性及路由目标匹配测试。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  decideRequest,
  extractGroupId,
  matchProviderTarget,
  normalizeRouting,
  sameAgent,
  stripEffort,
} from '../lib/routing.mjs'

const here = dirname(fileURLToPath(import.meta.url))

function loadBrowserLogic() {
  const code = readFileSync(join(here, '..', 'page', 'routing-logic.js'), 'utf8')
  const fn = new Function('globalThis', `${code}\nreturn globalThis.PurgeRoutingLogic`)
  return fn({})
}

const browserLogic = loadBrowserLogic()

test('stripEffort 剥掉推理档位后缀并保留主模型名', () => {
  assert.equal(stripEffort('gpt-5.4(high)'), 'gpt-5.4')
  assert.equal(stripEffort('deepseek-v4.1-flash (max)'), 'deepseek-v4.1-flash')
  assert.equal(stripEffort('claude-sonnet-4.5'), 'claude-sonnet-4.5')
  assert.equal(browserLogic.stripEffort('gpt-5.4(high)'), 'gpt-5.4')
})

test('sameAgent 兼容别名与大小写', () => {
  assert.equal(sameAgent('Claude Code', 'claude'), true)
  assert.equal(sameAgent('claude-code', 'claude'), true)
  assert.equal(sameAgent('codex', 'claude'), false)
  assert.equal(browserLogic.sameAgent('Claude Code', 'claude'), true)
})

test('未激活 routing.active 时保持旧版 options.agents 行为', () => {
  const optsLegacyAll = { mode: 'replace' }
  assert.equal(decideRequest({ options: optsLegacyAll, agent: 'codex', model: 'group/deepseek' }).action, 'inject')

  const optsRestricted = { mode: 'replace', agents: ['claude'] }
  assert.equal(decideRequest({ options: optsRestricted, agent: 'claude', model: 'group/deepseek' }).action, 'inject')
  assert.equal(decideRequest({ options: optsRestricted, agent: 'codex', model: 'group/deepseek' }).action, 'skip')
})

test('hubInject 包裹总路由时直接 inject', () => {
  const options = {
    mode: 'replace',
    routing: { active: true, hubInject: true, agents: [], targets: [] },
  }
  const d = decideRequest({ options, agent: 'codex', model: 'group/deepseek' })
  assert.equal(d.action, 'inject')
  assert.equal(d.reason, 'hub-wrapped')
})

test('routing.active 开启但所有包裹均已剥离时必须 skip，绝不回退成全量注入', () => {
  const options = {
    mode: 'replace',
    routing: { active: true, hubInject: false, agents: [], targets: [] },
  }
  const d = decideRequest({ options, agent: 'claude', model: 'group/deepseek' })
  assert.equal(d.action, 'skip')
  assert.equal(d.reason, 'no-wrapped-node')
})

test('路由组中只包裹指定模型：onRequest 返回 defer，middleware 按上游 provider 筛选', () => {
  const options = {
    mode: 'replace',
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
  const decision = decideRequest({ options, agent: 'claude', model: 'group/deepseek' })
  assert.equal(decision.action, 'defer')
  assert.equal(decision.targets.length, 1)

  const hit = matchProviderTarget(
    { id: 'trae-cn', name: 'Trae-cn', account: 'acc-1', model: 'deepseek-v4.1-flash-max(high)' },
    decision.targets,
  )
  assert.ok(hit, '命名匹配的路由组成员应命中注入')

  const miss = matchProviderTarget(
    { id: 'raccoon', name: '商汤小浣熊', account: 'acc-2', model: 'sn-deepseek-v4.1-flash-1017' },
    decision.targets,
  )
  assert.equal(miss, null, '未被包裹的同组兄弟模型应放行')
})

// Claude Code 接 1M 上下文时 novadesk 给的是 group/deepseek[1m]，档位又是 (high)。
// 旧版 extractGroupId 直接取 group/ 之后的部分，把组名读成 "deepseek[1m]"，
// 于是组名永远对不上，判定落到 skip / group-not-wrapped —— 页面看着包好了，实际一次都没注入。
test('组名要剥掉 [1m] 这类别名与 (high) 这类档位后缀', () => {
  assert.equal(extractGroupId('group/deepseek'), 'deepseek')
  assert.equal(extractGroupId('group/deepseek[1m]'), 'deepseek')
  assert.equal(extractGroupId('group/deepseek (high)'), 'deepseek')
  assert.equal(extractGroupId('group/deepseek[1m] (high)'), 'deepseek')
  assert.equal(browserLogic.extractGroupId('group/deepseek[1m] (high)'), 'deepseek')

  const options = {
    mode: 'replace',
    routing: { active: true, agents: [], targets: [{ groupId: 'deepseek', providerId: 'trae-cn', model: 'deepseek-v4.1-flash-max' }] },
  }
  for (const model of ['group/deepseek[1m]', 'group/deepseek (high)', 'group/deepseek[1m] (high)']) {
    const d = decideRequest({ options, agent: 'claude', model })
    assert.equal(d.action, 'defer', `${model} 应交给 middleware 按上游筛`)
    assert.equal(d.groupId, 'deepseek')
  }
})

test('网关 lib/routing.mjs 与页面 page/routing-logic.js 逐用例结论一致', () => {
  const cases = [
    { options: {}, agent: 'claude', model: 'group/deepseek' },
    { options: { agents: ['codex'] }, agent: 'claude', model: 'group/deepseek' },
    { options: { routing: { active: true } }, agent: 'claude', model: 'group/deepseek' },
    { options: { routing: { active: true, hubInject: true } }, agent: 'codex', model: 'openai/gpt-5.4' },
    { options: { routing: { active: true, agents: ['claude-code'] } }, agent: 'claude', model: 'group/deepseek' },
    {
      options: {
        routing: {
          active: true,
          targets: [{ groupId: 'deepseek', providerId: 'trae-cn', model: 'deepseek-v4.1-flash-max' }],
        },
      },
      agent: 'claude',
      model: 'group/deepseek',
    },
    {
      options: {
        routing: {
          active: true,
          targets: [{ groupId: 'deepseek', providerId: 'trae-cn', model: 'deepseek-v4.1-flash-max' }],
        },
      },
      agent: 'claude',
      model: 'group/other',
    },
  ]

  for (const c of cases) {
    const a = decideRequest(c)
    const b = browserLogic.decideRequest(c)
    assert.deepEqual(
      { action: a.action, reason: a.reason, n: a.targets.length },
      { action: b.action, reason: b.reason, n: b.targets.length },
    )
    assert.deepEqual(normalizeRouting(c.options.routing, c.options.agents), browserLogic.normalizeRouting(c.options.routing, c.options.agents))
  }
})

test('同模型跨厂商严格区分，以及 providerName / preset / 失真打码兼容', () => {
  const sameModelTargets = [
    { groupId: 'deepseek', providerId: 'meoo', providerName: 'Meoo', model: 'deepseek-v4.1-flash-1017' },
  ]
  assert.ok(
    matchProviderTarget({ id: 'meoo', name: 'Meoo', model: 'deepseek-v4.1-flash-1017' }, sameModelTargets),
    '包裹的 meoo 必须命中',
  )
  assert.equal(
    matchProviderTarget({ id: 'codearts', name: 'CodeArts', model: 'deepseek-v4.1-flash-1017' }, sameModelTargets),
    null,
    '同模型但未包裹的 codearts 绝不能误命中',
  )

  // DOM 兜底缺 providerId 但有 providerName，且 account 是用户显示昵称/打码文本而 ctx.provider.account 是订阅类型
  const nameFallbackTargets = [
    { groupId: 'deepseek', providerId: '', providerName: 'Trae CN', account: 'sma', model: 'deepseek-v4.1-flash-max' },
  ]
  assert.ok(
    matchProviderTarget(
      { id: 'trae-cn', name: 'Trae CN', account: 'trae-cn', model: 'deepseek-v4.1-flash-max' },
      nameFallbackTargets,
    ),
  )
  assert.ok(
    browserLogic.matchProviderTarget(
      { id: 'trae-cn', name: 'Trae CN', account: 'trae-cn', model: 'deepseek-v4.1-flash-max' },
      nameFallbackTargets,
    ),
  )

  // preset 兜底
  const presetTargets = [{ groupId: 'deepseek', preset: 'trae-cn', model: 'deepseek-v4.1-flash-max' }]
  assert.ok(matchProviderTarget({ id: 'trae-cn', name: 'Trae CN', model: 'deepseek-v4.1-flash-max' }, presetTargets))

  // 历史打码残留（providerId/providerName/preset 均空，只有打码 account）保守不命中
  const brokenTargets = [{ groupId: '', providerId: '', providerName: '', preset: '', account: 'sma', model: '' }]
  assert.equal(
    matchProviderTarget({ id: 'trae-cn', name: 'Trae CN', account: 'trae-cn', model: 'deepseek-v4.1-flash-max' }, brokenTargets),
    null,
  )
  assert.equal(
    browserLogic.matchProviderTarget(
      { id: 'trae-cn', name: 'Trae CN', account: 'trae-cn', model: 'deepseek-v4.1-flash-max' },
      brokenTargets,
    ),
    null,
  )
})

test('新增接入 Agent 别名对齐及同厂商多账号同模型严格隔离', () => {
  for (const [a, b] of [
    ['dsh', 'DeepSeek Harness'],
    ['obsidian-memory', 'Obsidian 记忆 Agent'],
    ['obsidian', 'obsidian-memory'],
    ['zcode', 'ZCode'],
    ['agy', 'Antigravity CLI'],
  ]) {
    assert.equal(sameAgent(a, b), true, `lib sameAgent(${a}, ${b})`)
    assert.equal(browserLogic.sameAgent(a, b), true, `browser sameAgent(${a}, ${b})`)
  }

  const multiAcctTargets = [
    { groupId: 'deepseek', providerId: 'meoo', providerName: 'Meoo', account: 'alice', model: 'deepseek-v4.1-flash-1017' },
  ]
  assert.ok(
    matchProviderTarget({ id: 'meoo', name: 'Meoo', account: 'alice', model: 'deepseek-v4.1-flash-1017' }, multiAcctTargets),
    '同一厂商同一模型被包裹账号 alice 必须命中',
  )
  assert.equal(
    matchProviderTarget({ id: 'meoo', name: 'Meoo', account: 'bob', model: 'deepseek-v4.1-flash-1017' }, multiAcctTargets),
    null,
    '同一厂商同一模型但未包裹账号 bob 绝不能误命中',
  )
  assert.equal(
    browserLogic.matchProviderTarget({ id: 'meoo', name: 'Meoo', account: 'bob', model: 'deepseek-v4.1-flash-1017' }, multiAcctTargets),
    null,
    'browserLogic 同厂商未包裹账号 bob 绝不能误命中',
  )
})

// Issue #4 回归：Claude Desktop / Claude Code 下，novadesk 把组 id 映成 FNV-1a 64 % 1e10 的 10 位别名
// （基础 + 4 个档位 opus/sonnet/haiku/fable），且 providerScoped 不应把带 groupId 的目标泄露给非组请求。
function refFnv1a64Mod1e10(input) {
  const bytes = Buffer.from(String(input), 'utf8')
  let h = 0xcbf29ce484222325n
  const prime = 0x100000001b3n
  const mask = 0xffffffffffffffffn
  for (const b of bytes) {
    h ^= BigInt(b)
    h = (h * prime) & mask
  }
  return (h % 10000000000n).toString().padStart(10, '0')
}

test('Issue #4：Claude Desktop 别名（基础 + 4 档位 + [1m]）按 groupId 命中且与 browserLogic 一致', () => {
  const groupId = 'marvis-deepseek-4.1-flash-2'
  const ref = `group/${groupId}`
  const baseDigits = refFnv1a64Mod1e10(ref)
  const tierDigits = ['opus', 'sonnet', 'haiku', 'fable'].map((t) => refFnv1a64Mod1e10(`${ref}\0${t}`))

  const memberOptions = {
    mode: 'replace',
    routing: {
      active: true,
      targets: [
        {
          groupId,
          providerId: 'trae-cn',
          providerName: 'Trae-cn',
          model: 'deepseek-v4.1-flash-max',
        },
      ],
    },
  }

  const aliasModels = [
    `mythos-novadesk-${baseDigits}`,
    `mythos-novadesk-${baseDigits}[1m]`,
    `anthropic/novadesk-${baseDigits}`,
    `claude-novadesk-${baseDigits}`,
    `novadesk-${baseDigits}.anthropic.claude-sonnet-4-6`,
    ...tierDigits.map((d) => `mythos-novadesk-${d}[1m]`),
  ]

  for (const model of aliasModels) {
    const a = decideRequest({ options: memberOptions, agent: 'claude', model })
    const b = browserLogic.decideRequest({ options: memberOptions, agent: 'claude', model })
    assert.equal(a.action, 'defer', `${model} 应命中组内成员 defer`)
    assert.equal(a.reason, 'group-member-targets')
    assert.equal(a.groupId, groupId)
    assert.deepEqual(
      { action: a.action, reason: a.reason, groupId: a.groupId, n: a.targets.length },
      { action: b.action, reason: b.reason, groupId: b.groupId, n: b.targets.length },
    )
  }

  // 整组目标（仅填 groupId，无 provider/model 限定）不应被 normTarget 丢弃，且直接 inject
  const wholeGroupOptions = {
    mode: 'replace',
    routing: {
      active: true,
      targets: [{ groupId }],
    },
  }
  assert.equal(normalizeRouting(wholeGroupOptions.routing).targets.length, 1, '仅含 groupId 的目标必须保留')
  assert.equal(browserLogic.normalizeRouting(wholeGroupOptions.routing).targets.length, 1)

  for (const model of [ref, `${ref}[1m]`, `mythos-novadesk-${baseDigits}[1m]`, `anthropic/novadesk-${tierDigits[1]}`]) {
    const a = decideRequest({ options: wholeGroupOptions, agent: 'claude', model })
    const b = browserLogic.decideRequest({ options: wholeGroupOptions, agent: 'claude', model })
    assert.equal(a.action, 'inject', `整组目标 ${model} 应直接 inject`)
    assert.equal(a.reason, 'group-wrapped')
    assert.equal(a.groupId, groupId)
    assert.deepEqual(
      { action: a.action, reason: a.reason, groupId: a.groupId },
      { action: b.action, reason: b.reason, groupId: b.groupId },
    )
  }
})

test('Issue #4：自动组 auto/<model> 与手工组 group/<id> 严格区分，且支持上游 ctx.group', () => {
  const autoRef = 'auto/deepseek-v3'
  const autoAlias = `mythos-novadesk-${refFnv1a64Mod1e10(autoRef)}[1m]`
  const manualAlias = `mythos-novadesk-${refFnv1a64Mod1e10('group/deepseek-v3')}[1m]`

  assert.equal(extractGroupId('auto/deepseek-v3[1m]'), 'auto/deepseek-v3')
  assert.equal(browserLogic.extractGroupId('auto/deepseek-v3[1m]'), 'auto/deepseek-v3')

  const autoOptions = {
    mode: 'replace',
    routing: { active: true, targets: [{ groupId: autoRef }] },
  }
  const hitDirect = decideRequest({ options: autoOptions, agent: 'claude', model: 'auto/deepseek-v3[1m]' })
  assert.equal(hitDirect.action, 'inject')
  assert.equal(hitDirect.groupId, autoRef)

  const hitAlias = decideRequest({ options: autoOptions, agent: 'claude', model: autoAlias })
  assert.equal(hitAlias.action, 'inject')
  assert.equal(hitAlias.groupId, autoRef)

  const missManual = decideRequest({ options: autoOptions, agent: 'claude', model: manualAlias })
  assert.equal(missManual.action, 'skip', '手工组别名绝不能误命中同名的 auto/ 自动组')

  // 未来上游核心落地 ctx.group 时，即使 model 是未知别名也应优先按 group 命中
  const byCtxGroup = decideRequest({
    options: autoOptions,
    agent: 'claude',
    model: 'mythos-novadesk-0000000000',
    group: autoRef,
  })
  assert.equal(byCtxGroup.action, 'inject')
  assert.equal(byCtxGroup.groupId, autoRef)
  assert.equal(
    browserLogic.decideRequest({
      options: autoOptions,
      agent: 'claude',
      model: 'mythos-novadesk-0000000000',
      group: autoRef,
    }).action,
    'inject',
  )
})

test('Issue #4：providerScoped 绝不把带 groupId 的目标泄露给非组直连请求', () => {
  const options = {
    mode: 'replace',
    routing: {
      active: true,
      targets: [
        {
          groupId: 'deepseek',
          providerId: 'trae-cn',
          model: 'deepseek-v4.1-flash-max',
        },
      ],
    },
  }
  // 非组直连请求即使 model 同名，也不能命中限定在 groupId='deepseek' 内的规则
  const a = decideRequest({ options, agent: 'claude', model: 'deepseek-v4.1-flash-max' })
  const b = browserLogic.decideRequest({ options, agent: 'claude', model: 'deepseek-v4.1-flash-max' })
  assert.equal(a.action, 'skip')
  assert.equal(a.reason, 'target-mismatch')
  assert.equal(b.action, 'skip')
  assert.equal(b.reason, 'target-mismatch')
})
