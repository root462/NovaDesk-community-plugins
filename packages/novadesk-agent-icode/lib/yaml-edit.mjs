// Minimal editor for iCode's block-style settings.yaml: reads, updates and
// removes one scalar at a key path while keeping every other line intact.
function indentOf(line) {
  return line.length - line.trimStart().length
}

function eolOf(text) {
  return /\r\n/.test(text) ? "\r\n" : "\n"
}

function splitScalarComment(valuePart) {
  let quote = null
  for (let i = 0; i < valuePart.length; i++) {
    const ch = valuePart[i]
    if (quote) {
      if (quote === "'") {
        if (ch === "'") {
          if (valuePart[i + 1] === "'") {
            i++
            continue
          }
          quote = null
        }
      } else if (ch === "\\") {
        i++
      } else if (ch === '"') {
        quote = null
      }
      continue
    }
    if (ch === "'" || ch === '"') quote = ch
    else if (ch === "#" && (i === 0 || /\s/.test(valuePart[i - 1]))) {
      return { raw: valuePart.slice(0, i).trim(), comment: valuePart.slice(i).trimEnd() }
    }
  }
  return { raw: valuePart.trim(), comment: "" }
}

// Parses one mapping line, or returns null for blanks, comments, sequences
// and lines that are not a mapping key.
function parseKeyLine(line) {
  const indent = indentOf(line)
  const s = line.slice(indent)
  if (!s || s.startsWith("#") || s.startsWith("- ") || s === "-") return null
  if (s.startsWith("---") || s.startsWith("...")) return null
  let key
  let keyText
  let colonTail
  if (s[0] === "'" || s[0] === '"') {
    const q = s[0]
    let i = 1
    let closed = -1
    while (i < s.length) {
      if (q === "'") {
        if (s[i] === "'") {
          if (s[i + 1] === "'") {
            i += 2
            continue
          }
          closed = i
          break
        }
      } else if (s[i] === "\\") {
        i++
      } else if (s[i] === '"') {
        closed = i
        break
      }
      i++
    }
    if (closed < 0) return null
    keyText = s.slice(0, closed + 1)
    try {
      key = q === "'" ? keyText.slice(1, -1).replace(/''/g, "'") : JSON.parse(keyText)
    } catch {
      return null
    }
    const m = /^\s*:/.exec(s.slice(closed + 1))
    if (!m) return null
    colonTail = s.slice(closed + 1 + m[0].length)
  } else {
    const ci = s.indexOf(":")
    if (ci <= 0) return null
    keyText = s.slice(0, ci).trimEnd()
    key = keyText
    if (!key) return null
    colonTail = s.slice(ci + 1)
  }
  const { raw, comment } = splitScalarComment(colonTail)
  return { indent, key, keyText, raw, comment }
}

function locate(lines, pathKeys) {
  const stack = []
  for (let i = 0; i < lines.length; i++) {
    const parsed = parseKeyLine(lines[i])
    if (!parsed) continue
    while (stack.length && stack[stack.length - 1].indent >= parsed.indent) stack.pop()
    let match = stack.length + 1 === pathKeys.length
    if (match) {
      for (let j = 0; j < stack.length; j++) {
        if (stack[j].key !== pathKeys[j]) {
          match = false
          break
        }
      }
      if (match && parsed.key !== pathKeys[pathKeys.length - 1]) match = false
    }
    if (match) return { index: i, ...parsed }
    if (parsed.raw === "") stack.push({ indent: parsed.indent, key: parsed.key })
  }
  return null
}

function splitLines(text) {
  const hadTrailing = text.endsWith("\n")
  const lines = text.split(/\r?\n/)
  if (hadTrailing) lines.pop()
  return { lines, eol: eolOf(text), hadTrailing }
}

function joinLines(lines, eol, hadTrailing) {
  const body = lines.join(eol)
  if (!body) return ""
  return hadTrailing ? body + eol : body
}

export function unquoteScalar(raw) {
  const s = String(raw ?? "").trim()
  if (s.length >= 2 && s[0] === "'" && s[s.length - 1] === "'") {
    return s.slice(1, -1).replace(/''/g, "'")
  }
  if (s.length >= 2 && s[0] === '"' && s[s.length - 1] === '"') {
    try {
      return JSON.parse(s)
    } catch {
      return s.slice(1, -1)
    }
  }
  if (s === "" || s === "~" || s === "null" || s === "Null" || s === "NULL") return ""
  return s
}

export function getScalar(text, pathKeys) {
  const { lines } = splitLines(text ?? "")
  const loc = locate(lines, pathKeys)
  if (!loc || loc.raw === "") return { found: false, raw: "", comment: "", value: null }
  return { found: true, raw: loc.raw, comment: loc.comment, value: unquoteScalar(loc.raw) }
}

// Updates an existing scalar, keeping its trailing comment unless opts.comment
// is given ("" removes it).
export function setScalar(text, pathKeys, scalarText, opts = {}) {
  const { lines, eol, hadTrailing } = splitLines(text ?? "")
  const loc = locate(lines, pathKeys)
  if (!loc || loc.raw === "") throw new Error(`settings.yaml: "${pathKeys.join(".")}" is not a scalar`)
  const comment = "comment" in opts ? opts.comment : loc.comment
  lines[loc.index] = " ".repeat(loc.indent) + loc.keyText + ": " + scalarText + (comment ? " " + comment : "")
  return joinLines(lines, eol, hadTrailing || lines.length > 0)
}

function blockHasChildren(lines, headerIndex, headerIndent) {
  for (let j = headerIndex + 1; j < lines.length; j++) {
    const line = lines[j]
    if (!line.trim() || /^\s*#/.test(line)) continue
    return indentOf(line) > headerIndent
  }
  return false
}

// Removes the scalar at pathKeys and prunes parent blocks left empty.
export function removeScalar(text, pathKeys) {
  const { lines, eol, hadTrailing } = splitLines(text ?? "")
  const loc = locate(lines, pathKeys)
  if (!loc) return text
  lines.splice(loc.index, 1)
  for (let depth = pathKeys.length - 1; depth >= 1; depth--) {
    const header = locate(lines, pathKeys.slice(0, depth))
    if (!header || header.raw !== "") break
    if (blockHasChildren(lines, header.index, header.indent)) break
    lines.splice(header.index, 1)
  }
  return joinLines(lines, eol, hadTrailing)
}
