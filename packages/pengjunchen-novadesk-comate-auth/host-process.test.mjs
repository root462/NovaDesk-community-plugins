import assert from "node:assert/strict"
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { pathToFileURL } from "node:url"
import test from "node:test"

test("neighbouring hosts are ignored unless the caller explicitly opts in", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "comate-host-opt-in-"))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const helper = join(root, "plugins/packages/comate/host-process.mjs")
  const adjacent = join(root, "novadesk/internal/plugin/host.js")
  const nested = join(root, "plugins/internal/plugin/host.js")
  for (const path of [helper, adjacent, nested]) mkdirSync(dirname(path), { recursive: true })
  copyFileSync(new URL("./host-process.mjs", import.meta.url), helper)
  for (const path of [adjacent, nested]) writeFileSync(path, 'throw new Error("must not execute")')
  const { findNovaDeskHost } = await import(pathToFileURL(helper).href)
  assert.equal(findNovaDeskHost({}), "")
  assert.equal(findNovaDeskHost({ NOVADESK_BUN: process.execPath }), "")
  assert.equal(findNovaDeskHost({ NOVADESK_HOST: join(root, "missing.js") }), "")
  assert.equal(findNovaDeskHost({ NOVADESK_HOST: adjacent }), adjacent)
  assert.equal(findNovaDeskHost({ NOVADESK_CHECKOUT: join(root, "novadesk") }), adjacent)
  assert.equal(findNovaDeskHost({ NOVADESK_HOST: nested, NOVADESK_CHECKOUT: join(root, "novadesk") }), nested)
})
