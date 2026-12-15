// 汉宫控制台 v3 —— 三选项卡（供应商 / Agent / 设置），零依赖、零网络、零存储。
//
// 桥接 API（novadesk 宿主注入的 _novadesk/bridge.js）：
//   await novadesk.ready             { dark, lang, tokens }
//   await novadesk.options.get()     本插件当前配置
//   await novadesk.options.set(o)    写回并持久化，返回写后的值（每秒最多一次！）
//   await novadesk.read(name, args)  沙箱里读宿主数据（package.json 里
//                                  novadesk.page.permissions 声明的）：
//                                  providers:list → [{id, name}]
//                                  usage:summary  {period:"today"} → 用量（可选展示）
//   novadesk.onTheme(fn)             深浅色切换回调
//
// 页面在 sandbox="allow-scripts" 的 iframe 里：没有 fs、没有 localStorage、
// 没有网络。自定义载荷只能写进 options.custom（最终落在 plugins.json）。
//
// 数据模型：选项卡只是视图，不是新数据。一切最终写进同一个 options 结构：
//   全局字段（enabled / selected / separator / position / override / cache /
//   models / model_match / providers / agents / agents_off / custom）
//   + targets（provider:<id> / agent:<id> / model:<prefix> 三种键，
//     值 = { enabled?, selected?, position?, override?, cache?, separator? }）
//
// 保存模型：改动即排队，1 秒静默后自动 options.set（防抖合并 —— 连续点几张卡
// 的开关，1 秒内只 set 一次）；「立即保存」跳过等待马上写。set 有每秒一次的
// 限速，写入间隔不足 1.05 秒时自动排队补齐。

"use strict"

// hasOwn 提前到数据合并之前用（id 可能叫 constructor / toString，不能用真值判断）
const hasOwn = (o, k) => o != null && Object.prototype.hasOwnProperty.call(o, k)

const VERSION = "2.2.0"
const PAYLOADS = window.HG_PAYLOADS || []
const LIMITS = window.HG_LIMITS || { customMaxCount: 20, customMaxChars: 200 * 1024 }
const PACK = window.HG_PACK || null // build 时从 pack.lock.json 注入（可能没有）
const MD = window.HG_NOVADESK_DATA || {}

// ── 数据来源 ────────────────────────────────────────────────
//   供应商：运行时 novadesk.read("providers:list")（成功即覆盖），
//           兜底 = page/novadesk-data.js 的构建时快照
//   路由组：page/novadesk-data.js 的 ROUTING_GROUPS（目标键 model:group/<id>）
//   agent：page/novadesk-data.js 的 AGENTS + page/agents.js 静态名单，按 id 合并
const AGENTS = mergeAgents(window.HG_AGENTS || [], Array.isArray(MD.AGENTS) ? MD.AGENTS : [])

let knownProviders = Array.isArray(MD.PROVIDERS)
  ? MD.PROVIDERS.filter((p) => p && typeof p.id === "string" && p.id).map((p) => ({ id: p.id, name: p.name || p.id }))
  : []
knownProviders.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))

const PROVIDER_MODELS = MD.PROVIDER_MODELS && typeof MD.PROVIDER_MODELS === "object" ? MD.PROVIDER_MODELS : {}
const ROUTING_GROUPS = Array.isArray(MD.ROUTING_GROUPS) ? MD.ROUTING_GROUPS : []

function mergeAgents(staticList, extracted) {
  const byId = {}
  for (const a of staticList) {
    if (!a || typeof a.id !== "string" || !a.id || hasOwn(byId, a.id)) continue
    byId[a.id] = { id: a.id, name: a.name || a.id }
  }
  for (const a of extracted) {
    if (!a || typeof a.id !== "string" || !a.id) continue
    if (hasOwn(byId, a.id)) byId[a.id].name = a.name || byId[a.id].name
    else byId[a.id] = { id: a.id, name: a.name || a.id }
  }
  return Object.keys(byId).map((id) => byId[id]).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
}

// models 字段的输入建议：PROVIDER_MODELS 汇总去重 + 路由组 + 本次会话输入过的值
let modelHistory = []
function modelSuggestions() {
  const out = []
  const seen = {}
  for (const key of Object.keys(PROVIDER_MODELS)) {
    for (const m of PROVIDER_MODELS[key]) {
      if (typeof m !== "string" || !m || hasOwn(seen, m)) continue
      seen[m] = true
      out.push(m)
    }
  }
  for (const g of ROUTING_GROUPS) {
    if (!g || typeof g.id !== "string") continue
    const v = "group/" + g.id
    if (hasOwn(seen, v)) continue
    seen[v] = true
    out.push(v)
  }
  for (const m of modelHistory) {
    if (!m || hasOwn(seen, m)) continue
    seen[m] = true
    out.push(m)
  }
  return out.slice(0, 500)
}

/* ─────────────────────────── 小工具 ─────────────────────────── */

const $ = (id) => document.getElementById(id)

function asArray(v) {
  if (Array.isArray(v)) return v.filter((x) => typeof x === "string")
  if (typeof v === "string" && v) return [v]
  return []
}

function splitCsv(s) {
  return String(s)
    .split(/[,\n]/)
    .map((x) => x.trim())
    .filter(Boolean)
}

// <input type="text"> 存不了换行（浏览器会把 \n 吃掉），所以带换行的字段在
// 输入框里用转义形式显示：字面的 \n \r \t \\ 。这两个函数保证往返无损。
function escapeText(s) {
  let out = ""
  for (const ch of String(s)) {
    if (ch === "\\") out += "\\\\"
    else if (ch === "\n") out += "\\n"
    else if (ch === "\r") out += "\\r"
    else if (ch === "\t") out += "\\t"
    else out += ch
  }
  return out
}

function unescapeText(s) {
  const src = String(s)
  let out = ""
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]
    if (ch !== "\\") {
      out += ch
      continue
    }
    const n = src[i + 1]
    if (n === "n") { out += "\n"; i++ }
    else if (n === "r") { out += "\r"; i++ }
    else if (n === "t") { out += "\t"; i++ }
    else if (n === "\\") { out += "\\"; i++ }
    else out += ch
  }
  return out
}

function uniq(a) {
  const out = []
  for (const x of a) if (out.indexOf(x) === -1) out.push(x)
  return out
}

function uniqSorted(a) {
  return uniq(a.map((x) => x.trim()).filter(Boolean)).sort()
}

function fmtChars(n) {
  if (!n) return "0 字"
  return n < 1000 ? n + " 字" : (n / 1000).toFixed(1) + "K 字"
}

function describeSeparator(s) {
  if (!s) return "不加任何字符（两段直接相连）"
  const nl = (String(s).match(/\n/g) || []).length
  const rest = String(s).replace(/\n/g, "")
  const parts = []
  if (nl) parts.push(nl + " 个换行")
  if (rest) parts.push(JSON.stringify(rest))
  return parts.join(" + ")
}

function initialOf(name) {
  const ch = String(name || "?").trim().charAt(0)
  return ch ? ch.toUpperCase() : "?"
}

function sameValue(a, b) {
  if (a === b) return true
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false
    for (let i = 0; i < a.length; i++) if (!sameValue(a[i], b[i])) return false
    return true
  }
  if (a && b && typeof a === "object" && typeof b === "object") {
    const ka = Object.keys(a)
    const kb = Object.keys(b)
    if (ka.length !== kb.length) return false
    for (const k of ka) {
      if (!hasOwn(b, k)) return false
      if (!sameValue(a[k], b[k])) return false
    }
    return true
  }
  return false
}

/* ─────────────────────────── 归一化（与中间件同一套规则） ─────────────────────────── */

/** 单个覆盖项归一：只留六个合法字段里类型正确的值（空覆盖项返回 {}） */
function normalizeOneOverride(val) {
  const ov = {}
  if (!val || typeof val !== "object" || Array.isArray(val)) return ov
  if (typeof val.enabled === "boolean") ov.enabled = val.enabled
  const sel = asArray(val.selected).map((x) => x.trim()).filter(Boolean)
  if (sel.length) ov.selected = uniq(sel)
  if (val.position === "prepend" || val.position === "append") ov.position = val.position
  if (typeof val.override === "boolean") ov.override = val.override
  if (typeof val.cache === "boolean") ov.cache = val.cache
  if (typeof val.separator === "string" && val.separator) ov.separator = val.separator
  return ov
}

/** targets 归一：键排序、三种 kind、只留合法字段（与中间件 normalizeTargets 同构） */
function normalizeTargetsOption(v) {
  const out = {}
  if (!v || typeof v !== "object" || Array.isArray(v)) return out
  for (const key of Object.keys(v).sort()) {
    const m = /^(provider|agent|model):(.+)$/.exec(key)
    if (!m) continue
    const id = m[2].trim().toLowerCase()
    if (!id) continue
    const ov = normalizeOneOverride(v[key])
    if (Object.keys(ov).length) out[m[1] + ":" + id] = ov
  }
  return out
}

function normalizeCustom(v) {
  if (!Array.isArray(v)) return []
  const out = []
  const seen = {}
  for (const c of v) {
    if (!c || typeof c !== "object") continue
    const id = typeof c.id === "string" ? c.id.trim() : ""
    const text = typeof c.text === "string" ? c.text : ""
    if (!id || !text || hasOwn(seen, id)) continue
    seen[id] = true
    out.push({ id, name: typeof c.name === "string" && c.name.trim() ? c.name.trim() : id, text })
  }
  return out
}

const OPTION_FIELDS = [
  "enabled", "providers", "agents", "agents_off", "models", "model_match",
  "selected", "separator", "override", "position", "cache", "custom", "targets",
]

function normalizeOptions(o) {
  const out = {}
  out.enabled = o.enabled !== false
  out.providers = uniqSorted(asArray(o.providers))
  out.agents = uniqSorted(asArray(o.agents))
  out.agents_off = uniqSorted(asArray(o.agents_off))
  out.models = uniqSorted(asArray(o.models))
  out.model_match = o.model_match === "exact" ? "exact" : "prefix"
  out.selected = uniq(asArray(o.selected).map((x) => x.trim()).filter(Boolean))
  out.separator = typeof o.separator === "string" ? o.separator : "\n\n"
  out.override = o.override !== false
  out.position = o.position === "append" ? "append" : "prepend"
  out.cache = o.cache === true
  out.custom = normalizeCustom(o.custom)
  out.targets = normalizeTargetsOption(o.targets)
  return out
}

/* ─────────────────────────── 状态 ─────────────────────────── */

// targets 草稿：key（provider:<id> / agent:<id> / model:<prefix>）→ 覆盖项（可含 enabled）
// expanded：key → 抽屉是否展开
// view：每个目标页各自的视图（card / list）
const state = {
  targets: {},
  expanded: {},
  custom: [],
  view: { providers: "card", agents: "card" },
  providersSource: "snapshot", // snapshot | runtime
  providersPending: false,
}

const instances = {} // 设置页控件：option key → { read, write, refresh? }
let loaded = {}
let activeTab = "providers"

const TAB_DEFS = [
  { id: "providers", label: "供应商" },
  { id: "agents", label: "Agent" },
  { id: "settings", label: "设置" },
]

/* ─────────────────────────── 载荷行式清单（有序勾选） ─────────────────────────── */

/**
 * 载荷选择核心控件（设置页全局 selected 与目标抽屉的覆盖 selected 共用）。
 * 每行：名称 + 分类 + 大小，右侧勾选框；勾选顺序 = 注入顺序（行内序号徽标），
 * ↑ ↓ 调序，取消勾选即移除。getArr() 必须返回**活数组**。
 */
function payloadRows(host, getArr, opts) {
  opts = opts || {}
  const box = document.createElement("div")
  box.className = "plist"
  box.dataset.role = "payloads"
  host.appendChild(box)

  function entries() {
    const list = []
    for (const p of PAYLOADS) {
      const slash = p.id.indexOf("/")
      list.push({ id: p.id, name: p.name, cat: slash === -1 ? "根" : p.id.slice(0, slash), chars: p.chars, missing: false })
    }
    for (const c of state.custom) {
      list.push({ id: "custom:" + c.id, name: c.name, cat: "自定义", chars: c.text.length, missing: false })
    }
    for (const id of getArr()) {
      if (!list.some((x) => x.id === id)) list.push({ id, name: id, cat: "?", chars: 0, missing: true })
    }
    return list
  }

  function toggle(id) {
    const arr = getArr()
    const i = arr.indexOf(id)
    if (i === -1) arr.push(id)
    else arr.splice(i, 1)
    render()
    onChange()
  }

  function move(i, delta) {
    const arr = getArr()
    const j = i + delta
    if (j < 0 || j >= arr.length) return
    const t = arr[i]
    arr[i] = arr[j]
    arr[j] = t
    render()
    onChange()
  }

  function render() {
    box.textContent = ""
    const arr = getArr()
    for (const e of entries()) {
      const idx = arr.indexOf(e.id)
      const on = idx !== -1
      const row = document.createElement("div")
      row.className = "prow" + (on ? " on" : "")
      row.dataset.payload = e.id
      row.setAttribute("role", "checkbox")
      row.setAttribute("aria-checked", on ? "true" : "false")

      const main = document.createElement("div")
      main.className = "pmain"
      const name = document.createElement("div")
      name.className = "pname"
      name.textContent = e.missing ? e.id + "（未找到）" : e.name
      name.title = e.id
      main.appendChild(name)
      const meta = document.createElement("div")
      meta.className = "pmeta"
      meta.textContent = e.missing ? "id 已不在清单里" : e.cat + " · " + fmtChars(e.chars)
      main.appendChild(meta)
      row.appendChild(main)

      const up = document.createElement("button")
      up.type = "button"
      up.textContent = "↑"
      up.title = "上移"
      up.disabled = !on || idx === 0
      up.addEventListener("click", (ev) => { ev.stopPropagation(); move(idx, -1) })
      row.appendChild(up)
      const down = document.createElement("button")
      down.type = "button"
      down.textContent = "↓"
      down.title = "下移"
      down.disabled = !on || idx === arr.length - 1
      down.addEventListener("click", (ev) => { ev.stopPropagation(); move(idx, 1) })
      row.appendChild(down)

      if (on) {
        const badge = document.createElement("span")
        badge.className = "badge"
        badge.textContent = String(idx + 1)
        badge.title = "注入顺序第 " + (idx + 1) + " 段"
        row.appendChild(badge)
      }

      const chk = document.createElement("input")
      chk.type = "checkbox"
      chk.checked = on
      chk.setAttribute("aria-label", e.name || e.id)
      chk.addEventListener("click", (ev) => ev.stopPropagation())
      chk.addEventListener("change", () => toggle(e.id))
      row.appendChild(chk)

      row.addEventListener("click", () => toggle(e.id))
      box.appendChild(row)
    }
    if (opts.note) {
      const n = arr.length
      opts.note.textContent = n
        ? "已选 " + n + " 段 · 勾选顺序即注入顺序（整块注入一次），可用 ↑ ↓ 调整"
        : opts.emptyNote || "未勾选 → 继承全局（全局也没选则不注入）"
    }
  }

  render()
  return { refresh: render }
}

/* ─────────────────────────── 行式多选（设置页高级筛选） ─────────────────────────── */

function tagField(host, spec) {
  if (spec.label) host.appendChild(labelNode(spec))

  let selected = []
  const isProviders = spec.type === "providers"

  const box = document.createElement("div")
  box.className = "plist"
  host.appendChild(box)

  const addRow = document.createElement("div")
  addRow.className = "vadd"
  const addInput = document.createElement("input")
  addInput.type = "text"
  addInput.placeholder = isProviders ? "自由填写供应商 id" : "自由填写 agent id"
  const addBtn = document.createElement("button")
  addBtn.type = "button"
  addBtn.textContent = "添加"
  addRow.appendChild(addInput)
  addRow.appendChild(addBtn)
  host.appendChild(addRow)

  const note = document.createElement("div")
  note.className = "empty"
  host.appendChild(note)

  function items() {
    const out = []
    const seen = {}
    const known = isProviders ? knownProviders : AGENTS
    for (const it of known) {
      out.push({ id: it.id, label: it.name || it.id, meta: it.name && it.name !== it.id ? it.id : "" })
      seen[it.id] = true
    }
    for (const id of selected) {
      if (!hasOwn(seen, id)) out.push({ id, label: id, meta: "自定义" })
    }
    return out
  }

  function summary() {
    const n = selected.length
    if (isProviders) {
      note.textContent = n === 0 ? "未选择 → 全部供应商，走 onRequest 注入" : "已选 " + n + " 个 → 只对它们生效，走 onProvider 注入"
    } else if (spec.key === "agents_off") {
      note.textContent = n === 0 ? "未排除任何 agent" : "已排除 " + n + " 个 agent"
    } else {
      note.textContent = n === 0 ? "未选择 → 全部 agent" : "已选 " + n + " 个 → 只对这些 agent 生效"
    }
  }

  function toggle(id) {
    const i = selected.indexOf(id)
    if (i === -1) selected.push(id)
    else selected.splice(i, 1)
    render()
    onChange()
  }

  function add() {
    const id = addInput.value.trim().toLowerCase()
    if (!id) return toast("先填一个 id", "warn")
    if (selected.indexOf(id) !== -1) return toast("「" + id + "」已经在列表里了", "warn")
    selected.push(id)
    addInput.value = ""
    render()
    onChange()
  }
  addBtn.addEventListener("click", add)
  addInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); add() }
  })

  function render() {
    box.textContent = ""
    for (const it of items()) {
      const on = selected.indexOf(it.id) !== -1
      const row = document.createElement("div")
      row.className = "prow" + (on ? " on" : "")
      row.setAttribute("role", "checkbox")
      row.setAttribute("aria-checked", on ? "true" : "false")

      const main = document.createElement("div")
      main.className = "pmain"
      const name = document.createElement("div")
      name.className = "pname"
      name.textContent = it.label
      main.appendChild(name)
      if (it.meta) {
        const meta = document.createElement("div")
        meta.className = "pmeta"
        meta.textContent = it.meta
        main.appendChild(meta)
      }
      row.appendChild(main)

      const chk = document.createElement("input")
      chk.type = "checkbox"
      chk.checked = on
      chk.setAttribute("aria-label", it.label)
      chk.addEventListener("click", (e) => e.stopPropagation())
      chk.addEventListener("change", () => toggle(it.id))
      row.appendChild(chk)

      row.addEventListener("click", () => toggle(it.id))
      box.appendChild(row)
    }
    summary()
  }

  render()
  return {
    read: () => selected.slice(),
    write: (v) => {
      selected = uniq(asArray(v).map((x) => x.trim()).filter(Boolean))
      render()
    },
    refresh: render,
  }
}

/* ─────────────────────────── 设置页控件 ─────────────────────────── */

function labelNode(spec) {
  const wrap = document.createElement("div")
  const lab = document.createElement("div")
  lab.className = "flabel"
  lab.textContent = spec.label
  const key = document.createElement("span")
  key.className = "fkey"
  key.textContent = "  " + spec.key
  lab.appendChild(key)
  wrap.appendChild(lab)
  if (spec.hint) {
    const hint = document.createElement("div")
    hint.className = "fhint"
    hint.textContent = spec.hint
    wrap.appendChild(hint)
  }
  return wrap
}

function makeSwitch(spec, initial) {
  const btn = document.createElement("button")
  btn.type = "button"
  btn.className = "switch"
  btn.setAttribute("role", "switch")
  btn.setAttribute("aria-checked", initial !== false ? "true" : "false")
  btn.setAttribute("aria-label", spec.label)
  btn.addEventListener("click", () => {
    btn.setAttribute("aria-checked", btn.getAttribute("aria-checked") === "true" ? "false" : "true")
    onChange()
  })
  return {
    el: btn,
    read: () => btn.getAttribute("aria-checked") === "true",
    write: (v) => btn.setAttribute("aria-checked", v !== false ? "true" : "false"),
  }
}

function makeEnum(spec, initial) {
  const sel = document.createElement("select")
  sel.className = "ovctl"
  for (const [value, label] of spec.options) {
    const o = document.createElement("option")
    o.value = value
    o.textContent = label
    sel.appendChild(o)
  }
  sel.value = initial
  sel.addEventListener("change", onChange)
  return {
    el: sel,
    read: () => (spec.options.some((o) => o[0] === sel.value) ? sel.value : spec.def),
    write: (v) => { sel.value = spec.options.some((o) => o[0] === v) ? v : spec.def },
  }
}

function makeEscaped(spec, initial) {
  const input = document.createElement("input")
  input.type = "text"
  input.value = escapeText(initial)
  const note = document.createElement("div")
  note.className = "empty"
  note.textContent = describeSeparator(initial)
  input.addEventListener("input", () => {
    note.textContent = describeSeparator(unescapeText(input.value))
    onChange()
  })
  const host = document.createElement("div")
  host.appendChild(input)
  host.appendChild(note)
  return {
    el: host,
    read: () => unescapeText(input.value),
    write: (v) => {
      const s = typeof v === "string" ? v : spec.def
      input.value = escapeText(s)
      note.textContent = describeSeparator(s)
    },
  }
}

function makeCsvList(spec, initial) {
  const host = document.createElement("div")
  const input = document.createElement("input")
  input.type = "text"
  input.value = initial.join(", ")
  if (spec.placeholder) input.placeholder = spec.placeholder
  host.appendChild(input)
  if (spec.modelList) {
    const dl = document.createElement("datalist")
    dl.id = "dl_" + spec.key
    for (const m of modelSuggestions()) {
      const o = document.createElement("option")
      o.value = m
      dl.appendChild(o)
    }
    host.appendChild(dl)
    input.setAttribute("list", dl.id)
    input.addEventListener("input", () => {
      for (const v of splitCsv(input.value)) {
        if (modelHistory.indexOf(v) === -1) modelHistory.push(v)
      }
    })
  }
  input.addEventListener("input", onChange)
  return {
    el: host,
    read: () => splitCsv(input.value),
    write: (v) => { input.value = asArray(v).join(", ") },
  }
}

/* ─────────────────────────── 目标页（供应商 / Agent） ─────────────────────────── */

/** 供应商页卡片数据：全部供应商（运行时 read 或快照）+ 已配置的自定义 provider 目标 */
function providerItems() {
  const items = knownProviders.map((p) => ({
    kind: "provider",
    key: "provider:" + p.id.toLowerCase(),
    id: p.id,
    name: p.name || p.id,
    sub: (p.name && p.name !== p.id ? p.id + " · " : "") + "供应商",
    section: "providers",
  }))
  for (const key of Object.keys(state.targets)) {
    if (key.indexOf("provider:") !== 0) continue
    const id = key.slice("provider:".length)
    if (knownProviders.some((p) => p.id === id)) continue
    items.push({ kind: "provider", key, id, name: id, sub: "自定义供应商目标", section: "providers" })
  }
  items.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  return items
}

/** 路由组卡片：目标键 model:group/<id> */
function groupItems() {
  return ROUTING_GROUPS.map((g) => ({
    kind: "model",
    key: "model:group/" + String(g.id).toLowerCase(),
    id: "group/" + g.id,
    name: g.name || g.id,
    sub: "路由组 · " + (g.members || "?") + " 个成员",
    section: "groups",
  }))
}

/** 自定义模型前缀目标（手写 model:<prefix>，非 group/ 开头） */
function customModelItems() {
  const out = []
  for (const key of Object.keys(state.targets)) {
    if (key.indexOf("model:") !== 0) continue
    const prefix = key.slice("model:".length)
    if (prefix.indexOf("group/") === 0) continue
    out.push({ kind: "model", key, id: prefix, name: prefix, sub: "自定义模型前缀目标", section: "models" })
  }
  return out
}

/** agent 页卡片数据：AGENTS（静态 + 快照合并）+ 已配置的自定义 agent 目标 */
function agentItems() {
  const items = AGENTS.map((a) => ({
    kind: "agent",
    key: "agent:" + a.id.toLowerCase(),
    id: a.id,
    name: a.name || a.id,
    sub: (a.name && a.name !== a.id ? a.id + " · " : "") + "agent",
    section: "agents",
  }))
  for (const key of Object.keys(state.targets)) {
    if (key.indexOf("agent:") !== 0) continue
    const id = key.slice("agent:".length)
    if (AGENTS.some((a) => a.id === id)) continue
    items.push({ kind: "agent", key, id, name: id, sub: "自定义 agent 目标", section: "agents" })
  }
  items.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  return items
}

const STATE_TEXT = { inherit: "继承", on: "开", off: "关" }
const STATE_ARIA = { inherit: "继承全局", on: "已启用", off: "已关闭" }

function targetEnabledState(key) {
  const ov = state.targets[key]
  if (!ov || typeof ov.enabled !== "boolean") return "inherit"
  return ov.enabled ? "on" : "off"
}

function targetConfigured(key) {
  const ov = state.targets[key]
  return !!ov && Object.keys(normalizeOneOverride(ov)).length > 0
}

function summarizeTarget(ov) {
  const norm = normalizeOneOverride(ov)
  const bits = []
  if (hasOwn(norm, "enabled")) bits.push(norm.enabled ? "启用=开" : "启用=关")
  if (norm.selected) bits.push("载荷 " + norm.selected.length + " 段")
  if (norm.position) bits.push(norm.position === "append" ? "位置=后" : "位置=前")
  if (hasOwn(norm, "override")) bits.push(norm.override ? "覆盖=开" : "覆盖=关")
  if (hasOwn(norm, "cache")) bits.push(norm.cache ? "缓存=开" : "缓存=关")
  if (hasOwn(norm, "separator")) bits.push("连接符=" + describeSeparator(norm.separator))
  return bits.length ? bits.join(" · ") : "已配置"
}

/**
 * 单张目标卡：头（图标 + 名称 + 副标题 + 清除配置 + 三态开关）+ 可展开抽屉。
 * 头行点击展开/收起；三态开关循环 继承 → 开 → 关 → 继承；
 * 「清除配置」删除该 target 条目（回到继承全局）。
 */
function buildTargetCard(item) {
  const el = document.createElement("article")
  el.className = "tcard2"
  el.dataset.kind = item.kind
  el.dataset.id = item.id
  el.dataset.key = item.key

  const head = document.createElement("div")
  head.className = "thead"
  head.setAttribute("role", "button")
  head.setAttribute("aria-expanded", "false")
  head.setAttribute("aria-label", "展开或收起 " + item.name + " 的配置")
  head.tabIndex = 0

  const avatar = document.createElement("div")
  avatar.className = "avatar"
  avatar.textContent = initialOf(item.name)
  head.appendChild(avatar)

  const tmain = document.createElement("div")
  tmain.className = "tmain"
  const tname = document.createElement("div")
  tname.className = "tname"
  tname.textContent = item.name
  const tbadge = document.createElement("span")
  tbadge.className = "tbadge"
  tbadge.textContent = "已配置"
  tname.appendChild(tbadge)
  const tsub = document.createElement("div")
  tsub.className = "tsub"
  tsub.textContent = item.sub
  tmain.appendChild(tname)
  tmain.appendChild(tsub)
  head.appendChild(tmain)

  const clear = document.createElement("button")
  clear.type = "button"
  clear.className = "tclear"
  clear.textContent = "清除配置"
  clear.title = "删除 " + item.key + " 条目，回到继承全局"
  clear.addEventListener("click", (e) => {
    e.stopPropagation()
    delete state.targets[item.key]
    delete state.expanded[item.key]
    onChange()
    refresh()
  })
  head.appendChild(clear)

  const tctl = document.createElement("div")
  tctl.className = "tctl"
  const ts3 = document.createElement("button")
  ts3.type = "button"
  ts3.className = "ts3"
  ts3.dataset.role = "enable-switch"
  ts3.dataset.state = "inherit"
  const tstate = document.createElement("div")
  tstate.className = "tstate"
  tstate.textContent = STATE_TEXT.inherit
  tctl.appendChild(ts3)
  tctl.appendChild(tstate)
  head.appendChild(tctl)

  function toggleExpand() {
    state.expanded[item.key] = !state.expanded[item.key]
    refresh()
  }
  head.addEventListener("click", (e) => {
    if (e.target.closest("button")) return
    toggleExpand()
  })
  head.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault()
      toggleExpand()
    }
  })

  function cycleEnabled() {
    let ov = state.targets[item.key]
    const cur = targetEnabledState(item.key)
    if (cur === "inherit") {
      if (!ov) ov = state.targets[item.key] = {}
      ov.enabled = true
    } else if (cur === "on") {
      ov.enabled = false
    } else {
      delete ov.enabled
      if (!Object.keys(ov).length) delete state.targets[item.key]
    }
    onChange()
    refresh()
  }
  ts3.addEventListener("click", (e) => {
    e.stopPropagation()
    cycleEnabled()
  })

  const drawer = document.createElement("div")
  drawer.className = "drawer"

  function renderHead() {
    const configured = targetConfigured(item.key)
    const open = !!state.expanded[item.key]
    el.classList.toggle("configured", configured)
    el.classList.toggle("open", open)
    head.setAttribute("aria-expanded", open ? "true" : "false")
    const st = targetEnabledState(item.key)
    ts3.dataset.state = st
    ts3.setAttribute("aria-label", "启用注入（当前：" + STATE_ARIA[st] + "，点击切换）")
    tstate.textContent = STATE_TEXT[st]
    tstate.className = "tstate" + (st === "on" ? " on" : "")
    tsub.textContent = configured ? summarizeTarget(state.targets[item.key]) : item.sub
  }

  function renderDrawer() {
    drawer.textContent = ""
    if (!state.expanded[item.key]) return
    drawer.appendChild(targetEditor(item, renderHead))
  }

  function refresh() {
    renderHead()
    renderDrawer()
  }

  el.appendChild(head)
  el.appendChild(drawer)
  refresh()
  return { el, refresh, item }
}

/**
 * 目标抽屉编辑器：载荷多选（行式勾选 + 顺序）+ position / override / cache / separator
 * 覆盖项（勾选 = 启用该字段的覆盖，初始值取全局默认）。enabled 由卡片头部的
 * 三态开关负责，不在这里。
 */
function targetEditor(item, headRefresh) {
  const key = item.key
  const box = document.createElement("div")
  box.dataset.role = "target-editor"

  const getOv = () => {
    let ov = state.targets[key]
    if (!ov) ov = state.targets[key] = {}
    return ov
  }

  // ── 载荷 ──
  const selLabel = document.createElement("div")
  selLabel.className = "ovlabel"
  selLabel.textContent = "载荷（覆盖）"
  box.appendChild(selLabel)
  const selNote = document.createElement("div")
  selNote.className = "empty"
  box.appendChild(selNote)
  payloadRows(box, () => {
    const ov = getOv()
    if (!Array.isArray(ov.selected)) ov.selected = []
    return ov.selected
  }, { note: selNote })

  // ── position / override / cache / separator：勾选 = 启用覆盖 ──
  const ovSpecs = [
    { field: "position", label: "插入位置", kind: "enum", options: [["prepend", "最前面"], ["append", "最后面"]], def: "prepend" },
    { field: "override", label: "覆盖已有系统提示词", kind: "bool", def: true },
    { field: "cache", label: "anthropic 缓存断点", kind: "bool", def: false },
    { field: "separator", label: "连接符", kind: "escaped", def: "\n\n" },
  ]

  for (const s of ovSpecs) {
    const line = document.createElement("div")
    line.className = "ovline"

    const cb = document.createElement("input")
    cb.type = "checkbox"
    cb.dataset.role = "ov-enable"
    cb.dataset.field = s.field
    cb.id = "ov_" + key.replace(/[^a-z0-9]+/gi, "_") + "_" + s.field
    const lab = document.createElement("label")
    lab.className = "ovlabel"
    lab.htmlFor = cb.id
    lab.textContent = s.label
    line.appendChild(cb)
    line.appendChild(lab)

    let control
    if (s.kind === "enum") {
      control = makeEnum(s, s.def)
    } else if (s.kind === "bool") {
      control = makeSwitch(s, s.def)
      control.el.classList.add("ovctl")
    } else {
      control = makeEscaped(s, s.def)
      control.el.classList.add("ovctl")
    }
    const ctlHost = document.createElement("div")
    ctlHost.className = "ovctl"
    ctlHost.appendChild(control.el)
    line.appendChild(ctlHost)
    box.appendChild(line)

    function write() {
      const ov = getOv()
      if (!cb.checked) {
        delete ov[s.field]
      } else if (s.kind === "enum") {
        ov[s.field] = control.read()
      } else if (s.kind === "bool") {
        ov[s.field] = control.read()
      } else {
        ov[s.field] = control.read()
      }
      onChange()
      headRefresh()
    }

    // 控件本身的改动：直接动控件 = 自动启用该字段的覆盖（勾上左边的框）
    if (s.kind === "enum") {
      control.el.addEventListener("change", () => { if (!cb.checked) cb.checked = true; write() })
    } else if (s.kind === "bool") {
      control.el.addEventListener("click", () => { if (!cb.checked) cb.checked = true; write() })
    } else {
      control.el.addEventListener("input", () => { if (!cb.checked) cb.checked = true; write() })
    }

    cb.addEventListener("change", () => {
      if (cb.checked) {
        const ov = getOv()
        if (!hasOwn(ov, s.field)) {
          if (s.kind === "enum") control.write(s.def)
          else if (s.kind === "bool") control.write(s.def)
          else control.write(s.def)
        }
      }
      write()
    })

    // 初始值：已有覆盖 → 显示；否则显示全局默认
    const ov = state.targets[key]
    const has = ov && hasOwn(ov, s.field)
    cb.checked = !!has
    if (s.kind === "bool") control.write(has ? ov[s.field] : s.def)
    else control.write(has ? ov[s.field] : s.def)
  }

  const hint = document.createElement("div")
  hint.className = "empty"
  hint.textContent = "勾选 = 覆盖全局设置；不勾 = 继承。合并顺序：全局 ← agent ← model ← provider。"
  box.appendChild(hint)
  return box
}

/* ─────────────────────────── 目标页渲染 ─────────────────────────── */

const SECTION_LABELS = {
  providers: "供应商",
  groups: "路由组（model:group/<id>，按请求模型前缀匹配）",
  models: "模型前缀目标",
  agents: "Agent",
}

function renderTargetPanel(panelId, kindLabel, semantics, itemsOf, tabId) {
  const host = $(panelId)
  host.textContent = ""

  const note = document.createElement("p")
  note.className = "tabnote"
  note.textContent = semantics
  host.appendChild(note)

  // 工具栏：卡片/列表切换 + 搜索 + 同步状态
  const toolbar = document.createElement("div")
  toolbar.className = "toolbar"

  const seg = document.createElement("div")
  seg.className = "seg"
  seg.setAttribute("role", "group")
  seg.setAttribute("aria-label", "视图切换")
  for (const [view, label] of [["card", "卡片"], ["list", "列表"]]) {
    const b = document.createElement("button")
    b.type = "button"
    b.textContent = label
    b.dataset.role = "view-" + view
    b.className = state.view[tabId] === view ? "on" : ""
    b.setAttribute("aria-pressed", state.view[tabId] === view ? "true" : "false")
    b.addEventListener("click", () => {
      state.view[tabId] = view
      renderTargetPanel(panelId, kindLabel, semantics, itemsOf, tabId)
    })
    seg.appendChild(b)
  }
  toolbar.appendChild(seg)

  const search = document.createElement("input")
  search.type = "text"
  search.className = "search"
  search.placeholder = "搜索" + kindLabel + "…"
  search.setAttribute("aria-label", "搜索" + kindLabel)
  toolbar.appendChild(search)

  if (tabId === "providers") {
    const chip = document.createElement("span")
    chip.className = "syncchip"
    chip.dataset.role = "sync-chip"
    const dot = document.createElement("span")
    dot.className = "dot"
    const text = document.createElement("span")
    if (state.providersPending) {
      text.textContent = "正在读取供应商列表…"
      dot.style.background = "var(--amber)"
    } else if (state.providersSource === "runtime") {
      text.textContent = "供应商列表：运行时同步"
      dot.style.background = "var(--green)"
    } else {
      text.textContent = "供应商列表：构建时快照"
    }
    chip.appendChild(dot)
    chip.appendChild(text)
    toolbar.appendChild(chip)
  }
  host.appendChild(toolbar)

  if (tabId === "providers" && state.providersFallbackNotice) {
    const n = document.createElement("div")
    n.className = "notice"
    n.dataset.role = "fallback-notice"
    n.textContent = "运行时读取 providers:list 失败（" + state.providersFallbackNotice + "），已回退到构建时快照（" + knownProviders.length + " 个供应商）。换机器或供应商有变动时，重跑 node scripts/extract-novadesk-data.mjs 更新快照。"
    host.appendChild(n)
  }

  const cards = document.createElement("div")
  cards.className = "cards" + (state.view[tabId] === "list" ? " listview" : "")
  cards.dataset.role = "target-cards"

  // 加载中且快照为空 → 骨架屏
  if (tabId === "providers" && state.providersPending && !knownProviders.length) {
    for (let i = 0; i < 6; i++) {
      const s = document.createElement("div")
      s.className = "skel"
      cards.appendChild(s)
    }
    host.appendChild(cards)
    return
  }

  const items = itemsOf()
  const sections = []
  for (const it of items) {
    if (!sections.some((x) => x.id === it.section)) sections.push({ id: it.section, items: [] })
    sections[sections.length - 1].items.push(it)
  }

  const cardRefs = []
  for (const sec of sections) {
    const headEl = document.createElement("div")
    headEl.className = "grouphead"
    headEl.textContent = SECTION_LABELS[sec.id] || sec.id
    cards.appendChild(headEl)
    for (const it of sec.items) {
      const card = buildTargetCard(it)
      cards.appendChild(card.el)
      cardRefs.push({ card, item: it })
    }
  }

  if (!items.length) {
    const e = document.createElement("div")
    e.className = "empty"
    e.textContent = "清单是空的（没有可展示的" + kindLabel + "）。可以用下面的输入框手动添加目标。"
    cards.appendChild(e)
  }
  host.appendChild(cards)

  // 自由添加目标
  const addRow = document.createElement("div")
  addRow.className = "vadd"
  addRow.style.marginTop = "12px"
  const addSelect = document.createElement("select")
  addSelect.dataset.role = "add-kind"
  const kindOptions = tabId === "providers"
    ? [["provider", "供应商"], ["model", "模型前缀"]]
    : [["agent", "agent"]]
  for (const [v, l] of kindOptions) {
    const o = document.createElement("option")
    o.value = v
    o.textContent = l
    addSelect.appendChild(o)
  }
  const addInput = document.createElement("input")
  addInput.type = "text"
  addInput.dataset.role = "add-id"
  addInput.placeholder = tabId === "providers" ? "id 或模型前缀（如 together / gpt-4）" : "agent id（如 opencode）"
  const addBtn = document.createElement("button")
  addBtn.type = "button"
  addBtn.textContent = "添加目标"
  addRow.appendChild(addSelect)
  addRow.appendChild(addInput)
  addRow.appendChild(addBtn)
  host.appendChild(addRow)

  function addTarget() {
    const kind = addSelect.value
    const id = addInput.value.trim().toLowerCase()
    if (!id) return toast("先填一个 id", "warn")
    const key = kind + ":" + id
    if (state.targets[key]) {
      state.expanded[key] = true
      return toast("「" + key + "」已存在", "warn")
    }
    state.targets[key] = {}
    state.expanded[key] = true
    addInput.value = ""
    onChange()
    renderTargetPanel(panelId, kindLabel, semantics, itemsOf, tabId)
  }
  addBtn.addEventListener("click", addTarget)
  addInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); addTarget() }
  })

  // 搜索过滤（只隐藏，不重建 —— 不丢焦点）
  search.addEventListener("input", () => {
    const q = search.value.trim().toLowerCase()
    for (const { card, item } of cardRefs) {
      const hit = !q || item.id.toLowerCase().indexOf(q) !== -1 || item.name.toLowerCase().indexOf(q) !== -1
      card.el.classList.toggle("hidden", !hit)
    }
    for (const h of cards.querySelectorAll(".grouphead")) h.classList.toggle("hidden", !!q)
  })
}

function renderProvidersPanel() {
  renderTargetPanel(
    "panel-providers",
    "供应商",
    "供应商目标：该供应商承接的请求都注入（路由之后按 ctx.provider.id 判定）。出现任何供应商目标后，全部注入都会改在 onProvider 阶段发生。路由组卡片存 model:group/<id>，按请求模型前缀匹配。",
    () => {
      const items = providerItems()
      for (const g of groupItems()) items.push(g)
      for (const m of customModelItems()) items.push(m)
      return items
    },
    "providers",
  )
}

function renderAgentsPanel() {
  renderTargetPanel(
    "panel-agents",
    "Agent",
    "agent 目标：该 agent 发出的请求都注入（路由之前按 ctx.agent / ctx.caller.agent 判定，不改变注入点）。供应商目标与 agent 目标的语义差别：前者看「谁承接请求」，后者看「谁发出请求」。",
    agentItems,
    "agents",
  )
}

/* ─────────────────────────── 设置页 ─────────────────────────── */

function scard(title, subtitle) {
  const card = document.createElement("div")
  card.className = "scard"
  const t = document.createElement("div")
  t.className = "stitle"
  t.textContent = title
  card.appendChild(t)
  if (subtitle) {
    const s = document.createElement("div")
    s.className = "fhint"
    s.style.paddingBottom = "8px"
    s.textContent = subtitle
    card.appendChild(s)
  }
  return card
}

function srow(card, spec) {
  const row = document.createElement("div")
  row.className = "srow"
  const main = document.createElement("div")
  main.className = "fmain"
  main.appendChild(labelNode(spec))
  row.appendChild(main)
  const body = document.createElement("div")
  body.className = "fbody"
  row.appendChild(body)
  card.appendChild(row)
  return body
}

// 表头总开关：与 options.enabled 同一份数据（instances.enabled 的唯一实例）。
// 关闭方向带例外确认：存在 enabled:true 的目标覆盖时，弹对话框让用户选
// 「保留例外」或「同时关闭它们」——改写只发生在用户显式选择之后。
function mountHeaderSwitch() {
  const host = $("hsw")
  host.textContent = ""
  const label = document.createElement("span")
  label.className = "hsw-label"
  label.textContent = "总开关"
  host.appendChild(label)
  const sw = makeSwitch({ label: "总开关" }, true)
  instances.enabled = sw
  // 拦截关闭：capture 阶段先于 makeSwitch 自己的翻转 handler 执行。
  // 此时 sw.read() 还是点击前的值：true = 用户在关闭方向 → 查例外。
  sw.el.addEventListener("click", (ev) => {
    if (sw.read() !== true) return // 当前是关 → 用户要开，不用确认
    const exceptions = activeExceptions()
    if (!exceptions.length) return // 无例外，正常关闭（让 makeSwitch 翻转）
    // 有例外：吞掉这次点击（makeSwitch 不翻转），改走确认流
    ev.stopImmediatePropagation()
    ev.preventDefault()
    confirmDisableWithExceptions(exceptions)
  }, true)
  host.appendChild(sw.el)
}

// 当前显式 enabled:true 的目标覆盖（全局关掉后它们仍会注入 = 例外）
function activeExceptions() {
  const out = []
  for (const key of Object.keys(state.targets)) {
    const ov = state.targets[key]
    if (ov && typeof ov === "object" && ov.enabled === true) {
      out.push({ key: key, name: targetDisplayName(key) })
    }
  }
  return out
}

function targetDisplayName(key) {
  const sep = key.indexOf(":")
  const kind = key.slice(0, sep)
  const id = key.slice(sep + 1)
  const kindName = kind === "provider" ? "供应商" : kind === "agent" ? "Agent" : "模型"
  return kindName + " " + id
}

// 确认对话框：保留例外 / 同时关闭它们 / 取消
function confirmDisableWithExceptions(exceptions) {
  const overlay = document.createElement("div")
  overlay.className = "dlg-overlay"
  const box = document.createElement("div")
  box.className = "dlg"
  box.setAttribute("role", "dialog")
  box.setAttribute("aria-modal", "true")
  box.setAttribute("aria-label", "关闭总开关")

  const title = document.createElement("div")
  title.className = "dlg-title"
  title.textContent = "关闭总开关？"
  box.appendChild(title)

  const body = document.createElement("div")
  body.className = "dlg-body"
  const names = exceptions.map((e) => e.name).join("、")
  body.textContent = exceptions.length + " 个目标设为「开」，关闭总开关后它们仍会注入：" + names + "。"
  box.appendChild(body)

  const btns = document.createElement("div")
  btns.className = "dlg-btns"
  box.appendChild(btns)
  const mk = (text, cls, fn) => {
    const b = document.createElement("button")
    b.type = "button"
    b.className = cls
    b.textContent = text
    b.addEventListener("click", fn)
    btns.appendChild(b)
    return b
  }
  mk("取消", "ghost", () => overlay.remove())
  mk("同时关闭它们", "ghost", () => {
    for (const e of exceptions) {
      const ov = state.targets[e.key]
      if (ov && typeof ov === "object") ov.enabled = false
      else state.targets[e.key] = { enabled: false }
    }
    instances.enabled.write(false)
    onChange()
    updateExceptionBar()
    // 卡片三态显示与 state 同步：重建两个目标面板
    renderProvidersPanel()
    renderAgentsPanel()
    overlay.remove()
    toast("总开关与例外已全部关闭", "ok")
  })
  const keep = mk("保留例外", "primary", () => {
    instances.enabled.write(false)
    onChange()
    updateExceptionBar()
    overlay.remove()
    toast("总开关已关；" + exceptions.length + " 个例外仍生效", "warn", 4200)
  })
  overlay.appendChild(box)
  document.body.appendChild(overlay)
  overlay.addEventListener("click", (ev) => { if (ev.target === overlay) overlay.remove() })
  keep.focus()
}

// 黄条：总开关关闭 + 存在 enabled:true 例外时常驻显示
let exceptionBarEl = null
function updateExceptionBar() {
  let bar = exceptionBarEl
  if (!bar) {
    bar = document.createElement("div")
    bar.className = "excbar"
    bar.setAttribute("role", "alert")
    exceptionBarEl = bar
    const lede = document.querySelector(".lede")
    if (lede && lede.nextSibling) lede.parentNode.insertBefore(bar, lede.nextSibling)
    else if (lede) lede.parentNode.appendChild(bar)
    else document.querySelector(".wrap").prepend(bar)
  }
  const off = !instances.enabled || !instances.enabled.read ? true : !instances.enabled.read()
  const exceptions = activeExceptions()
  if (off && exceptions.length) {
    bar.textContent = "⚠ 总开关已关，但 " + exceptions.length + " 个例外仍生效：" +
      exceptions.map((e) => e.name).join("、")
    bar.hidden = false
  } else {
    bar.hidden = true
  }
}

function mountSettings() {
  const host = $("panel-settings")
  host.textContent = ""

  // ── 总开关已在表头（mountHeaderSwitch）——这里只留说明卡 ──
  const card0 = scard("插件", "总开关在页面顶部标题栏。关掉后中间件两个 hook 都不动，请求原样放行；供应商 / agent 目标里的 enabled 覆盖可以单独救活某个目标（合并顺序：全局 ← agent ← model ← provider）。")
  host.appendChild(card0)

  // ── 全局默认注入 ──
  const card2 = scard("全局默认注入", "所有没有被目标覆盖的请求都用这份默认配置。")

  const selBody = srow(card2, {
    key: "selected", label: "载荷",
    hint: "勾选即加入；勾选顺序 = 拼接顺序（行内序号徽标），↑ ↓ 调整。一次请求只注入一次（整块）。",
  })
  const selNote = document.createElement("div")
  selNote.className = "empty"
  selBody.appendChild(selNote)
  const selRows = payloadRows(selBody, () => {
    // 全局 selected 活数组：借用实例闭包
    return globalSelected
  }, { note: selNote, emptyNote: "未勾选载荷 → 不注入任何东西" })
  instances.selected = {
    read: () => globalSelected.slice(),
    write: (v) => {
      globalSelected = uniq(asArray(v).map((x) => x.trim()).filter(Boolean))
      selRows.refresh()
    },
    refresh: selRows.refresh,
  }

  const sepBody = srow(card2, { key: "separator", label: "载荷连接符", hint: "多个载荷之间的连接文本，默认 \\n\\n（一个空行）。换行写成 \\n。" })
  instances.separator = makeEscaped({ key: "separator", def: "\n\n" }, "\n\n")
  sepBody.appendChild(instances.separator.el)

  const posBody = srow(card2, { key: "position", label: "插入位置", hint: "prepend 放在已有系统提示词前面（默认，前缀稳定利于缓存）；append 放后面。" })
  instances.position = makeEnum({ key: "position", def: "prepend", options: [["prepend", "最前面"], ["append", "最后面"]] }, "prepend")
  posBody.appendChild(instances.position.el)

  const ovBody = srow(card2, { key: "override", label: "覆盖已有系统提示词", hint: "开：请求里已有系统提示词也照样注入（按位置拼接）。关：已有系统提示词的请求直接跳过。" })
  instances.override = makeSwitch({ key: "override", label: "覆盖已有系统提示词" }, true)
  ovBody.appendChild(instances.override.el)

  const cacheBody = srow(card2, { key: "cache", label: "anthropic 缓存断点", hint: "默认关：不挂断点，system 保持字符串形态，兼容性最好。开：anthropic 协议下给注入块挂 cache_control（上限 4 个断点），system 会变成块数组。" })
  instances.cache = makeSwitch({ key: "cache", label: "anthropic 缓存断点" }, false)
  cacheBody.appendChild(instances.cache.el)

  const modelsBody = srow(card2, { key: "models", label: "模型筛选", hint: "留空 = 全部模型。逗号分隔，按下面的匹配方式判定（全局筛选，与 model:<前缀> 目标相互独立）。", placeholder: "gpt-4, claude-sonnet", modelList: true })
  instances.models = makeCsvList({ key: "models", modelList: true, placeholder: "gpt-4, claude-sonnet" }, [])
  modelsBody.appendChild(instances.models.el)

  const mmBody = srow(card2, { key: "model_match", label: "模型匹配方式", hint: "prefix 前缀匹配；exact 完全相等。" })
  instances.model_match = makeEnum({ key: "model_match", def: "prefix", options: [["prefix", "前缀"], ["exact", "精确"]] }, "prefix")
  mmBody.appendChild(instances.model_match.el)
  host.appendChild(card2)

  // ── 高级全局筛选（收起） ──
  const adv = document.createElement("details")
  adv.className = "scard"
  adv.style.padding = "10px 16px"
  const advSummary = document.createElement("summary")
  advSummary.style.cursor = "pointer"
  advSummary.style.fontSize = "13.5px"
  advSummary.style.fontWeight = "650"
  advSummary.textContent = "高级全局筛选（供应商定向 / agent 白名单与排除）"
  adv.appendChild(advSummary)
  const advHint = document.createElement("div")
  advHint.className = "fhint"
  advHint.textContent = "这些是全局过滤器（不是按目标覆盖）。供应商定向留空 = 全部供应商走 onRequest；非空 = 只对它们生效（走 onProvider）。"
  adv.appendChild(advHint)

  const provBody = srow(adv, { key: "providers", label: "供应商定向", hint: "全局供应商白名单（区别于供应商页的按目标覆盖）。" })
  instances.providers = tagField(provBody, { key: "providers", type: "providers", label: "供应商定向", hint: "" })
  const agBody = srow(adv, { key: "agents", label: "只对这些 agent 生效", hint: "全局 agent 白名单；留空 = 全部。优先于排除表。" })
  instances.agents = tagField(agBody, { key: "agents", type: "list", agentList: true, label: "只对这些 agent 生效", hint: "" })
  const agoffBody = srow(adv, { key: "agents_off", label: "排除这些 agent", hint: "全局 agent 排除表。" })
  instances.agents_off = tagField(agoffBody, { key: "agents_off", type: "list", agentList: true, label: "排除这些 agent", hint: "" })
  host.appendChild(adv)

  // ── 自定义载荷 ──
  const card3 = scard("自定义载荷", "粘贴文本 + 起个名字即可加入，选中时用 custom:<id>。存在 plugins.json 里，不写文件。")
  const customBody = srow(card3, { key: "custom", label: "自定义载荷", hint: "上限 " + LIMITS.customMaxCount + " 条 / 单条 " + LIMITS.customMaxChars.toLocaleString() + " 字符，超限整条拒绝。" })
  instances.custom = buildCustomEditor(customBody)
  host.appendChild(card3)

  // ── 信息 ──
  const card4 = scard("信息")
  const info = document.createElement("div")
  info.style.padding = "8px 0 12px"
  info.dataset.role = "info"

  const kv = (k, v) => {
    const row = document.createElement("div")
    row.className = "kv"
    const kk = document.createElement("span")
    kk.className = "k"
    kk.textContent = k
    const vv = document.createElement("span")
    vv.className = "v"
    vv.textContent = v
    row.appendChild(kk)
    row.appendChild(vv)
    info.appendChild(row)
    return vv
  }
  kv("插件版本", "v" + VERSION)
  if (PACK && typeof PACK === "object") {
    kv("载荷包来源", String(PACK.source || "—"))
    kv("载荷包版本", String(PACK.version || "—") + " · " + (PACK.count != null ? PACK.count + " 个载荷" : ""))
    kv("同步时间", String(PACK.syncedAt || "—"))
  } else {
    kv("载荷包", "page/payloads.js 未携带 pack 元数据（旧构建产物）")
  }
  const usageRow = kv("今日调用", "…")
  usageRow.dataset.role = "usage"
  usageRow.classList.add("hidden")

  const cmd = document.createElement("details")
  cmd.className = "cmd"
  const summary = document.createElement("summary")
  summary.textContent = "命令行等效写法"
  cmd.appendChild(summary)
  const pre1 = document.createElement("pre")
  pre1.id = "cmd1"
  const pre2 = document.createElement("pre")
  pre2.textContent = "novadesk plugin options hangong --reset"
  cmd.appendChild(pre1)
  cmd.appendChild(pre2)
  info.appendChild(cmd)
  card4.appendChild(info)
  host.appendChild(card4)
}

/** 全局 selected 的活数组（payloadRows 直接就地修改） */
let globalSelected = []

function buildCustomEditor(host) {
  const list = document.createElement("div")
  list.className = "clist"
  host.appendChild(list)

  const box = document.createElement("div")
  box.className = "addbox"
  host.appendChild(box)

  const nameRow = document.createElement("div")
  nameRow.className = "arow"
  const name = document.createElement("input")
  name.type = "text"
  name.placeholder = "名字（载荷清单里显示）"
  nameRow.appendChild(name)
  box.appendChild(nameRow)

  const area = document.createElement("textarea")
  area.placeholder = "把载荷正文粘贴到这里，然后点下面的「添加」。只存在 plugins.json 里，不写任何文件。"
  box.appendChild(area)

  const count = document.createElement("div")
  count.className = "count"
  box.appendChild(count)

  const actions = document.createElement("div")
  actions.className = "arow"
  actions.style.marginTop = "8px"
  const addBtn = document.createElement("button")
  addBtn.type = "button"
  addBtn.textContent = "添加"
  const hint = document.createElement("span")
  hint.className = "empty"
  hint.style.margin = "0"
  actions.appendChild(addBtn)
  actions.appendChild(hint)
  box.appendChild(actions)

  function meter() {
    const n = area.value.length
    const over = n > LIMITS.customMaxChars
    count.textContent = n.toLocaleString() + " / " + LIMITS.customMaxChars.toLocaleString() + " 字符" + (over ? "（超限）" : "")
    count.style.color = over ? "var(--accent)" : ""
    addBtn.disabled = over || !area.value.trim()
  }
  area.addEventListener("input", meter)
  meter()

  function renderList() {
    list.textContent = ""
    if (!state.custom.length) {
      const e = document.createElement("div")
      e.className = "empty"
      e.textContent = "还没有自定义载荷。"
      list.appendChild(e)
      return
    }
    state.custom.forEach((c, i) => {
      const row = document.createElement("div")
      row.className = "crow"
      const nm = document.createElement("div")
      nm.className = "cname"
      nm.textContent = c.name
      nm.title = c.name
      const meta = document.createElement("span")
      meta.className = "cmeta"
      meta.textContent = "custom:" + c.id + " · " + fmtChars(c.text.length)
      const del = document.createElement("button")
      del.type = "button"
      del.textContent = "删除"
      del.addEventListener("click", () => removeAt(i))
      row.appendChild(nm)
      row.appendChild(meta)
      row.appendChild(del)
      list.appendChild(row)
    })
  }

  function slug(text) {
    const base = String(text)
      .toLowerCase()
      .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 32)
    return base || "item"
  }

  function uniqueId(text) {
    const base = slug(text)
    let id = base
    let n = 2
    const taken = {}
    for (const c of state.custom) taken[c.id] = true
    while (hasOwn(taken, id)) id = base + "-" + n++
    return id
  }

  function refreshPayloadRows() {
    if (instances.selected && instances.selected.refresh) instances.selected.refresh()
    renderProvidersPanel()
    renderAgentsPanel()
  }

  function removeAt(i) {
    const gone = state.custom[i]
    state.custom.splice(i, 1)
    globalSelected = globalSelected.filter((id) => id !== "custom:" + gone.id)
    for (const key of Object.keys(state.targets)) {
      const ov = state.targets[key]
      if (Array.isArray(ov.selected)) ov.selected = ov.selected.filter((id) => id !== "custom:" + gone.id)
    }
    renderList()
    refreshPayloadRows()
    onChange()
  }

  addBtn.addEventListener("click", () => {
    const text = area.value
    if (!text.trim()) return toast("正文是空的", "warn")
    if (text.length > LIMITS.customMaxChars) {
      return toast("单条上限 " + LIMITS.customMaxChars.toLocaleString() + " 字符，当前 " + text.length.toLocaleString() + "，请拆分后再添加", "warn", 5000)
    }
    if (state.custom.length >= LIMITS.customMaxCount) {
      return toast("最多 " + LIMITS.customMaxCount + " 条自定义载荷，先删掉一条再加", "warn", 5000)
    }
    const id = uniqueId(name.value.trim() || "custom")
    state.custom.push({ id, name: name.value.trim() || id, text })
    area.value = ""
    name.value = ""
    meter()
    renderList()
    refreshPayloadRows()
    onChange()
    toast("已添加「" + id + "」")
  })

  renderList()
  return {
    read: () => state.custom.map((c) => ({ id: c.id, name: c.name, text: c.text })),
    write: (v) => {
      state.custom = normalizeCustom(v)
      renderList()
    },
  }
}

/* ─────────────────────────── 表单 ⇄ options ─────────────────────────── */

function readOptions() {
  return {
    enabled: instances.enabled.read(),
    selected: instances.selected.read(),
    separator: instances.separator.read(),
    override: instances.override.read(),
    position: instances.position.read(),
    cache: instances.cache.read(),
    models: instances.models.read(),
    model_match: instances.model_match.read(),
    providers: instances.providers.read(),
    agents: instances.agents.read(),
    agents_off: instances.agents_off.read(),
    custom: instances.custom.read(),
    targets: readTargets(),
  }
}

function readTargets() {
  const out = {}
  for (const key of Object.keys(state.targets).sort()) {
    const ov = normalizeOneOverride(state.targets[key])
    if (Object.keys(ov).length) out[key] = ov
  }
  return out
}

function writeOptions(o) {
  o = o || {}
  const get = (k, d) => (hasOwn(o, k) ? o[k] : d)
  instances.enabled.write(get("enabled", true))
  instances.selected.write(get("selected", []))
  instances.separator.write(get("separator", "\n\n"))
  instances.override.write(get("override", true))
  instances.position.write(get("position", "prepend"))
  instances.cache.write(get("cache", false))
  instances.models.write(get("models", []))
  instances.model_match.write(get("model_match", "prefix"))
  instances.providers.write(get("providers", []))
  instances.agents.write(get("agents", []))
  instances.agents_off.write(get("agents_off", []))
  instances.custom.write(get("custom", []))
  state.targets = normalizeTargetsOption(get("targets", {}))
  state.expanded = {}
  renderProvidersPanel()
  renderAgentsPanel()
}

function isDirty() {
  const now = normalizeOptions(readOptions())
  const base = normalizeOptions(loaded)
  for (const k of OPTION_FIELDS) {
    if (!sameValue(now[k], base[k])) return true
  }
  return false
}

/* ─────────────────────────── 状态栏 ─────────────────────────── */

function summarize() {
  const o = normalizeOptions(readOptions())
  if (!o.enabled) return "总开关关闭 · 不注入"
  const bits = []
  bits.push(o.selected.length ? o.selected.length + " 段载荷" : "未选载荷")
  bits.push(o.providers.length ? "供应商 " + o.providers.join("/") : "全部供应商")
  bits.push(o.models.length ? "模型 " + (o.model_match === "exact" ? "=" : "前缀 ") + o.models.join("/") : "全部模型")
  if (o.agents.length) bits.push("agent " + o.agents.join("/"))
  if (o.agents_off.length) bits.push("排除 " + o.agents_off.join("/"))
  const targetKeys = Object.keys(o.targets)
  if (targetKeys.length) bits.push("目标覆盖 " + targetKeys.length + " 个")
  return bits.join(" · ")
}

function commandPreview() {
  const o = normalizeOptions(readOptions())
  const slim = {}
  for (const k of Object.keys(o)) {
    const v = o[k]
    if (typeof v === "string" && v.length > 60) slim[k] = "<" + v.length + " 字符>"
    else if (Array.isArray(v) && v.length && typeof v[0] === "object" && v[0] && v[0].text) {
      slim[k] = v.map((c) => ({ id: c.id, name: c.name, text: "<" + c.text.length + " 字符>" }))
    } else slim[k] = v
  }
  return "novadesk plugin options hangong '" + JSON.stringify(slim) + "'"
}

function updateBar() {
  const dirty = isDirty()
  const save = $("save")
  const reset = $("reset")
  const connected = bridgeReady()
  save.disabled = !dirty || !connected
  reset.disabled = !dirty
  const dirtyBit = dirty ? (connected ? "● 未保存（1 秒静默后自动写回）· " : "● 未保存（桥接不可用）· ") : ""
  const savedBit = !dirty && lastSavedAt ? "已保存 " + new Date(lastSavedAt).toLocaleTimeString() + " · " : ""
  $("stat").textContent = dirtyBit + savedBit + summarize()
  const cmd1 = $("cmd1")
  if (cmd1) cmd1.textContent = commandPreview()
  updateExceptionBar()
}

/* ─────────────────────────── toast ─────────────────────────── */

function toast(text, kind, ms) {
  const t = $("toast")
  t.textContent = text
  t.className = "toast show " + (kind || "")
  clearTimeout(toast._h)
  toast._h = setTimeout(() => {
    t.className = "toast"
  }, ms || 2800)
}

/* ─────────────────────────── 保存（防抖 + 限速） ─────────────────────────── */

const SAVE_DEBOUNCE_MS = 1000
const SET_MIN_INTERVAL_MS = 1050 // novadesk.options.set 每秒最多一次，留 50ms 余量

let saveTimer = 0
let saveQueued = false
let settingInFlight = false
let lastSetAt = 0
let lastSavedAt = 0

function onChange() {
  saveQueued = true
  updateBar()
  if (saveTimer) clearTimeout(saveTimer)
  saveTimer = setTimeout(() => runPersist(false), SAVE_DEBOUNCE_MS)
}

function bridgeReady() {
  return typeof window.novadesk === "object" && window.novadesk && typeof window.novadesk.options === "object"
}

async function runPersist(manual) {
  if (saveTimer) {
    clearTimeout(saveTimer)
    saveTimer = 0
  }
  if (!saveQueued || settingInFlight) return
  if (!bridgeReady()) return // 独立预览：不写回，状态栏提示

  const wait = lastSetAt + SET_MIN_INTERVAL_MS - Date.now()
  if (wait > 0) await new Promise((r) => setTimeout(r, wait))
  if (!saveQueued || settingInFlight) return

  const next = normalizeOptions(readOptions())
  saveQueued = false
  settingInFlight = true
  try {
    const got = await window.novadesk.options.set(next)
    lastSetAt = Date.now()
    lastSavedAt = Date.now()
    const written = got && typeof got === "object" ? got : next
    loaded = written
    // 网关返回与发送不一致（合并/归一过）→ 重放界面；一致则不打扰正在编辑的焦点
    if (!sameValue(normalizeOptions(written), normalizeOptions(next))) {
      writeOptions(written)
    }
    $("stat").textContent = "已保存 " + new Date().toLocaleTimeString() + " · " + summarize()
    if (manual) toast("已保存，下一个请求即生效", "ok")
  } catch (e) {
    saveQueued = true // 失败保留待写状态，下次改动 / 再点保存会重试
    toast("写入失败：" + e + " —— 命令行等效写法见设置页", "warn", 6000)
  } finally {
    settingInFlight = false
    updateBar()
    if (saveQueued) onChange() // 写入期间又有改动 → 重新排队
  }
}

/* ─────────────────────────── 选项卡 ─────────────────────────── */

function selectTab(id) {
  activeTab = id
  for (const def of TAB_DEFS) {
    const btn = $("tab-" + def.id)
    const panel = $("panel-" + def.id)
    const on = def.id === id
    btn.setAttribute("aria-selected", on ? "true" : "false")
    btn.tabIndex = on ? 0 : -1
    panel.hidden = !on
  }
  updateBar()
}

function mountTabs() {
  for (const def of TAB_DEFS) {
    $("tab-" + def.id).addEventListener("click", () => selectTab(def.id))
  }
  $("tablist").addEventListener("keydown", (e) => {
    let i = TAB_DEFS.findIndex((d) => d.id === activeTab)
    if (e.key === "ArrowRight") i = (i + 1) % TAB_DEFS.length
    else if (e.key === "ArrowLeft") i = (i - 1 + TAB_DEFS.length) % TAB_DEFS.length
    else if (e.key === "Home") i = 0
    else if (e.key === "End") i = TAB_DEFS.length - 1
    else return
    e.preventDefault()
    selectTab(TAB_DEFS[i].id)
    $("tab-" + TAB_DEFS[i].id).focus()
  })
}

/* ─────────────────────────── 桥接 ─────────────────────────── */

async function refreshProviders() {
  if (typeof window.novadesk !== "object" || typeof window.novadesk.read !== "function") {
    state.providersPending = false
    return
  }
  state.providersPending = true
  if (activeTab === "providers") renderProvidersPanel()
  let list
  try {
    list = await window.novadesk.read("providers:list")
  } catch (e) {
    state.providersPending = false
    state.providersSource = "snapshot"
    state.providersFallbackNotice = String(e)
    if (activeTab === "providers") renderProvidersPanel()
    console.info("[hangong] providers:list 读取失败，回退静态表：", String(e))
    return
  }
  state.providersPending = false
  if (!Array.isArray(list) || !list.length) {
    state.providersSource = "snapshot"
    console.info("[hangong] providers:list 返回空，保留快照")
    if (activeTab === "providers") renderProvidersPanel()
    return
  }
  // read 结果是运行时真值：直接覆盖快照
  knownProviders = list
    .filter((p) => p && typeof p.id === "string" && p.id)
    .map((p) => ({ id: p.id, name: typeof p.name === "string" && p.name ? p.name : p.id }))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  state.providersSource = "runtime"
  state.providersFallbackNotice = ""
  if (instances.providers && instances.providers.refresh) instances.providers.refresh()
  renderProvidersPanel()
}

/** usage:summary → 取一个「请求数」；结构拿不准就藏起来（读失败也藏起来） */
function pickUsageNumber(v) {
  if (typeof v === "number" && isFinite(v)) return v
  if (!v || typeof v !== "object") return null
  const tryKeys = (obj) => {
    for (const k of ["requests", "calls", "count", "total", "requestsToday", "hits"]) {
      if (obj && typeof obj[k] === "number" && isFinite(obj[k])) return obj[k]
    }
    return null
  }
  let n = tryKeys(v)
  if (n !== null) return n
  if (v.today && typeof v.today === "object") n = tryKeys(v.today)
  return n
}

async function refreshUsage() {
  const el = document.querySelector('[data-role="usage"]')
  if (!el) return
  if (typeof window.novadesk !== "object" || typeof window.novadesk.read !== "function") return
  let v
  try {
    v = await window.novadesk.read("usage:summary", { period: "today" })
  } catch {
    return // 读失败 → 隐藏（不报错）
  }
  const n = pickUsageNumber(v)
  if (n === null) return
  el.textContent = String(n) + " 个请求"
  el.classList.remove("hidden")
}

async function initBridge() {
  if (!bridgeReady()) {
    $("bridgeText").textContent = "独立预览 · 桥接不可用"
    return
  }

  try {
    const meta = await window.novadesk.ready
    if (meta && meta.dark !== undefined) {
      document.documentElement.dataset.theme = meta.dark ? "dark" : "light"
    }
    if (typeof window.novadesk.onTheme === "function") {
      window.novadesk.onTheme((t) => {
        if (t && t.dark !== undefined) {
          document.documentElement.dataset.theme = t.dark ? "dark" : "light"
        }
      })
    }
  } catch {
    /* 主题拿不到不影响功能 */
  }

  try {
    loaded = (await window.novadesk.options.get()) || {}
    writeOptions(loaded)
    updateBar()
    $("bridge").classList.add("on")
    $("bridgeText").textContent = "桥接已连接"
  } catch (e) {
    $("bridgeText").textContent = "配置读取失败"
    toast("options.get 失败：" + e, "warn", 5000)
  }

  refreshProviders()
  refreshUsage()
}

/* ─────────────────────────── 启动 ─────────────────────────── */

async function main() {
  $("ver").textContent = "v" + VERSION

  mountHeaderSwitch()
  mountTabs()
  mountSettings()

  // 先用默认值渲染，桥接失败也有一份可用界面
  writeFormDefaults()
  selectTab("providers")
  updateBar()

  $("save").addEventListener("click", () => runPersist(true))
  $("reset").addEventListener("click", () => {
    if (saveTimer) {
      clearTimeout(saveTimer)
      saveTimer = 0
    }
    saveQueued = false
    writeOptions(loaded)
    updateBar()
    toast("已还原为当前生效配置")
  })
  document.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
      e.preventDefault()
      if (!$("save").disabled) runPersist(true)
    }
  })

  await initBridge()
}

function writeFormDefaults() {
  writeOptions({})
}

main()
