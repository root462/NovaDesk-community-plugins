const $ = (id) => document.getElementById(id)
const fmt = (value) => Number(value).toLocaleString("zh-CN")
const clock = (iso) => {
  if (!iso) return ""
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ""
  return date.toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })
}

function badge(task) {
  const element = document.createElement("span")
  element.className = "badge"
  if (task.done) {
    element.classList.add("done")
    element.textContent = "已完成"
  } else if (task.status === "claimable") {
    element.classList.add("claim")
    element.textContent = "可领取"
  } else {
    element.textContent = "进行中"
  }
  return element
}

function taskNode(task) {
  const item = document.createElement("li")
  item.className = "task" + (task.done ? " done" : "")

  const top = document.createElement("div")
  top.className = "task-top"
  const name = document.createElement("span")
  name.className = "task-name"
  name.textContent = task.name || task.key
  const credit = document.createElement("span")
  credit.className = "task-credit"
  credit.textContent = task.credits ? `+${fmt(task.credits)} 积分` : ""
  top.append(name, badge(task), credit)

  const desc = document.createElement("p")
  desc.className = "task-desc"
  desc.textContent = task.description || ""

  const meter = document.createElement("div")
  meter.className = "meter"
  const bar = document.createElement("i")
  const total = Number(task.target) || 1
  const done = Number(task.progress) || 0
  bar.style.width = Math.min(100, Math.round((done / total) * 100)) + "%"
  meter.append(bar)

  item.append(top, desc, meter)
  return item
}

function render(data) {
  $("tasks").replaceChildren(...(data.tasks || []).map(taskNode))
  $("tasks-empty").hidden = (data.tasks || []).length > 0
  const earned = (data.tasks || []).reduce((sum, task) => sum + (task.done ? Number(task.credits) || 0 : 0), 0)
  $("task-credit").textContent = earned ? `今日已领 ${fmt(earned)} 积分` : ""

  const invite = data.invite
  $("invite-card").hidden = !invite
  if (invite) {
    $("invite-code").textContent = invite.code || "—"
    $("invite-url").textContent = invite.url || ""
    $("invite-url").href = invite.url || "https://www.croli.net/"
    $("invite-count").textContent = `已完成 ${fmt(invite.completedCount || 0)} 人 · 累计 ${fmt(invite.totalReward || 0)} 积分`
    $("invite-reward").textContent = invite.inviterReward
      ? `好友注册你得 ${fmt(invite.inviterReward)} 积分，好友得 ${fmt(invite.inviteeReward)} 积分。`
      : ""
  }

  const trial = data.trial
  $("quota-card").hidden = !trial && data.balance == null
  if (trial) {
    const used = Number(trial.used) || 0
    const limit = Number(trial.limit) || 0
    $("quota-text").textContent = `${fmt(used)} / ${fmt(limit)} · ${limit ? Math.round((used / limit) * 1000) / 10 : 0}%`
    $("quota-bar").style.width = Math.min(100, limit ? (used / limit) * 100 : 0) + "%"
    $("quota-reset").textContent = trial.resetsAt ? `重置于 ${clock(trial.resetsAt)}` : ""
  }
  $("balance").textContent = data.balance == null ? "—" : `${fmt(data.balance)} 积分`

  $("sub").textContent = `${data.user || "已登录"} · 更新于 ${clock(data.updatedAt) || "刚刚"}`
  $("error").hidden = !data.error
  if (data.error) $("error").textContent = data.error
}

function fetchData() {
  return new Promise((resolve) => {
    const script = document.createElement("script")
    script.src = "tasks.js?t=" + Date.now()
    script.onload = () => {
      script.remove()
      const data = window.CroliTasks
      window.CroliTasks = undefined
      resolve(data || null)
    }
    script.onerror = () => {
      script.remove()
      resolve(null)
    }
    document.body.append(script)
  })
}

async function load() {
  for (let attempt = 0; attempt < 6; attempt++) {
    const data = await fetchData()
    if (data) {
      render(data)
      return
    }
    if (attempt < 5) await new Promise((resolve) => setTimeout(resolve, 1200))
  }
  $("error").hidden = false
  $("error").textContent = "读不到任务数据：插件可能刚启动，或后台刷新失败"
}

function applyTheme(theme) {
  const value = String(theme || "").toLowerCase()
  if (value.includes("dark")) document.documentElement.dataset.theme = "dark"
  else if (value.includes("light")) document.documentElement.dataset.theme = "light"
}

$("refresh").addEventListener("click", () => {
  $("refresh").disabled = true
  load().finally(() => { $("refresh").disabled = false })
})

async function copyPlain(text) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text)
      return true
    } catch {}
  }
  const area = document.createElement("textarea")
  area.value = text
  area.setAttribute("readonly", "")
  area.style.cssText = "position:fixed;top:-1000px;opacity:0"
  document.body.append(area)
  area.select()
  area.setSelectionRange(0, text.length)
  let ok = false
  try {
    ok = document.execCommand("copy")
  } catch {}
  area.remove()
  return ok
}

$("copy-code").addEventListener("click", async () => {
  const button = $("copy-code")
  const text = $("invite-code").textContent.trim()
  const ok = await copyPlain(text)
  button.classList.toggle("copied", ok)
  button.textContent = ok ? "已复制" : "复制失败"
  setTimeout(() => {
    button.classList.remove("copied")
    button.textContent = "复制邀请码"
  }, 1600)
})

const bridge = window.novadesk
if (bridge && bridge.onTheme) bridge.onTheme(applyTheme)
if (bridge && bridge.ready) Promise.resolve(bridge.ready).then(applyTheme).catch(() => {})

load()
setInterval(load, 30000)
