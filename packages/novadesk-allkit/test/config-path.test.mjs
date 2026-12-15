import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readNovaDeskConfigDir } from '../lib/engine/store.mjs'

test('配置目录：NOVADESK_CONFIG_DIR 优先', () => {
  assert.equal(readNovaDeskConfigDir({ NOVADESK_CONFIG_DIR: '/tmp/novadesk-cfg' }), '/tmp/novadesk-cfg')
})

test('配置目录：XDG_CONFIG_HOME/novadesk 次之', () => {
  assert.equal(readNovaDeskConfigDir({ XDG_CONFIG_HOME: '/tmp/xdg' }), '/tmp/xdg/novadesk')
})

test('配置目录：无环境变量时不抛，返回存在的目录或 null', () => {
  const dir = readNovaDeskConfigDir({})
  assert.ok(dir === null || typeof dir === 'string')
})
