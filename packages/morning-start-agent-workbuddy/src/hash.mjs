// A stable fingerprint for one models.json entry: the same object always hashes
// the same, whatever order its keys were read in. The sync uses it to tell an
// entry it wrote from an entry the user changed by hand in WorkBuddy.
export function canonical(value) {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']'
  if (value && typeof value === 'object') {
    const keys = Object.keys(value).filter(key => value[key] !== undefined).sort()
    return '{' + keys.map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}'
  }
  return JSON.stringify(value) ?? 'null'
}

// FNV-1a, 32 bit, hex: short enough to keep in the ledger, wide enough that a
// context length or an effort level changing is noticed.
export function fingerprint(value) {
  const text = canonical(value)
  let hash = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash.toString(16).padStart(8, '0')
}