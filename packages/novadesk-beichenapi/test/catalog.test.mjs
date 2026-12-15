import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import test from "node:test"
import { CATALOG } from "../models.catalog.mjs"

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..")

test("the committed catalogue is exactly what the saved reply generates", () => {
  // --check exits non-zero when models.catalog.mjs is not what the script makes
  // of test/fixtures/channels.json: the table is generated, never hand-edited.
  execFileSync(process.execPath, ["scripts/sync-catalog.mjs", "--file", "test/fixtures/channels.json", "--check"], {
    cwd: ROOT,
    stdio: "pipe",
  })
})

test("the catalogue carries what the station's channels page says", () => {
  assert.equal(CATALOG["gpt-image-2"].makes, "image")
  assert.equal(CATALOG["gpt-image-2"].platform, "openai")
  assert.equal(CATALOG["claude-opus-5-5"].makes, "text")
  assert.deepEqual(CATALOG["gemini-4-argon"].in, ["image", "pdf", "audio"])
  assert.deepEqual(CATALOG["claude-opus-5-5"].in, ["image", "pdf"])
  // deepseek-v4, glm-5 and kimi-k3 read images: proven live against the
  // station, recorded per model family
  assert.deepEqual(CATALOG["deepseek-v4-pro"].in, ["image"])
  assert.deepEqual(CATALOG["deepseek-v4.1-flash"].in, ["image"])
  assert.deepEqual(CATALOG["glm-5.3"].in, ["image"])
  assert.deepEqual(CATALOG["glm-5.3-flash"].in, ["image"])
  assert.deepEqual(CATALOG["kimi-k3"].in, ["image"])
  assert.deepEqual(CATALOG["kimi-k3.1-pro"].in, ["image"])
  // nobody has proven minimax's m3.1 flash reads images: it keeps saying nothing
  assert.deepEqual(CATALOG["minimax-m3.1-flash"].in, [])
  assert.equal(CATALOG["grok-4.7"].platform, "grok")
  // The key is the id lower-cased for lookup; the entry keeps the station's
  // own spelling, which is GTA6 — a name its owner chose, not a mistake.
  assert.equal(CATALOG["gta6"].id, "GTA6")
  assert.equal(CATALOG["gta6"].channel, "OpenAI")
})

test("a model the station serves on two channels keeps the first listing", () => {
  assert.equal(CATALOG["deepseek-v4-pro"].channel, "GM1-DS/Minimax")
})

test("a channel's own name says what its per-token models make", () => {
  // A station that bills a video channel's models per token says nothing about
  // the kind in the pricing; the channel's own name does, and that is kept.
  const reply = {
    code: 0,
    data: [{
      name: "视频专线",
      description: "视频生成渠道",
      platforms: [{
        platform: "openai",
        groups: [{ name: "视频专用分组" }],
        supported_models: [{ name: "veo-x", pricing: { billing_mode: "token" } }],
      }],
    }],
  }
  const dir = mkdtempSync(join(tmpdir(), "catalog-"))
  try {
    const input = join(dir, "reply.json")
    const out = join(dir, "catalog.mjs")
    writeFileSync(input, JSON.stringify(reply))
    execFileSync(process.execPath, ["scripts/sync-catalog.mjs", "--file", input, "--out", out], { cwd: ROOT, stdio: "pipe" })
    const written = readFileSync(out, "utf8")
    assert.match(written, /"veo-x":[\s\S]*makes: "text"/)
    assert.match(written, /"veo-x":[\s\S]*hint: "video"/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("a channel that names both kinds gives its models no hint", () => {
  const reply = {
    code: 0,
    data: [{
      name: "生图生视频渠道",
      platforms: [{
        platform: "openai",
        groups: [{ name: "混合分组" }],
        supported_models: [{ name: "mixed-x", pricing: { billing_mode: "token" } }],
      }],
    }],
  }
  const dir = mkdtempSync(join(tmpdir(), "catalog-"))
  try {
    const input = join(dir, "reply.json")
    const out = join(dir, "catalog.mjs")
    writeFileSync(input, JSON.stringify(reply))
    execFileSync(process.execPath, ["scripts/sync-catalog.mjs", "--file", input, "--out", out], { cwd: ROOT, stdio: "pipe" })
    assert.doesNotMatch(readFileSync(out, "utf8"), /hint:/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
