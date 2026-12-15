import { test } from "node:test"
import assert from "node:assert/strict"
import { existsSync, readFileSync } from "node:fs"

const file = (name) => new URL("../" + name, import.meta.url)
const text = (name) => readFileSync(file(name), "utf8")
const pkg = JSON.parse(text("package.json"))
const novadesk = pkg.novadesk

// What novadesk shows of a plugin on its row: the picture, the name and the
// summary come from package.json's novadesk block, and each has a limit past
// which novadesk leaves it out. The limits are novadesk's own: ownIcon, ownName
// and ownSummary in internal/plugin/market.go, MaxIcon and iconExt in
// internal/provider/icon.go.

const onOneLine = (said, most) => {
  const t = said.trim()
  return t !== "" && Buffer.byteLength(t) <= most && !/[\p{Cc}\p{Cf}]/u.test(t)
}

test("the picture is icon.svg, inline, within the 1 MB novadesk keeps", () => {
  const icon = novadesk.icon
  // the two forms novadesk reads: an https address, or a data:image URI of at
  // most 3<<19 characters. Inline is the one that needs no host.
  assert.match(icon, /^data:image\//)
  assert.ok(icon.length <= 3 << 19, "over novadesk's 3<<19 characters")
  const svg = Buffer.from(icon.slice(icon.indexOf(",") + 1), "base64")
  assert.ok(svg.equals(readFileSync(file("icon.svg"))), "not icon.svg: run npm run icon")
  assert.ok(svg.length <= 1 << 20, "over novadesk's 1 MB")
  // novadesk names a picture .svg when "<svg" is in its first kilobyte
  assert.match(svg.subarray(0, 1024).toString("latin1").toLowerCase(), /<svg/)
})

test("the picture stands on its own where novadesk draws it: as an image, in a rounded tile", () => {
  const svg = text("icon.svg")
  // an image can run no script, and fetches nothing a network may block
  assert.doesNotMatch(svg, /<script|<foreignObject|<style|\bon[a-z]+=|href="(?!#)|url\((?!#)|javascript:/i)
  // currentColor has no colour of its own in an image: it would come out black
  assert.doesNotMatch(svg, /currentColor/)
})

// The ground novadesk draws a plugin's picture on is --pill, in its light and
// its dark theme. novadesk redraws a one-colour picture in the text's colour
// and draws every other as it is, so each colour has to stand on both.
const PILL = { light: "#f1f1f4", dark: "#2d2d33" }
const luminance = (hex) =>
  [1, 3, 5]
    .map((at) => parseInt(hex.slice(at, at + 2), 16) / 255)
    .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
    .reduce((l, v, i) => l + v * [0.2126, 0.7152, 0.0722][i], 0)
const contrast = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

test("every colour of the picture stands out on the light and the dark tile alike", () => {
  const colours = new Set(text("icon.svg").toLowerCase().match(/#[0-9a-f]{6}\b/g))
  assert.ok(colours.size > 0, "icon.svg names no colour")
  for (const colour of colours) {
    for (const [theme, ground] of Object.entries(PILL)) {
      assert.ok(contrast(colour, ground) >= 3, `${colour} on the ${theme} tile: ${contrast(colour, ground).toFixed(2)}`)
    }
  }
})

test("the name and the summary are one line each, within novadesk's limits", () => {
  assert.ok(onOneLine(novadesk.name, 80), "novadesk.name")
  assert.ok(novadesk.summary && typeof novadesk.summary === "object", "novadesk.summary")
  for (const [lang, said] of Object.entries(novadesk.summary)) {
    assert.ok(onOneLine(lang, 12), `summary.${lang}: the language code`)
    assert.ok(onOneLine(said, 300), `summary.${lang}`)
  }
})

test("the middleware and every file the package ships are there", () => {
  assert.equal(novadesk.middleware, "./hindsight-tools.middleware.js")
  assert.ok(pkg.files.includes(novadesk.middleware.slice(2)), "the middleware is not in files")
  for (const name of pkg.files) assert.ok(existsSync(file(name)), `files names ${name}, which isn't there`)
})

// novadesk shows a reader in Chinese README.zh-CN.md and everyone else
// README.md, so the two have to say the same things: the same headings, and
// the same code, which is the commands.
const headings = (readme) => readme.match(/^## .+$/gm)?.length ?? 0
const fenced = (readme) => {
  const blocks = []
  let open = null
  for (const line of readme.split("\n")) {
    const mark = line.match(/^\s*(`{3,}|~{3,})(.*)$/)
    if (!open) {
      if (mark) open = { fence: mark[1], lang: mark[2].trim(), lines: [] }
      continue
    }
    if (mark && line.trimStart().startsWith(open.fence[0].repeat(open.fence.length))) {
      blocks.push([open.lang, open.lines.map((l) => l.trimStart()).join("\n")])
      open = null
      continue
    }
    open.lines.push(line)
  }
  return blocks
}

test("both READMEs say the same things", () => {
  const en = text("README.md")
  const zh = text("README.zh-CN.md")
  assert.equal(headings(zh), headings(en), "README.zh-CN.md has another number of ## headings")
  assert.deepEqual(fenced(zh), fenced(en), "the code blocks differ")
})

test("a README is one a plugin's page can show: no picture, and within the 200 KB it reads", () => {
  // the page shows text, links, code, tables and lists; it drops pictures
  for (const name of ["README.md", "README.zh-CN.md"]) {
    const readme = text(name)
    assert.ok(Buffer.byteLength(readme) <= 200 << 10, `${name} is over 200 KB`)
    assert.doesNotMatch(readme, /!\[[^\]]*\]\(/, `${name} has a picture in it`)
  }
})
