'use strict'

// Rebase one settings draft, never the whole stale configuration. The service
// still checks generation on the retry. Arrays (including pin order) are atomic.
const vaneSettingsSave = (() => {
  function equal(a, b) {
    if (a === b) return true
    if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false
    const keys = Object.keys(a)
    return keys.length === Object.keys(b).length && keys.every(k => Object.hasOwn(b, k) && equal(a[k], b[k]))
  }
  function conflict() {
    throw Object.assign(Error('同一设置或方案已在其他入口修改，请核对后重新读取。'), { status: 409 })
  }
  function version({ id, builtinEffect, bird = 'classic', nodes = 'glass', backgroundTuning = {},
    poseBindings = {}, nodeMotion = {}, effect = null, ...fields }) {
    return { ...fields, bird, nodes, backgroundTuning, poseBindings, nodeMotion, effect }
  }
  function display(config) {
    const { pins: { client, provider }, ...fields } = config.options.nodeDisplay
    return { nodeDisplay: { ...fields, pins: { agent: client, provider } }, backdrop: config.backdrop }
  }
  function rebase(base, draft, latest) {
    let dirty = false
    function merge(before, wanted, now) {
      if (equal(before, wanted) || equal(wanted, now)) return now
      if (equal(before, now)) { dirty = true; return wanted }
      if (![before, wanted, now].every(v => v && typeof v === 'object' && !Array.isArray(v))) conflict()
      return Object.fromEntries([...new Set([...Object.keys(wanted), ...Object.keys(now)])]
        .map(k => [k, merge(before[k], wanted[k], now[k])]))
    }
    const next = { generation: latest.generation, general: merge(base.general, draft.general, latest.general),
      display: merge(display(base), draft.display, display(latest)) }
    if (draft.options) {
      const index = rows => new Map(rows.map(row => [`${row.role}:${row.id}`, row]))
      const original = index(base.options.overrides), edits = index(draft.options.overrides), saved = index(latest.options.overrides)
      for (const key of new Set([...original.keys(), ...edits.keys()])) {
        const before = original.get(key), after = edits.get(key), now = saved.get(key)
        if (equal(before, after) || equal(after, now)) continue
        if (!equal(before, now)) conflict()
        if (after?.source === 'local') {
          const find = cfg => cfg.icons.find(icon => icon.role === (after.role === 'client' ? 'agent' : after.role) &&
            [icon.id, ...(icon.aliases || [])].some(id => `local:${id}` === after.value))
          if (!find(latest) || find(base)?.digest !== find(latest).digest) conflict()
        }
        if (after) saved.set(key, after)
        else saved.delete(key)
        dirty = true
      }
      next.options = { overrides: [...saved.values()] }
    }
    const versions = [], current = new Map(latest.appearance.versions.map(v => [v.id, v]))
    const profiles = new Set(draft.appearance.versions.map(v => v.profileId))
    const activeRow = base.appearance.versions.find(v => v.id === draft.appearance.active)
    if (activeRow && base.appearance.active !== activeRow.id) profiles.add(activeRow.profileId)
    for (const row of base.appearance.versions) {
      if (profiles.has(row.profileId) && !equal(row, current.get(row.id))) conflict()
    }
    let selected = draft.appearance.active
    for (const row of draft.appearance.versions) {
      const existing = current.get(`${row.profileId}:${row.revision}`)
      if (!existing) { versions.push(row); dirty = true; continue }
      if (!equal(version(row), version(existing))) conflict()
      if (selected === row.id) selected = existing.id
    }
    const active = merge(base.appearance.active, selected, latest.appearance.active)
    next.appearance = { active, versions }
    return dirty ? next : null
  }
  async function save(base, payload, write, read) {
    for (let attempt = 0; ; attempt++) {
      try { return await write(payload) }
      catch (error) {
        if (error.status && error.status !== 409) throw error
        const latest = await read()
        if (latest.generation === base.generation) throw error
        const merged = rebase(base, payload, latest)
        if (!merged) return latest
        // A lost reply is not permission to issue a second write.
        if (error.status !== 409 || attempt) throw error
        base = latest
        payload = merged
      }
    }
  }
  return { save, rebase }
})()
