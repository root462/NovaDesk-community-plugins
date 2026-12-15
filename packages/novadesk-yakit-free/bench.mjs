#!/usr/bin/env bun
// yakit free 模型稳定性 / 并发测试。
//
// 直接走插件真实的 loader/fetch（含 TOTP + 代理池轮换），所以测到的就是线上路径。
//
//   bun bench.mjs                         # 9 个模型 × 6 次，并发 12
//   bun bench.mjs --per-model 10 --concurrency 16
//   bun bench.mjs --models memfit-light-free,memfit-blade-free
//   bun bench.mjs --rounds 2 --gap 30     # 两轮，中间歇 30s
//   bun bench.mjs --stream                # 额外逐个验证流式（SSE）
//
// 退出码：全部成功 0，有任何失败 1。
import { YakitFree } from "./index.mjs"
import { MODELS } from "./lib/models.mjs"

const argv = process.argv.slice(2)
const argOf = (name, fallback) => {
  const i = argv.indexOf(`--${name}`)
  if (i < 0) return fallback
  const v = argv[i + 1]
  return v && !v.startsWith("--") ? v : true
}
const num = (v, fallback) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : fallback)
const perModel = num(argOf("per-model", 6), 6)
const concurrency = num(argOf("concurrency", 12), 12)
const rounds = num(argOf("rounds", 1), 1)
const gapSec = Math.max(0, Number(argOf("gap", 20)) || 0)
const modelsFlag = argOf("models", "")
const only = (typeof modelsFlag === "string" ? modelsFlag : "").split(",").map((s) => s.trim()).filter(Boolean)
const asJson = argv.includes("--json")
const withStream = argv.includes("--stream")

const models = MODELS.filter((m) => !only.length || only.includes(m.id)).map((m) => m.id)
if (!models.length) {
  console.error("没有匹配的模型")
  process.exit(2)
}

const pct = (arr, p) => {
  if (!arr.length) return 0
  const a = [...arr].sort((x, y) => x - y)
  return a[Math.min(a.length - 1, Math.floor((a.length - 1) * p))]
}

const plugin = await YakitFree()
const opts = await plugin.auth.loader(async () => null)

async function one(model) {
  const t0 = performance.now()
  try {
    const res = await opts.fetch(opts.baseURL + "/chat/completions", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        model,
        messages: [{ role: "user", content: "Reply with exactly: ok" }],
        max_tokens: 8,
        stream: false,
      }),
    })
    const text = await res.text()
    let ok = false
    let err = ""
    try {
      const j = JSON.parse(text)
      ok = Array.isArray(j?.choices)
      if (!ok) err = j?.error?.code || j?.error?.type || j?.error?.message || ""
    } catch {
      err = "invalid json"
    }
    return { model, status: res.status, ok, ms: performance.now() - t0, err: ok ? "" : String(err).slice(0, 90) }
  } catch (e) {
    return { model, status: 0, ok: false, ms: performance.now() - t0, err: String(e?.message ?? e).slice(0, 90) }
  }
}

async function runRound(round) {
  const queue = []
  for (const m of models) for (let i = 0; i < perModel; i++) queue.push(m)
  const out = []
  const workers = Array.from({ length: Math.min(concurrency, queue.length) }, async () => {
    while (queue.length) out.push(await one(queue.shift()))
  })
  await Promise.all(workers)

  const by = new Map(models.map((m) => [m, []]))
  for (const r of out) by.get(r.model)?.push(r)

  const rows = []
  for (const m of models) {
    const rs = by.get(m) || []
    const ok = rs.filter((r) => r.ok)
    const errors = {}
    for (const r of rs) if (!r.ok) errors[r.err || `HTTP ${r.status}`] = (errors[r.err || `HTTP ${r.status}`] || 0) + 1
    rows.push({
      model: m,
      total: rs.length,
      ok: ok.length,
      p50: Math.round(pct(ok.map((r) => r.ms), 0.5)),
      p95: Math.round(pct(ok.map((r) => r.ms), 0.95)),
      errors,
    })
  }
  if (asJson) {
    console.log(JSON.stringify({ round, concurrency, perModel, rows }))
  } else {
    console.log(`\n第 ${round} 轮 · 并发 ${concurrency} · 每模型 ${perModel} 次`)
    console.log("模型".padEnd(38) + "成功".padEnd(10) + "p50".padEnd(9) + "p95".padEnd(9) + "错误")
    for (const r of rows) {
      const err = Object.entries(r.errors).map(([k, v]) => `${k}×${v}`).join("; ")
      console.log(r.model.padEnd(38) + `${r.ok}/${r.total}`.padEnd(10) + `${r.p50}ms`.padEnd(9) + `${r.p95}ms`.padEnd(9) + err)
    }
    const total = rows.reduce((s, r) => s + r.total, 0)
    const ok = rows.reduce((s, r) => s + r.ok, 0)
    console.log(`本轮：${ok}/${total} = ${((ok / total) * 100).toFixed(1)}%`)
  }
  return rows
}

// ---- 流式检查（SSE） ----
async function streamOne(model) {
  const t0 = performance.now()
  try {
    const res = await opts.fetch(opts.baseURL + "/chat/completions", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "text/event-stream" },
      body: JSON.stringify({
        model,
        messages: [{ role: "user", content: "Count 1 to 3" }],
        max_tokens: 24,
        stream: true,
        stream_options: { include_usage: true },
      }),
    })
    if (res.status !== 200) return { model, ok: false, ms: performance.now() - t0, err: `HTTP ${res.status}` }
    const reader = res.body.getReader()
    const dec = new TextDecoder()
    let buf = ""
    let chunks = 0
    let done = false
    const deadline = Date.now() + 45_000
    while (Date.now() < deadline && !done && chunks < 3) {
      const { done: finished, value } = await reader.read()
      if (finished) break
      buf += dec.decode(value, { stream: true })
      let idx
      while ((idx = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, idx).trim()
        buf = buf.slice(idx + 1)
        if (!line.startsWith("data:")) continue
        const data = line.slice(5).trim()
        if (data === "[DONE]") {
          done = true
          break
        }
        try {
          const j = JSON.parse(data)
          if (Array.isArray(j?.choices)) chunks += 1
        } catch {
          /* 非 JSON 的注释行忽略 */
        }
        if (chunks >= 3) break
      }
    }
    try {
      await reader.cancel()
    } catch {}
    return { model, ok: chunks > 0, ms: performance.now() - t0, chunks, done, err: chunks > 0 ? "" : "no SSE chunk" }
  } catch (e) {
    return { model, ok: false, ms: performance.now() - t0, err: String(e?.message ?? e).slice(0, 90) }
  }
}

let totalFail = 0
let totalReq = 0
for (let i = 1; i <= rounds; i++) {
  const rows = await runRound(i)
  totalFail += rows.reduce((s, r) => s + (r.total - r.ok), 0)
  totalReq += rows.reduce((s, r) => s + r.total, 0)
  if (i < rounds && gapSec) {
    if (!asJson) console.log(`\n歇 ${gapSec}s…`)
    await new Promise((r) => setTimeout(r, gapSec * 1000))
  }
}

if (withStream) {
  if (!asJson) console.log("\n流式检查（SSE）")
  const results = []
  let queue = models.slice()
  const workers = Array.from({ length: Math.min(4, queue.length) }, async () => {
    while (queue.length) results.push(await streamOne(queue.shift()))
  })
  await Promise.all(workers)
  results.sort((a, b) => models.indexOf(a.model) - models.indexOf(b.model))
  for (const r of results) {
    totalReq += 1
    if (!r.ok) totalFail += 1
    if (!asJson) console.log(`${r.model.padEnd(38)} ${r.ok ? `ok ${r.chunks} chunks` : "FAIL " + r.err}  ${Math.round(r.ms)}ms`)
  }
}

if (!asJson) {
  console.log(`\n合计：${totalReq - totalFail}/${totalReq} 成功；失败 ${totalFail}。`)
}
process.exit(totalFail === 0 ? 0 : 1)