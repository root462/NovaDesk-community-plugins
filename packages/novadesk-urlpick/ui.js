// The UI of the plugin's own service: it reads /api/state, edits a draft of
// the config and saves it to the plugin's own file. No build step, no
// dependencies.

const FIELDS = [
  ["intervalSec", "探测间隔（秒）", 15, 3600],
  ["timeoutMs", "单次超时（毫秒）", 500, 30000],
  ["switchGainPct", "切换增益（%）", 1, 95],
  ["confirmRounds", "连续确认轮数", 1, 20],
  ["cooldownSec", "切换冷却（秒）", 0, 86400],
  ["failRounds", "判定失败轮数", 1, 10],
  ["concurrency", "并发探测数", 1, 8],
  ["maxSamples", "每 URL 样本数", 3, 50],
]

const $ = (id) => document.getElementById(id)

// The service may be reached at its own address (the panel's frame is sent
// straight to 127.0.0.1:port) or under novadesk's page path (a browser,
// /_novadesk/plugin/<token>/_novadesk/service/). Paths are therefore taken
// relative to wherever this document is, never from the root.
const BASE = location.pathname.endsWith("/") ? location.pathname : `${location.pathname}/`
// The API wants the token this host put into this page's HTML; a page of
// another site cannot read it, so it cannot use the API.
const TOKEN = document.querySelector('meta[name="urlpick-token"]')?.content || ""

// The window's bridge is there when novadesk's panel sent this frame here: it
// paints novadesk's theme and tells the window how tall the panel draws.
const bridge = window.novadesk || null
if (bridge) document.documentElement.dataset.mode = "panel"

let server = null
let draft = null
let dirty = false
let offline = false
let timer = null
let saving = false

function el(tag, props = {}, children = []) {
  const node = document.createElement(tag)
  for (const [key, value] of Object.entries(props)) {
    if (key === "class") node.className = value
    else if (key === "text") node.textContent = value
    else if (key.startsWith("on")) node.addEventListener(key.slice(2), value)
    else if (value !== false && value !== null && value !== undefined) node.setAttribute(key, value)
  }
  for (const child of [].concat(children)) {
    if (child === null || child === undefined || child === false) continue
    node.append(child.nodeType ? child : document.createTextNode(String(child)))
  }
  return node
}

// setChildren is replaceChildren without the holes: a null or false is left
// out rather than drawn as the word "null".
function setChildren(node, ...children) {
  node.replaceChildren(...children.flat().filter((c) => c !== null && c !== undefined && c !== false))
}

async function api(path, options = {}) {
  const headers = { "x-urlpick-token": TOKEN }
  if (options.body) headers["content-type"] = "application/json"
  const res = await fetch(BASE + String(path).replace(/^\/+/, ""), { ...options, headers })
  if (res.status === 403) {
    // the host that served this page is gone and another one answers with a
    // token of its own: this document is loaded again, once
    if (!location.hash) {
      location.hash = "again"
      location.reload()
    }
    throw new Error("需要重新载入页面")
  }
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`)
  return data
}

function toast(message, isError) {
  const node = $("toast")
  node.textContent = message
  node.classList.toggle("bad", !!isError)
  node.classList.add("show")
  clearTimeout(node.dataset.timer)
  node.dataset.timer = String(setTimeout(() => node.classList.remove("show"), 2800))
}

function median(list) {
  const xs = (list || []).filter((n) => Number.isFinite(n)).sort((a, b) => a - b)
  if (!xs.length) return null
  const mid = xs.length >> 1
  return xs.length % 2 ? xs[mid] : Math.round((xs[mid - 1] + xs[mid]) / 2)
}

function ago(ms, now) {
  if (!ms) return "从未"
  const seconds = Math.max(0, Math.round((now - ms) / 1000))
  if (seconds < 60) return `${seconds} 秒前`
  if (seconds < 3600) return `${Math.round(seconds / 60)} 分钟前`
  return `${Math.round(seconds / 3600)} 小时前`
}

function markDirty() {
  dirty = true
  renderChrome()
}

// ---- chrome: status line, banner, buttons ---------------------------------

function renderChrome() {
  const status = $("status")
  const save = $("save")
  save.hidden = !dirty
  save.disabled = saving
  if (!server) {
    status.textContent = offline ? "本地服务没有响应，正在重试…" : "读取中…"
    return
  }
  const dot = el("span", { class: `dot ${offline ? "off" : server.busy ? "busy" : "on"}` })
  const parts = [
    offline ? "本地服务没有响应，正在重试…" : server.busy ? "正在探测…" : "空闲",
    `上次探测 ${ago(server.state.lastRoundAt, server.now)}`,
    `第 ${server.state.rounds || 0} 轮`,
  ]
  setChildren(
    status,
    dot,
    el("span", { text: parts.join(" · ") }),
    dirty ? el("span", { text: " · 有未保存的修改" }) : null,
    server.lastError ? el("span", { text: ` · 出错：${server.lastError}` }) : null,
  )

  const banner = $("banner")
  const lines = []
  if (server.configSource === "seed") {
    lines.push("现在的配置是按 novadesk 现有的 provider 猜的，还没有保存过。")
  }
  if (!server.providersFile) lines.push("找不到 novadesk 的 providers.json。")
  banner.hidden = !lines.length
  if (lines.length) {
    setChildren(
      banner,
      el("span", { text: lines.join(" ") }),
      server.configSource === "seed"
        ? el("button", { class: "btn small", type: "button", text: "保存这份配置", onclick: save })
        : null,
    )
  }
  $("foot").textContent = server.dataDir ? `配置与状态：${server.dataDir}` : ""
}

// ---- tuning ---------------------------------------------------------------

function renderFields() {
  const box = $("fields")
  box.replaceChildren()
  for (const [key, label, min, max] of FIELDS) {
    const input = el("input", {
      type: "number",
      min,
      max,
      step: 1,
      value: draft[key],
      oninput: (event) => {
        draft[key] = Number(event.target.value)
        markDirty()
      },
    })
    box.append(el("label", { class: "field" }, [el("span", { text: label }), input]))
  }
  const toggle = el("input", {
    type: "checkbox",
    onchange: (event) => {
      draft.autoSwitch = event.target.checked
      markDirty()
    },
  })
  toggle.checked = !!draft.autoSwitch
  box.append(el("label", { class: "switch" }, [toggle, el("span", { text: "自动切换（关掉后只探测，不改任何 URL）" })]))
}

// ---- providers ------------------------------------------------------------

function providerStats(id) {
  return server?.state?.providers?.[id] || { urls: {} }
}

function renderProvider(id, entry) {
  const stats = providerStats(id)
  const current = stats.current || server?.chats?.[id] || ""
  const enabled = entry.urls.filter((u) => u.enabled).map((u) => u.url)
  const scores = entry.urls.map((u) => median(stats.urls?.[u.url]?.samples))
  const known = scores.filter((n) => n !== null)
  const worst = known.length ? Math.max(...known) : 0
  const best = known.length ? Math.min(...known) : null

  const chips = []
  if (stats.missing) chips.push(el("span", { class: "chip bad", text: "novadesk 里没有这个 provider" }))
  else if (!entry.urls.length) chips.push(el("span", { class: "chip warn", text: "还没有 URL" }))
  else if (!enabled.includes(current)) chips.push(el("span", { class: "chip warn", text: "当前 URL 不在列表里，不动它" }))
  else chips.push(el("span", { class: "chip ok", text: "受管" }))
  if (stats.lastDecision) chips.push(el("span", { class: "chip", text: `上次判断：${stats.lastDecision}` }))
  if (stats.lastSwitchAt) {
    chips.push(el("span", { class: "chip", text: `上次切换 ${ago(stats.lastSwitchAt, server.now)}（${stats.lastSwitchReason || "?"}）` }))
  }
  if (stats.lastError) chips.push(el("span", { class: "chip bad", text: `写回失败：${stats.lastError}` }))

  const head = el("div", { class: "p-head" }, [
    el("div", {}, [
      el("div", { class: "p-id" }, [el("h3", { text: id })]),
      el("p", { class: "p-cur" }, [
        el("span", { text: "当前：" }),
        el("b", { text: current || "—" }),
      ]),
    ]),
    el("button", {
      class: "btn small danger",
      type: "button",
      text: "移除",
      onclick: () => {
        delete draft.providers[id]
        markDirty()
        render()
      },
    }),
  ])

  const rows = entry.urls.map((item, index) => {
    const stat = stats.urls?.[item.url] || {}
    const isCurrent = item.url === current
    const score = scores[index]
    const down = (stat.fails || 0) > 0
    const width = score === null || !worst ? 0 : Math.max(4, Math.round((score / worst) * 100))
    const barClass = down ? "down" : isCurrent ? "cur" : score !== null && score === best ? "best" : ""
    const input = el("input", {
      class: "url",
      type: "text",
      value: item.url,
      spellcheck: "false",
      oninput: (event) => {
        item.url = event.target.value.trim()
        markDirty()
      },
    })
    const on = el("input", {
      type: "checkbox",
      onchange: (event) => {
        item.enabled = event.target.checked
        markDirty()
        render()
      },
    })
    on.checked = !!item.enabled
    return el("tr", { class: `${isCurrent ? "current" : ""} ${item.enabled ? "" : "off"}` }, [
      el("td", {}, [on]),
      el("td", {}, [input]),
      el("td", { class: "num" }, [
        el("div", { class: "lat" }, [
          el("div", { class: `bar ${barClass}` }, [el("i", { style: `width:${width}%` })]),
          el("span", { class: `ms ${score === null ? "none" : ""}`, text: score === null ? "—" : `${score} ms` }),
        ]),
      ]),
      el("td", {
        class: `state ${down ? "bad" : ""}`,
        text: stat.error
          ? stat.error
          : stat.status
            ? `HTTP ${stat.status}${stat.last === undefined ? "" : ` · ${stat.last} ms`}`
            : "—",
      }),
      el("td", { class: "act" }, [
        el("button", {
          class: "btn small",
          type: "button",
          text: "使用",
          title: "把这个 provider 的 Base URL 换成它",
          disabled: isCurrent || !item.url,
          onclick: () => applyNow(id, item.url),
        }),
        el("button", {
          class: "btn small danger",
          type: "button",
          text: "删除",
          onclick: () => {
            entry.urls.splice(index, 1)
            markDirty()
            render()
          },
        }),
      ]),
    ])
  })

  const table = el("table", {}, [
    el("thead", {}, [
      el("tr", {}, [
        el("th", { text: "启用" }),
        el("th", { text: "Base URL" }),
        el("th", { class: "num", text: "中位延时" }),
        el("th", { text: "状态" }),
        el("th", { text: "" }),
      ]),
    ]),
    el("tbody", {}, rows),
  ])

  return el("section", { class: "card" }, [
    head,
    chips.length ? el("div", { class: "chips" }, chips) : null,
    entry.urls.length ? el("div", { class: "tablebox" }, [table]) : el("p", { class: "empty", text: "这个 provider 还没有 URL。" }),
    el("div", { class: "row", style: "margin-top:10px" }, [
      el("button", {
        class: "btn small",
        type: "button",
        text: "+ 添加 URL",
        onclick: () => {
          entry.urls.push({ url: "", enabled: true })
          markDirty()
          render()
        },
      }),
    ]),
  ])
}

function render() {
  renderChrome()
  if (!draft) return
  renderFields()
  const main = $("providers")
  const ids = Object.keys(draft.providers)
  $("import").hidden = !Object.keys(server?.chats || {}).length
  if (!ids.length) {
    main.replaceChildren(
      el("section", { class: "card" }, [
        el("p", {
          class: "empty",
          text: "还没有 provider。点下面的“从 novadesk 导入”，或自己填一个 provider id。",
        }),
      ]),
    )
    return
  }
  main.replaceChildren(...ids.map((id) => renderProvider(id, draft.providers[id])))
}

// ---- actions --------------------------------------------------------------

async function refresh(force) {
  try {
    server = await api("/api/state")
    offline = false
    if (!draft || !dirty || force) {
      draft = structuredClone(server.config || { providers: {} })
      draft.providers ||= {}
      dirty = false
      render()
    } else {
      renderChrome()
    }
  } catch (err) {
    // the host may be restarting (every saved option restarts it): keep the
    // draft and try again soon
    offline = true
    renderChrome()
    if (force) toast(`读取状态失败：${err.message}`, true)
  }
  schedule()
}

function schedule() {
  clearTimeout(timer)
  timer = setTimeout(() => refresh(false), offline ? 1500 : 5000)
}

async function save() {
  if (saving) return
  saving = true
  renderChrome()
  try {
    await api("/api/config", { method: "POST", body: JSON.stringify(draft) })
    dirty = false
    toast("已保存，正在探测…")
    await refresh(true)
  } catch (err) {
    toast(`保存失败：${err.message}`, true)
  }
  saving = false
  renderChrome()
}

async function probeNow() {
  $("probe").disabled = true
  try {
    await api("/api/probe", { method: "POST", body: "{}" })
    toast("探测完成")
  } catch (err) {
    toast(`探测失败：${err.message}`, true)
  } finally {
    $("probe").disabled = false
    await refresh(false)
  }
}

async function applyNow(id, url) {
  try {
    await api("/api/apply", { method: "POST", body: JSON.stringify({ provider: id, url }) })
    toast(`${id} 已切到 ${url}`)
  } catch (err) {
    toast(`切换失败：${err.message}`, true)
  }
  await refresh(false)
}

function addProvider() {
  const input = $("new-id")
  const id = input.value.trim()
  if (!/^[a-z0-9][a-z0-9._-]{0,63}$/.test(id)) {
    toast("provider id 只能是小写字母、数字、点、下划线、连字符", true)
    return
  }
  if (draft.providers[id]) {
    toast("这个 provider 已经在列表里", true)
    return
  }
  const known = server?.chats?.[id]
  draft.providers[id] = { urls: known ? [{ url: known, enabled: true }] : [] }
  input.value = ""
  markDirty()
  render()
}

async function importProviders() {
  try {
    const { providers } = await api("/api/seed")
    const ids = Object.keys(providers || {})
    if (!ids.length) {
      toast("novadesk 里没有 base URL 带 nyro 的 provider", true)
      return
    }
    let added = 0
    for (const [id, value] of Object.entries(providers)) {
      if (draft.providers[id]) continue
      draft.providers[id] = structuredClone(value)
      added += 1
    }
    markDirty()
    render()
    toast(added ? `已导入 ${added} 个 provider，记得保存` : "这些 provider 都已经在列表里")
  } catch (err) {
    toast(`导入失败：${err.message}`, true)
  }
}

// ---- start ----------------------------------------------------------------

$("save").addEventListener("click", save)
$("probe").addEventListener("click", probeNow)
$("add").addEventListener("click", addProvider)
$("import").addEventListener("click", importProviders)
$("new-id").addEventListener("keydown", (event) => {
  if (event.key === "Enter") addProvider()
})
document.addEventListener("visibilitychange", () => {
  if (document.hidden) clearTimeout(timer)
  else refresh(false)
})

void refresh(true)
