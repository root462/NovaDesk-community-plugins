// The page's script. It runs in a sandboxed frame with no network and no
// storage; the bridge is the only thing it can talk to.
//
//   novadesk.options.get()/set()  our entry in plugins.json
//   novadesk.read("providers:list")
//   novadesk.read("usage:summary", {period})
//
// A button writes { action, mode, nonce } into our options, which makes novadesk
// reload the plugin; the plugin does the work and writes its status back into
// the same options, which this page polls for.

const $ = (id) => document.getElementById(id)

const FIELDS = ["repo", "branch", "path", "token", "secret"]

function formValues() {
  const v = {}
  for (const k of FIELDS) v[k] = $(k).value.trim()
  return v
}

function show(text, ok) {
  const el = $("result")
  if (!text) {
    el.hidden = true
    return
  }
  el.hidden = false
  el.textContent = text
  el.className = "result " + (ok ? "ok" : "bad")
}

function showPending(text) {
  const el = $("pending")
  if (!text) {
    el.hidden = true
    return
  }
  el.hidden = false
  el.textContent = text
}

function busy(on) {
  for (const id of ["save", "analyse", "push", "pull"]) $(id).disabled = on
}

function fmtTime(iso) {
  if (!iso) return "—"
  const d = new Date(iso)
  if (isNaN(d)) return "—"
  return d.toLocaleString("zh-CN", { hour12: false })
}

// render paints the status the plugin last published.
function render(opts, providers) {
  const st = opts.status && typeof opts.status === "object" ? opts.status : {}
  $("local").textContent = st.localTotal ?? "—"
  $("remote").textContent = st.remoteTotal ?? "—"
  $("at").textContent = st.at ? fmtTime(st.at).replace(/:\d\d$/, "") : "—"
  $("updated").textContent = st.remoteUpdatedAt ? fmtTime(st.remoteUpdatedAt).replace(/:\d\d$/, "") : "—"

  const names = new Map()
  for (const p of providers ?? []) if (p && p.id) names.set(p.id, p.name || p.id)

  const local = st.localCounts && typeof st.localCounts === "object" ? st.localCounts : {}
  const remote = st.remoteCounts && typeof st.remoteCounts === "object" ? st.remoteCounts : {}
  const ids = [...new Set([...Object.keys(local), ...Object.keys(remote)])].sort()
  const table = $("counts")
  const body = table.querySelector("tbody")
  body.textContent = ""
  if (ids.length === 0) {
    table.hidden = true
  } else {
    table.hidden = false
    for (const id of ids) {
      const tr = document.createElement("tr")
      const td1 = document.createElement("td")
      td1.textContent = names.get(id) || id
      const td2 = document.createElement("td")
      td2.textContent = local[id] ?? 0
      const td3 = document.createElement("td")
      td3.textContent = remote[id] ?? 0
      tr.append(td1, td2, td3)
      body.append(tr)
    }
  }

  if (st.message) show(st.message, st.ok)
}

async function load() {
  const [opts, providers] = await Promise.all([
    novadesk.options.get(),
    novadesk.read("providers:list").catch(() => []),
  ])
  const o = opts && typeof opts === "object" ? opts : {}
  for (const k of ["repo", "branch", "path"]) if (typeof o[k] === "string" && o[k]) $(k).value = o[k]
  // never prefill secrets from options: they are not there, and should not be
  render(o, providers)
  return o
}

// command writes the action and clears the previous status text. The plugin
// picks it up on the reload that novadesk performs for an options change.
async function command(action, extra = {}) {
  const o = (await novadesk.options.get()) || {}
  await novadesk.options.set({ ...o, ...extra, action, nonce: String(Date.now()), status: undefined, marker: "logins-sync" })
  showPending("已提交，等待 novadesk 重新加载插件…")
  busy(true)
  await waitForResult()
}

async function waitForResult() {
  const started = Date.now()
  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 700))
    let o
    try {
      o = await novadesk.options.get()
    } catch {
      continue
    }
    const st = o && o.status
    if (st && typeof st === "object" && st.at && new Date(st.at).getTime() >= started - 1500) {
      busy(false)
      showPending("")
      render(o, await novadesk.read("providers:list").catch(() => []))
      return
    }
  }
  busy(false)
  showPending("")
  show("插件还没有写回结果。请确认插件是开启的；若刚改过设置，稍后重新打开这个页面。", false)
}

async function main() {
  await novadesk.ready
  await load()

  $("save").addEventListener("click", async () => {
    // The token and secret never go into options: the plugin asks for a
    // missing one with its own prompts. Here they are only hints that the
    // user wants to be asked again.
    busy(true)
    try {
      const v = formValues()
      const o = (await novadesk.options.get()) || {}
      await novadesk.options.set({
        ...o,
        repo: v.repo,
        branch: v.branch || "main",
        path: v.path || "novadesk/logins",
        action: "",
        nonce: String(Date.now()),
        marker: "logins-sync",
      })
      show("仓库设置已保存。token 和口令请用插件行的「保存设置」按钮填写——它们不经过这个页面。", true)
      for (const k of ["token", "secret"]) $(k).value = ""
    } finally {
      busy(false)
      await load()
    }
  })

  $("analyse").addEventListener("click", () => command("analyse"))
  $("push").addEventListener("click", () => command("push"))
  $("pull").addEventListener("click", () => command("pull", { mode: $("mode").value }))
}

main().catch((e) => show(String(e && e.message ? e.message : e), false))
