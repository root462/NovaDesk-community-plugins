import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'

const source = readFileSync(new URL('../dist/client.js', import.meta.url), 'utf8')
let module
const React = {
  Component: class {},
  createElement: (type, props, ...children) => ({ type, props, children }),
  useEffect() {},
  useRef: value => ({ current: value }),
  useMemo: fn => fn(),
  useState: value => [typeof value === 'function' ? value() : value, () => {}],
}
const window = { __ModuleLoader__: { load: definition => { module = definition } } }
const marker = '    // ---------- 注册 ----------'
runInNewContext(source.replace(marker, '    return { readingProgressView, novadeskStageView, novadeskSourceView, makeT, TERMS };\n' + marker), {
  window, navigator: { language: 'en' },
})
const { readingProgressView, novadeskStageView, novadeskSourceView, makeT, TERMS } = module.factory(() => React)

test('waiting page renders the real reading count and per-source counts', () => {
  const t = (key, vars) => key === 'readingProgress' ? `READ:${vars.done}/${vars.total}` : key
  const simple = readingProgressView({ reading: { done: 2, total: 5 } }, t)
  assert.equal(simple.line, 'READ:2/5')
  assert.equal(simple.sources, '')
  const multiple = readingProgressView({
    reading: { done: 1, total: 4, sources: [{ source: 'dsh', done: 1, total: 2 }, { source: 'codex', done: 0, total: 2 }] },
  }, t)
  assert.equal(multiple.line, 'READ:1/4')
  assert.equal(multiple.sources, 'DSH 1 / 2 · Codex 0 / 2')
  const empty = readingProgressView({}, t)
  assert.equal(empty.line, '')
  assert.equal(empty.sources, '')
  const zero = readingProgressView({ reading: { done: 3, total: 0 } }, t)
  assert.equal(zero.line, '')
  assert.equal(zero.sources, '')
  assert.equal(readingProgressView({ reading: { phase: 'scanning', done: 2, total: 2 } }, key => key).line, 'readingScanning')
})

test('all nine interface languages have a reading progress line with both counts', () => {
  for (const lang of Object.keys(TERMS)) {
    const text = makeT(lang)('readingProgress', { done: 1, total: 2 })
    assert.notEqual(text, 'readingProgress')
    assert.match(text, /1/)
    assert.match(text, /2/)
    for (const key of ['readingScanning', 'stageConnecting', 'stageSource', 'stageOrganizing', 'stageSynthesizing', 'stagePolishing', 'stageSaving',
      'sourceQueued', 'sourceConnecting', 'sourceDiscovering', 'sourceReading', 'sourceVerifying', 'sourceDone', 'sourceFailed']) {
      assert.notEqual(makeT(lang)(key), key, `${lang} is missing ${key}`)
    }
  }
})

test('NovaDesk shows its real stages and per-source states without pretending to know per-domain progress', () => {
  const t = key => key
  assert.equal(novadeskStageView({ stage: 'stage1' }, t), 'stageSource')
  assert.equal(novadeskStageView({ stage: 'synthesizing' }, t), 'stageSynthesizing')
  assert.equal(novadeskStageView({ stage: 'polishing' }, t), 'stagePolishing')
  assert.equal(novadeskStageView({ stage: 'completed' }, t), '')
  const sources = novadeskSourceView({
    sourcesStatus: {
      dsh: { state: 'running', stage: 'reviewing', readSessions: 2 },
      codex: { state: 'completed', stage: 'done', readSessions: 3 },
      claude: { state: 'failed', stage: 'failed', readSessions: 0 },
    },
  }, t)
  assert.equal(sources.length, 3)
  assert.equal(sources[0].label, 'DSH')
  assert.equal(sources[0].state, 'running')
  assert.equal(sources[0].status, 'sourceReading')
  assert.equal(sources[1].state, 'done')
  assert.equal(sources[1].status, 'sourceDone')
  assert.equal(sources[2].state, 'failed')
  assert.equal(sources[2].status, 'sourceFailed')
  assert.equal(novadeskSourceView({}, t).length, 0)
})
