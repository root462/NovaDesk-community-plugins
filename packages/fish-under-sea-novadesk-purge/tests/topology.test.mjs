// lib/topology.mjs 白名单读取测试：严禁透传任何敏感字段，支持 trace 落盘与 20 条上限。
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { appendRoutingTrace, loadRoutingTrace, readNovaDeskTopology, sanitizeTopology } from '../lib/topology.mjs'

const dirs = []
function workspace() {
  const dir = mkdtempSync(join(tmpdir(), 'purge-topo-'))
  dirs.push(dir)
  return dir
}
after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }) })

test('sanitizeTopology 只保留白名单结构，绝不泄露 apiKey/token/baseUrl/email', () => {
  const raw = {
    providers: [
      {
        id: 'trae-cn',
        name: 'Trae-cn',
        preset: 'trae',
        apiKey: 'sk-SUPER-SECRET-KEY-12345',
        token: 'Bearer secret-token',
        baseUrl: 'https://private.internal/v1',
        email: 'user@example.com',
        models: ['deepseek-v4.1-flash-max', { id: 'gpt-5.4', secret: 'nope' }],
      },
    ],
    groups: [
      {
        id: 'deepseek',
        ref: 'group/deepseek',
        name: 'DeepSeek 组',
        routing: 'round_robin',
        secretNote: 'hidden',
        members: [{ providerId: 'trae-cn', model: 'deepseek-v4.1-flash-max', apiKey: 'leak' }],
      },
    ],
  }
  const clean = sanitizeTopology(raw, 'providers.json')
  const json = JSON.stringify(clean)
  assert.equal(clean.available, true)
  assert.equal(json.includes('SUPER-SECRET'), false)
  assert.equal(json.includes('secret-token'), false)
  assert.equal(json.includes('private.internal'), false)
  assert.equal(json.includes('user@example.com'), false)
  assert.equal(json.includes('leak'), false)
  assert.equal(clean.groups[0].members[0].providerId, 'trae-cn')
})

test('readNovaDeskTopology 能从 NOVADESK_CONFIG_DIR 读取 providers.json', () => {
  const dir = workspace()
  writeFileSync(
    join(dir, 'providers.json'),
    JSON.stringify({
      providers: [{ id: 'p1', name: 'P1', models: ['m1'], token: 'secret' }],
      groups: [{ id: 'g1', name: 'G1', members: [{ providerId: 'p1', model: 'm1' }] }],
    }),
  )
  const topo = readNovaDeskTopology({ NOVADESK_CONFIG_DIR: dir })
  assert.equal(topo.available, true)
  assert.equal(topo.providers[0].id, 'p1')
  assert.equal(JSON.stringify(topo).includes('secret'), false)
})

test('appendRoutingTrace 最多保留 20 条，且只写脱敏路由事件', () => {
  const dir = workspace()
  mkdirSync(dir, { recursive: true })
  const p = { stateDir: dir, routingTraceFile: join(dir, 'routing-trace.json') }
  for (let i = 1; i <= 25; i++) {
    appendRoutingTrace(p, { agent: 'claude', model: `m-${i}`, action: 'inject', reason: 'hub-wrapped', chars: 120 })
  }
  const { events } = loadRoutingTrace(p)
  assert.equal(events.length, 20)
  assert.equal(events[0].model, 'm-25')
})

test('sanitizeTopology 支持真实 NovaDesk 字符串成员 (provider/model) 与 off 字段，且剥离 key/chat/anthropic', () => {
  const realShape = {
    providers: [
      {
        id: 'opencode-zen',
        name: 'OpenCode Zen',
        preset: 'opencode-zen',
        off: true,
        key: 'sk-REAL-SECRET',
        chat: { url: 'https://internal.example/v1' },
        anthropic: { url: 'https://internal.example/v1' },
        models: ['beam-free', 'flint-40b-free'],
      },
    ],
    groups: [
      {
        id: 'deepseek-v4.1-flash',
        name: 'Deepseek-v4.1-Flash 免费组',
        routing: 'rotate',
        members: ['raccoon/sn-deepseek-v4-1-flash-1017', 'opencode-zen-free/deepseek-v4.1-flash-free'],
      },
    ],
  }
  const clean = sanitizeTopology(realShape, 'providers.json')
  const json = JSON.stringify(clean)
  assert.equal(clean.providers[0].disabled, true)
  assert.equal(clean.groups[0].routing, 'rotate')
  assert.deepEqual(clean.groups[0].members[0], {
    providerId: 'raccoon',
    model: 'sn-deepseek-v4-1-flash-1017',
    disabled: false,
    weight: 1,
  })
  assert.equal(json.includes('sk-REAL-SECRET'), false)
  assert.equal(json.includes('internal.example'), false)
})
