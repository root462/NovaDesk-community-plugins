'use strict'

const dynamicNodes = new Map()
const providerDirectory = new Map()
const observedAgents = new Set()
let endpointRevision = 0
const agentIcons = { codex: 'codex', claude: 'claude', 'claude-code': 'claude', opencode: 'opencode' }
let iconOverrides = new Map()
const vaneLocalIconSources = new Map()
const vaneLocalIconColors = new Map()

function setIconOverrides(rows) {
  iconOverrides = new Map(rows.map(row => [`${row.role}:${row.id}`, row]))
}
function entryFor(role, id, label) {
  if (role === 'client' && id === 'shared') return iconsByKey.get('generic:shared')
  if (role === 'client' && id === 'unknown') return iconsByKey.get('generic:unknown')
  return defaultNodeIcon(role === 'client' ? 'agent' : 'provider', id, label)
}
function appearanceFor(role, id, name) {
  const automatic = entryFor(role, id, name)
  const override = iconOverrides.get(`${role}:${id}`)
  const entry = override?.source === 'library' ? iconsByKey.get(override.value) || automatic : automatic
  const file = iconFile(entry)
  const mainColor = override?.source === 'url' ? override.urlColor
    : override?.source === 'local' ? vaneLocalIconColors.get(`${role}:${override.value}`)
    : vaneIconColors.builtin(file)
  return { fallback: glyphSrc(file), src: override?.source === 'url' ? override.value : override?.source === 'local'
      ? vaneLocalIconSources.get(`${role}:${override.value}`) || glyphSrc(file) : glyphSrc(file),
    color: override?.color || vaneIconColors.accent(mainColor, document.documentElement.dataset.theme === 'light') || 'var(--neutral)' }
}
function safeText(value) {
  return String(value || '').replace(/[<>&"']/g, c => ({ '<': '‹', '>': '›', '&': '＆', '"': '″', "'": '′' })[c])
}
function endpoint(role, value, label, observed = true) {
  const key = String(value || '').trim().toLowerCase()
  const knownAgent = role === 'client' && (!key ? 'unknown' : ['api', 'shared', '共用入口'].includes(key) ? 'shared' : agentIcons[key])
  const stable = typeof knownAgent === 'string' ? knownAgent : key
  if (role === 'client' && observed && !observedAgents.has(stable)) {
    observedAgents.add(stable)
    endpointRevision++
  }
  const reference = `${role}:${stable}`
  const id = dynamicNodes.get(reference) || (typeof knownAgent === 'string' ? knownAgent : `${role}${dynamicNodes.size}`)
  if (!dynamicNodes.has(reference)) dynamicNodes.set(reference, id)
  const name = safeText(label || nodes[id]?.name || (typeof knownAgent === 'string' ? nodes[knownAgent]?.name : value)) || '渠道未识别'
  if (nodes[id]?.name !== name || nodes[id]?.stable !== stable) {
    nodes[id] = { name, stable, role }
    endpointRevision++
  }
  return id
}
function nodeAsset(id) {
  const n = nodes[id]
  return appearanceFor(n.role || 'client', n.stable || id, n.name)
}
function nodeColor(id) { return id === 'gateway' ? 'var(--teal)' : nodeAsset(id).color }
function imageAttr(value) { return value.replace(/[&"<>]/g, char => ({ '&': '&amp;', '"': '&quot;', '<': '&lt;', '>': '&gt;' })[char]) }
function nodeImage(id, draggable = false) {
  const { src, fallback } = nodeAsset(id)
  return `<img src="${imageAttr(src)}" data-fallback="${imageAttr(fallback)}" alt="" referrerpolicy="no-referrer"${draggable ? ' draggable="false"' : ''}>`
}
function setNodeImage(image, urls) {
  const { src, fallback } = urls
  if (image.dataset.requested === src) return
  image.dataset.requested = src
  image.dataset.fallback = fallback
  image.referrerPolicy = 'no-referrer'
  image.src = src
}
addEventListener('error', event => {
  const image = event.target
  if (!(image instanceof HTMLImageElement) || !image.dataset.fallback) return
  const fallback = image.dataset.fallback
  delete image.dataset.fallback
  if (image.getAttribute('src') !== fallback) image.src = fallback
}, true)
