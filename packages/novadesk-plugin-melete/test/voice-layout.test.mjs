import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'

const source = readFileSync(new URL('../dist/client.js', import.meta.url), 'utf8')
let module
const React = {
  Component: class {},
  createElement: (type, props, ...children) => ({ type, props, children }),
  useEffect() {}, useRef: value => ({ current: value }), useMemo: fn => fn(),
  useState: value => [typeof value === 'function' ? value() : value, () => {}],
}
const window = { __ModuleLoader__: { load: definition => { module = definition } } }
const marker = '    // ---------- 主面板 ----------'
runInNewContext(source.replace(marker, '    return { balanceVoiceKinds };\n' + marker), {
  window, navigator: { language: 'en' },
})
const { balanceVoiceKinds } = module.factory(() => React)

test('released citation links, pager styles, and context clicks stay intact', () => {
  assert.match(source, /\.mel-cite-link \{/)
  assert.match(source, /^\.mel-evidence-pager \{/m)
  assert.match(source, /onClick: ev => \{ ev\.stopPropagation\(\); setActiveWhere\(activeWhere === e\.where/)
})

test('voice pool balances AI and friend cards without removing any voice', () => {
  const ai = Array.from({ length: 52 }, (_, i) => ({ id: 'ai-' + i, kind: 'AI' }))
  const friends = Array.from({ length: 10 }, (_, i) => ({ id: 'friend-' + i, kind: '朋友的回答' }))
  const balanced = balanceVoiceKinds([...ai, ...friends])
  const isAi = v => !v.kind || /^AI/i.test(v.kind)
  assert.equal(balanced.length, 104)
  assert.equal(balanced.filter(isAi).length, 52)
  assert.equal(balanced.filter(v => !isAi(v)).length, 52)
  assert.deepEqual([...new Set(balanced.filter(v => !isAi(v)).map(v => v.id))].sort(), friends.map(v => v.id).sort())
})

test('the add-card entry, form, and rendered subtitle are gone', () => {
  assert.doesNotMatch(source, /showAddVoice|addVoiceModal|customVoices/)
  assert.ok(!source.includes("t('voicesSub'"))
  assert.ok(!source.includes("t('voicesAdd'"))
})
