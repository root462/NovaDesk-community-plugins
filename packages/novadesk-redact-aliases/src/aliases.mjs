// The word stand-in table's rules, mirroring novadesk's redact.CheckAliases
// (internal/redact/alias.go in the cli-tools build this plugin edits for)
// so that what this page saves is what the gateway's own save accepts.
// The one deliberate difference: no minimum stand-in length — the build
// this plugin targets sets minAliasLen to 0, so a short stand-in the user
// picked on purpose is allowed here exactly as there.

export const MAX_ALIASES = 128

// placeholderBody, as novadesk's redact package spells it: a stand-in shaped
// like a placeholder body would be read back as one.
const PLACEHOLDER_BODY = /[A-Za-z][A-Za-z0-9_]*_[A-Za-z2-7]{8}/

// standInOK mirrors redact's: no quote or backslash, no braces of a
// placeholder, not placeholder-shaped, and no space or control character
// anywhere (a stand-in travels inside other text, JSON escaped or not).
export function standInOK(as) {
  if (/["\\]/.test(as) || as.includes("{{") || as.includes("}}") || PLACEHOLDER_BODY.test(as)) return false
  for (const ch of as) {
    const c = ch.codePointAt(0)
    if (c <= 0x20 || c === 0x7f) return false
  }
  return true
}

// aliasWordOK mirrors redact's runtime fallback: a word holding a quote, a
// backslash or a control character is never put back raw (it would break
// the JSON it lands in), so its stand-in would never be used — the word
// goes as its placeholder instead. Saving such a pair is allowed; it just
// does nothing. The page warns about it rather than the save refusing.
export function aliasWordOK(word) {
  for (const ch of word) {
    const c = ch.codePointAt(0)
    if (ch === '"' || ch === "\\" || c <= 0x1f || c === 0x7f) return false
  }
  return true
}

const fold = (s) => s.toLowerCase()

// refuse is a table the gateway itself would refuse, tagged so the
// service answers 400 (the user's table to fix) rather than 500.
function refuse(message) {
  const e = new Error(message)
  e.isRefusal = true
  throw e
}

// isWordIn says whether word is one of the masked words, as CheckAliases
// judges it: exact, or any-case when the setting asks for that.
function isWordIn(words, anyCase, s) {
  for (const w of words) {
    const t = String(w).trim()
    if (t === s || (anyCase && fold(t) === fold(s))) return true
  }
  return false
}

// checkAliases validates a stand-in table and returns the cleaned table
// (trimmed, both-empty rows dropped), or null when nothing is left — the
// settings file then carries no redactAliases at all. It throws an Error
// with a user-facing (Chinese) message on the first refusal, in the same
// order novadesk refuses, so the page can show the reason verbatim.
//
// A row whose word is not a masked word is dormant: kept unchecked and
// inert until the word comes back into the list. That is deliberate — the
// word list is also edited on novadesk's Privacy page, and deleting a word
// there must neither block that save nor lose the stand-in picked for it.
export function checkAliases(words, anyCase, inMap) {
  const entries = inMap && typeof inMap === "object" && !Array.isArray(inMap) ? Object.entries(inMap) : []
  if (entries.length > MAX_ALIASES) {
    refuse(`替身词最多 ${MAX_ALIASES} 条，现在有 ${entries.length} 条`)
  }
  const out = {}
  const sources = new Map() // folded word -> word as written
  const standIns = new Map() // folded stand-in -> stand-in as written
  for (const [rawWord, rawAs] of entries) {
    const word = String(rawWord ?? "").trim()
    const as = String(rawAs ?? "").trim()
    if (word === "" && as === "") continue
    if (!isWordIn(words, anyCase, word)) {
      out[word] = as // dormant: kept unchecked, never fires
      continue
    }
    if (word === "" || as === "") {
      refuse(`替身要同时写词和替身：${JSON.stringify(word)} 对 ${JSON.stringify(as)} 不行`)
    }
    if (!standInOK(as)) {
      refuse(`替身 ${JSON.stringify(as)} 不能含引号、反斜杠、空格或控制字符，也不能长成占位符的样子`)
    }
    if (fold(as) === fold(word)) {
      refuse(`「${word}」的替身就是词本身，没有意义`)
    }
    if (isWordIn(words, anyCase, as)) {
      refuse(`替身 ${JSON.stringify(as)} 本身也是个要脱敏的词，会互相顶替`)
    }
    if (sources.has(fold(word))) {
      refuse(`「${sources.get(fold(word))}」和「${word}」只差大小写，不能各写一个替身`)
    }
    sources.set(fold(word), word)
    if (standIns.has(fold(as))) {
      refuse(`「${standIns.get(fold(as))}」和「${as}」是同一个替身，两个词不能共用`)
    }
    standIns.set(fold(as), as)
    out[word] = as
  }
  return Object.keys(out).length === 0 ? null : out
}
