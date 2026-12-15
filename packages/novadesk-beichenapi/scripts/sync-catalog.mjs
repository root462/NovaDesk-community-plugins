#!/usr/bin/env node
// sync-catalog.mjs builds the plugin's model catalogue from the relay's own
// channels reply: GET /api/v1/channels/available on a Beichen API station.
//
// That reply is the authority for what a model is: it lists every channel, the
// groups it serves and, per platform, the models it supports with their
// pricing. "billing_mode": "image" is a model the station bills per image, and
// every other mode is one it bills per token — a chat model. No model id is
// written by hand anywhere: this script derives the whole table, so a model the
// station adds or drops reaches the plugin on the next run.
//
// What the reply does not say is what a model takes in (images, PDFs, audio):
// a per-model price of null there means "not priced apart", not "cannot". That
// is a vendor's own ability, so it is kept per channel below — one line per
// channel the station serves, never per model. A channel this script does not
// know is reported, and its models get no input abilities rather than a guess.
//
// Run it with no arguments for a wizard, or non-interactively:
//   node scripts/sync-catalog.mjs --auth "eyJ..."      fetch and write
//     (the token alone is enough; "Bearer " is added when missing)
//   node scripts/sync-catalog.mjs --file channels.json   from a saved reply
//   cat channels.json | node scripts/sync-catalog.mjs    from a pipe
//   node scripts/sync-catalog.mjs --file reply.json --check   verify only
// --url overrides the endpoint, --out the file written.

import { existsSync } from "node:fs"
import { readFile, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { createInterface } from "node:readline/promises"

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..")
const OUT_DEFAULT = join(ROOT, "models.catalog.mjs")
const DEFAULT_URL = "https://api.beichenapi.com/api/v1/channels/available"

// CHANNEL_INPUT is what each channel's models take in, by the channel's own
// name in the reply. A vendor's abilities are the vendor's, not the model's
// name's: Claude reads images and PDFs, Gemini those and audio, xAI images
// alone, and the domestic channels serve text only.
const CHANNEL_INPUT = {
  CC: ["image", "pdf"],
  Gemini: ["image", "pdf", "audio"],
  Grok: ["image"],
  OpenAI: ["image"],
  "生图": ["image"],
  "GM1-DS/Minimax": [],
  "GM2-Kimi/GLM": [],
}

// MODEL_INPUT is what a model itself takes in, for the channels whose answer
// is not the whole story. A domestic channel serves text-only and seeing
// models side by side, so "the channel takes nothing" is wrong for the ones
// that do see. Proven against the station: deepseek-v4 reads a 1024px image
// and answers about it (checked 2026-11-28), where deepseek-v3 and r1 do not.
const MODEL_INPUT = [
  // proven live 2026-11-28: each answered "红色" about a 1024px image
  [/^deepseek-v(?:4|5)/, ["image"]],
  [/^glm-5/, ["image"]],
  [/^kimi-k3/, ["image"]],
]

// KIND_WORDS are what a channel or a group names itself: a channel called
// 生图, or a group called "[生图专用]GPTimage2.6", serves models that make
// images; one named for video serves video. The station writes these names
// itself, so they are its own statement about the channel's purpose — the
// billing mode answers per model where it says so, and this answers for a
// channel whose models are billed per token all the same.
const KIND_WORDS = [
  ["image", ["生图", "图像", "绘图", "画图", "image", "draw"]],
  ["video", ["视频", "影片", "video", "t2v", "i2v"]],
]

function argOf(argv, name) {
  const at = argv.indexOf(`--${name}`)
  return at >= 0 ? argv[at + 1] : undefined
}

// hintOf is the kind a channel's own names point at, when they point at
// exactly one: a channel that says it does both leaves every model to its own
// billing mode rather than guessing which of the two it is.
function hintOf(text) {
  const found = KIND_WORDS.filter(([, words]) => words.some((w) => text.includes(w))).map(([kind]) => kind)
  return found.length === 1 ? found[0] : undefined
}

// channelsOf accepts the reply whole ({code, message, data}) or its data array.
function channelsOf(parsed) {
  const data = Array.isArray(parsed) ? parsed : parsed?.data
  if (!Array.isArray(data)) throw new Error("not a channels reply: no data array")
  return data
}

function buildCatalog(channels) {
  const out = new Map()
  const unknown = new Map()
  for (const channel of channels) {
    const name = typeof channel?.name === "string" ? channel.name : ""
    const inputs = CHANNEL_INPUT[name]
    if (!inputs) unknown.set(name, unknown.get(name) ?? [])
    for (const section of Array.isArray(channel?.platforms) ? channel.platforms : []) {
      const platform = typeof section?.platform === "string" ? section.platform : ""
      const groups = Array.isArray(section?.groups) ? section.groups : []
      const named = [name, channel?.description ?? "", ...groups.map((g) => `${g?.name ?? ""} ${g?.description ?? ""}`)].join(" ")
      const hint = hintOf(named)
      for (const model of Array.isArray(section?.supported_models) ? section.supported_models : []) {
        const id = typeof model?.name === "string" ? model.name.trim() : ""
        if (!id) continue
        if (!inputs) unknown.get(name)?.push(id)
        const mode = String(model?.pricing?.billing_mode ?? "token").toLowerCase()
        const kind = mode === "image" ? "image" : mode === "video" ? "video" : "text"
        const key = id.toLowerCase()
        const had = out.get(key)
        // A station serving one model on two channels: the first it lists says
        // what it makes; a disagreement is worth telling the maintainer about.
        if (had) {
          if (had.kind !== kind) console.error(`conflict: ${id} is ${had.kind} on ${had.channel} and ${kind} on ${name}`)
          continue
        }
        const extra = MODEL_INPUT.find(([re]) => re.test(key))?.[1] ?? []
        const takes = [...new Set([...(inputs ?? []), ...extra])]
        out.set(key, { id, channel: name, platform, kind, in: takes, hint })
      }
    }
  }
  return { entries: out, unknown }
}

function render(entries) {
  // stable order: by channel, then by id, compared by code unit so the file
  // doesn't move with the machine's locale
  const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0)
  const lines = [...entries.values()].sort((a, b) => cmp(a.channel, b.channel) || cmp(a.id, b.id))
  const body = lines.map((e) => {
    const takes = e.in.length ? `in: [${e.in.map((k) => JSON.stringify(k)).join(", ")}]` : "in: []"
    const hint = e.hint && e.kind === "text" ? `, hint: ${JSON.stringify(e.hint)}` : ""
    // The key is the id lower-cased so a lookup never depends on case, and
    // "id" keeps the station's own spelling exactly as it wrote it: the
    // catalogue records what the station says, it never renames a model.
    return `  ${(JSON.stringify(e.id.toLowerCase()) + ":").padEnd(26)} { id: ${JSON.stringify(e.id)}, channel: ${JSON.stringify(e.channel)}, platform: ${JSON.stringify(e.platform)}, makes: ${JSON.stringify(e.kind)}, ${takes}${hint} },`
  })
  return `// Generated by scripts/sync-catalog.mjs — do not edit by hand.
// Source: a saved channels reply from the station's channels page.
// "makes" is the station's own billing mode (image → makes images, video →
// makes videos, token → a chat model); "in" is the channel's vendor abilities;
// "hint" is the purpose a channel names itself.
// Regenerate after the station's channels change:
//   node scripts/sync-catalog.mjs          (a wizard: no arguments needed)
export const CATALOG = {
${body.join("\n")}
}
`
}

function parseReply(text) {
  let parsed
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new Error("the reply is not JSON")
  }
  const { entries, unknown } = buildCatalog(channelsOf(parsed))
  if (!entries.size) throw new Error("the reply lists no models")
  return { entries, unknown }
}

async function currentCatalog(out) {
  try {
    const mod = await import(`${pathToFileURL(out).href}?t=${Date.now()}`)
    return mod.CATALOG ?? {}
  } catch {
    return {}
  }
}

// diffOf says what a regenerated catalogue changes against the committed one.
function diffOf(before, entries) {
  const added = []
  const removed = []
  const changed = []
  // Only what is written counts: a hint is rendered for a per-token model
  // alone, so an identical entry with a hint that never reaches the file is
  // not a change.
  const shape = (e) => [e.makes, e.makes === "text" ? e.hint ?? null : null, e.in ?? [], e.channel, e.platform].map((v) => JSON.stringify(v)).join("|")
  for (const [key, entry] of entries) {
    const had = before[key]
    if (!had) {
      added.push(entry.id)
      continue
    }
    const now = { makes: entry.kind, hint: entry.hint, in: entry.in, channel: entry.channel, platform: entry.platform }
    if (shape(now) !== shape(had)) changed.push(`${entry.id}（${had.makes} → ${entry.kind}）`)
  }
  for (const [key, had] of Object.entries(before)) if (!entries.has(key)) removed.push(had.id ?? key)
  return { added, removed, changed }
}

function describe(entries, unknown) {
  const byChannel = new Map()
  const kinds = new Map()
  for (const e of entries.values()) {
    byChannel.set(e.channel, (byChannel.get(e.channel) ?? 0) + 1)
    kinds.set(e.kind, (kinds.get(e.kind) ?? 0) + 1)
  }
  console.log(`  共 ${entries.size} 个模型：${[...kinds].map(([k, n]) => `${k} ${n}`).join("，")}`)
  for (const [channel, n] of byChannel) console.log(`    ${channel}：${n}`)
  if (unknown.size) {
    console.error("  未知渠道（其模型没有输入能力，请在 CHANNEL_INPUT 补一行）：")
    for (const [name, ids] of unknown) console.error(`    ${JSON.stringify(name)}：${ids.length} 个`)
  }
}

function sayDiff(diff) {
  const total = diff.added.length + diff.removed.length + diff.changed.length
  if (!total) {
    console.log("  与当前目录一致，无变化")
    return
  }
  if (diff.added.length) console.log(`  新增 ${diff.added.length}：${diff.added.join("、")}`)
  if (diff.removed.length) console.log(`  移除 ${diff.removed.length}：${diff.removed.join("、")}`)
  if (diff.changed.length) console.log(`  变更 ${diff.changed.length}：${diff.changed.join("、")}`)
}

async function readAllStdin() {
  const chunks = []
  for await (const chunk of process.stdin) chunks.push(chunk)
  return Buffer.concat(chunks).toString("utf8")
}

async function fetchReply(auth, url) {
  // The token alone is enough: a panel's Authorization header is "Bearer <jwt>",
  // and pasting just the jwt is what people copy out of DevTools.
  const header = /^bearer\s/i.test(auth.trim()) ? auth.trim() : `Bearer ${auth.trim()}`
  const res = await fetch(url, { headers: { accept: "application/json", authorization: header } })
  if (!res.ok) throw new Error(`${url} answered HTTP ${res.status}`)
  return res.text()
}

async function finish(text, out, checkOnly) {
  const { entries, unknown } = parseReply(text)
  const next = render(entries)
  const before = await currentCatalog(out)
  describe(entries, unknown)
  sayDiff(diffOf(before, entries))
  if (!checkOnly) {
    await writeFile(out, next)
    console.log(`  已写入 ${out}`)
  }
  return { entries, next }
}

async function wizard(out) {
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  // Lines are taken from the async iterator rather than rl.question: a piped
  // reply delivers its lines at once, and question() only listens for the next
  // one, so a line that arrives before the question is asked is lost. An
  // iterator pauses the input between reads, so nothing is dropped.
  const lines = rl[Symbol.asyncIterator]()
  const ask = async (prompt) => {
    process.stdout.write(prompt)
    const { value, done } = await lines.next()
    if (done) throw new Error("输入已结束")
    return String(value)
  }
  try {
    console.log("北辰 API → 模型目录生成\n")
    console.log("  1  面板 token（自动请求接口）")
    console.log("  2  接口返回的 JSON 文件")
    console.log("  3  直接粘贴 JSON")
    const choice = (await ask("\n选择 [1]： ")).trim() || "1"
    let text
    if (choice === "2") {
      text = await readFile((await ask("文件路径： ")).trim(), "utf8")
    } else if (choice === "3") {
      console.log("粘贴 JSON，完成后单独一行输入 . 结束：")
      const pasted = []
      while (true) {
        const line = await ask("")
        if (line.trim() === ".") break
        pasted.push(line)
      }
      text = pasted.join("\n")
    } else {
      const token = (await ask("粘贴 token（eyJ… 或完整 Bearer）： ")).trim()
      const url = (await ask(`接口地址 [${DEFAULT_URL}]： `)).trim() || DEFAULT_URL
      console.log("请求中…")
      text = await fetchReply(token, url)
    }
    const { entries, unknown } = parseReply(text)
    console.log("")
    describe(entries, unknown)
    const diff = diffOf(await currentCatalog(out), entries)
    sayDiff(diff)
    if (!diff.added.length && !diff.removed.length && !diff.changed.length) {
      const again = (await ask("目录已是最新，仍要写入？[y/N] ")).trim().toLowerCase()
      if (again !== "y" && again !== "yes") {
        console.log("未写入")
        return
      }
    }
    const answer = (await ask(`写入 ${out}？[Y/n] `)).trim().toLowerCase()
    if (answer === "n" || answer === "no") {
      console.log("未写入")
      return
    }
    await writeFile(out, render(entries))
    console.log("已写入。提交前跑 npm test 确认目录与样本一致。")
  } finally {
    rl.close()
  }
}

const argv = process.argv.slice(2)
const out = argOf(argv, "out") ?? OUT_DEFAULT

try {
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log("用法：")
    console.log("  node scripts/sync-catalog.mjs                交互向导（无参数）")
    console.log("  node scripts/sync-catalog.mjs --auth eyJ...  直接请求接口并写入")
    console.log("  node scripts/sync-catalog.mjs --file r.json  用保存的返回值写入")
    console.log("  cat r.json | node scripts/sync-catalog.mjs   从标准输入读返回值")
    console.log("  node scripts/sync-catalog.mjs --wizard     强制交互向导（管道也能用）")
    console.log("  ... --check  只校验不写入   ... --out <path> 写到别处")
  } else if (argv.includes("--check")) {
    const file = argOf(argv, "file")
    const text = file ? await readFile(file, "utf8") : await readAllStdin()
    const { next } = await finish(text, out, true)
    let current = ""
    try {
      current = await readFile(out, "utf8")
    } catch {}
    if (current !== next) {
      console.error("models.catalog.mjs 与返回值不一致：不带 --check 再跑一次")
      process.exitCode = 1
    } else {
      console.log("  models.catalog.mjs 与返回值一致")
    }
  } else if (argv.includes("--wizard") || !argv.length) {
    // No arguments: a terminal gets the wizard, a pipe gets read as a reply.
    if (argv.includes("--wizard") || process.stdin.isTTY) await wizard(out)
    else await finish(await readAllStdin(), out, false)
  } else {
    const file = argOf(argv, "file")
    const auth = argOf(argv, "auth")
    const text = file
      ? await readFile(file, "utf8")
      : auth
        ? await fetchReply(auth, argOf(argv, "url") ?? DEFAULT_URL)
        : await readAllStdin()
    await finish(text, out, false)
  }
} catch (e) {
  console.error(`失败：${e?.message ?? e}`)
  process.exitCode = 1
}
