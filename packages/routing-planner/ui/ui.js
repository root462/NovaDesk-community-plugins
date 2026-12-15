// 路由规则规划页面脚本：拉 state 填下拉；POST plan 出方案（不写回）；用户看过点「应用到分组」后 POST apply 写回；
// PUT settings 记住规划模型和备注；POST undo 恢复上一版。
// 服务页不在插件页的 CSP 里（connect-src 'none' 只管插件页），同源 fetch 直接用。
// 接口一律相对路径：经 novadesk web 打开时页面落在 …/_novadesk/service/ 子路径下，绝对路径会打到 novadesk 根上。
// 读写请求都带 Bearer 令牌（服务渲染页面时内嵌的 window.__TOKEN__）。
// 主题：URL ?theme=dark|light 优先（插件入口页把 novadesk 的主题传过来），没有就跟系统偏好，切换实时跟随。
;(() => {
  const theme = new URLSearchParams(location.search).get("theme")
  const media = matchMedia("(prefers-color-scheme: dark)")
  document.documentElement.dataset.theme =
    theme === "dark" || theme === "light" ? theme : media.matches ? "dark" : "light"
  // URL 没指定主题时，系统偏好切换实时跟随
  if (!theme) media.addEventListener("change", (e) => (document.documentElement.dataset.theme = e.matches ? "dark" : "light"))

  const $ = (id) => document.getElementById(id)
  const headers = { "content-type": "application/json", authorization: `Bearer ${window.__TOKEN__ || ""}` }
  const state = { groups: [], models: [], settings: {}, pendingGroups: [] }

  const esc = (s) =>
    String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c])

  const setStatus = (text, kind) => {
    const el = $("status")
    el.hidden = !text
    el.textContent = text || ""
    el.className = kind || ""
  }

  const fillSelect = (sel, items, current, emptyText) => {
    sel.innerHTML = ""
    if (!items.length) {
      sel.append(new Option(emptyText, ""))
      sel.disabled = true
      return
    }
    sel.disabled = false
    for (const it of items) sel.append(new Option(it.label, it.value))
    if (items.some((it) => it.value === current)) sel.value = current
  }

  // 分组列表每次点开下拉都重新拉：novadesk 里新建的组，不用重启就能选到。
  // ponytail: focus 时拉整份 state 而不是加个轻量 /groups 接口——点下拉才发生，频度极低，不够快再加。
  const fillGroups = (groups) =>
    fillSelect($("group"), groups.map((g) => ({ label: g.name, value: g.id })), $("group").value, "没有可选分组")
  $("group").addEventListener("focus", async () => {
    try {
      const s = await (await fetch("state", { headers })).json()
      if (Array.isArray(s.groups)) fillGroups(s.groups)
    } catch {
      // 拉不到就保持原列表
    }
  })

  // 条件列：intent 文字、压缩、tokens 阈值、带图；useEffort 落「思考强度」列。
  const condText = (r) =>
    [r.intent && `意图「${r.intent}」`, r.compact && "压缩", r.tokens && `长度达到 ${r.tokens}`, r.images && "带图"]
      .filter(Boolean)
      .join("，") || "其余请求"

  // 前 retainedCount 条是用户手写、原样保留的规则，标出来和新规划的区分。
  const rulesRows = (rules, retainedCount = 0) =>
    (rules || [])
      .map((r, i) => {
        const kept = i < retainedCount ? ' <span class="tag">手写保留</span>' : ""
        return `<tr><td>${esc(condText(r))}${kept}</td><td><code>${esc(r.use)}</code></td><td>${
          (r.more || []).map((m) => `<code>${esc(m)}</code>`).join("<br>") || "-"
        }</td><td>${r.useEffort ? esc(r.useEffort) : "-"}</td></tr>`
      })
      .join("")

  // 意图判断模型下拉：第一项「按方案默认」= 不覆盖（方案建议是什么写什么）；
  // 方案生效值和分组现值各占一项（和生效值不同才标注），其余可选项是全部模型和分组。
  const fillClassifier = (r) => {
    const opts = [{ label: "按方案默认", value: "" }]
    const seen = new Set([""])
    const push = (label, value) => {
      if (!seen.has(value)) {
        opts.push({ label, value })
        seen.add(value)
      }
    }
    if (r.classifier) push(r.classifier === r.groupClassifier ? r.classifier : `${r.classifier}（方案建议）`, r.classifier)
    if (r.groupClassifier) push(`${r.groupClassifier}（分组现用）`, r.groupClassifier)
    for (const m of state.models || []) push(m.id, m.id)
    for (const g of state.groups || []) push(`group/${g.id}`, `group/${g.id}`)
    fillSelect($("classifier"), opts, r.classifier || "", "没有可选模型")
  }

  const renderRules = (r) => {
    $("rules-body").innerHTML = rulesRows(r.rules, r.retainedCount)
    const clfDiff = r.classifier && r.classifier !== r.groupClassifier ? [`意图判断模型换成 ${r.classifier}`] : []
    const diff = [...clfDiff, ...(r.diff || [])]
    $("diff").innerHTML = (diff.length ? diff : ["和上一版一样"]).map((d) => `<li>${esc(d)}</li>`).join("")
    const notes = r.notes || []
    $("plan-notes-block").hidden = !notes.length
    $("plan-notes").innerHTML = notes.map((n) => `<li>${esc(n)}</li>`).join("")
    $("result").hidden = false
  }

  // 两种状态：preview 是方案还没写回（给「应用到分组」「重新生成」），applied 是已写回（给备份和恢复）。
  const showMode = (mode) => {
    $("result-title").textContent = mode === "preview" ? "方案（还没写回）" : "已写回的规则"
    $("result-state").textContent = mode === "preview" ? "看过没问题再应用；不满意就改需求重新生成" : "分组规则已更新"
    $("propose-actions").hidden = mode !== "preview"
    $("backup-row").hidden = mode !== "applied"
  }

  const renderPreview = (r) => {
    renderRules(r)
    fillClassifier(r)
    showMode("preview")
    setStatus("")
  }

  const renderApplied = (r) => {
    renderRules(r)
    $("backup").textContent = r.backupPath
    showMode("applied")
    setStatus("已写回分组", "ok")
  }

  const renderFailure = (r) => {
    const tail = r.logPath ? `\n过程日志：${r.logPath}` : ""
    if (r.stale) {
      // 方案已失效（预览后分组变了），留在页面上的方案不能再应用
      $("result").hidden = true
      setStatus(`方案已失效，什么都没写，请重新规划：\n${(r.errors || []).map((e) => `· ${e}`).join("\n")}${tail}`, "err")
    } else if (r.stage === "validate") {
      setStatus(`规划没通过校验，什么都没写，分组保持原样：\n${(r.errors || []).map((e) => `· ${e}`).join("\n")}${tail}`, "err")
    } else {
      const what = r.stage === "apply" ? "应用失败" : r.stage === "verify" ? "写回失败" : "规划失败"
      setStatus(`${what}（${r.stage}）：${r.reason || "没有返回原因"}${tail}`, "err")
    }
  }

  // 批内按钮全禁用；正在跑的那个换进行时文案、内嵌 spinner（样式在 ui.css 的 button.loading）。
  const withBusy = async (ids, loadingId, loadingText, run) => {
    for (const b of ids) $(b).disabled = true
    const btn = $(loadingId)
    const label = btn.textContent
    btn.classList.add("loading")
    btn.textContent = loadingText
    try {
      await run()
    } catch (e) {
      setStatus(`连不上本地服务：${e.message}`, "err")
    } finally {
      for (const b of ids) $(b).disabled = false
      btn.classList.remove("loading")
      btn.textContent = label
    }
  }

  // 出方案（不写回）。「开始规划」和「重新生成」是同一个动作，需求写在输入框里。
  const plan = async () => {
    const group = $("group").value
    if (!group) {
      setStatus("先选一个分组", "err")
      return
    }
    const planner = $("planner").value
    if (!planner) {
      setStatus("先选一个规划模型", "err")
      return
    }
    $("result").hidden = true
    setStatus("")
    await withBusy(["plan", "regen"], "plan", "规划中…", async () => {
      const res = await fetch("plan", {
        method: "POST",
        headers,
        body: JSON.stringify({
          group,
          request: $("request").value.trim(),
          planner,
        }),
      })
      const r = await res.json()
      if (r.error) setStatus(r.error, "err")
      else if (r.ok) renderPreview(r)
      else renderFailure(r)
    })
  }
  $("plan").onclick = plan
  $("regen").onclick = plan

  // 用户看过方案后点「应用到分组」才写回（服务端先备份）。
  // 带上「意图判断模型」下拉所选：改了才覆盖方案建议，空串（按方案默认）不带。
  $("apply").onclick = async () => {
    const group = $("group").value
    if (!group) return
    await withBusy(["apply", "regen"], "apply", "应用中…", async () => {
      const res = await fetch("apply", { method: "POST", headers, body: JSON.stringify({ group, classifier: $("classifier").value }) })
      const r = await res.json()
      if (r.error) setStatus(r.error, "err")
      else if (r.ok) {
        state.pendingGroups = state.pendingGroups.filter((g) => g !== group)
        renderApplied(r)
      } else renderFailure(r)
    })
  }

  // 规划模型「记住上次选的」：变更即存服务端，App 和 novadesk web 两边下次进来都生效。
  $("planner").onchange = async () => {
    const planner = $("planner").value
    if (!planner) return
    try {
      const res = await fetch("settings", { method: "PUT", headers, body: JSON.stringify({ planner }) })
      if (res.ok) state.settings = await res.json()
    } catch {
      // 存不上不挡规划，只是下次进来不记得
    }
  }

  // 这个分组有落盘的待确认方案（关掉页面再回来）就摆出来。
  const loadPending = async (group) => {
    if (!group || !state.pendingGroups.includes(group)) return
    try {
      const res = await fetch(`pending/${encodeURIComponent(group)}`, { headers })
      if (res.ok) renderPreview(await res.json())
    } catch {
      // 载入失败不影响重新规划
    }
  }
  $("group").onchange = () => {
    $("result").hidden = true
    setStatus("")
    loadPending($("group").value)
  }

  const renderNotes = () => {
    const notes = state.settings.notes || []
    $("notes").innerHTML = notes.length
      ? notes
          .map(
            (n, i) =>
              `<div class="note-row"><code>${esc(n.model || "所有模型")}</code><span>${esc(n.note)}</span><label class="nofb"><input type="checkbox" data-nofb="${i}" ${n.noFallback ? "checked" : ""}>不进替补</label><button type="button" class="quiet" data-del="${i}">删</button></div>`,
          )
          .join("")
      : `<div class="note-row muted">还没有备注</div>`
    for (const b of $("notes").querySelectorAll("[data-del]")) {
      b.onclick = () => {
        notes.splice(Number(b.dataset.del), 1)
        renderNotes()
      }
    }
    for (const c of $("notes").querySelectorAll("[data-nofb]")) {
      c.onchange = () => {
        notes[Number(c.dataset.nofb)].noFallback = c.checked
        renderNotes()
      }
    }
  }

  $("note-add").onclick = () => {
    const note = $("note-text").value.trim()
    if (!note) return
    const item = { model: $("note-model").value.trim(), note }
    if ($("note-nofb").checked) item.noFallback = true
    state.settings.notes = [...(state.settings.notes || []), item]
    $("note-model").value = ""
    $("note-text").value = ""
    $("note-nofb").checked = false
    renderNotes()
  }

  $("notes-save").onclick = async () => {
    try {
      const res = await fetch("settings", {
        method: "PUT",
        headers,
        body: JSON.stringify({ notes: state.settings.notes || [] }),
      })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      state.settings = await res.json()
      setStatus("备注已保存", "ok")
    } catch (e) {
      setStatus(`保存备注失败：${e.message}`, "err")
    }
  }

  $("undo").onclick = async () => {
    const group = $("group").value
    if (!group) return
    $("undo").disabled = true
    try {
      const res = await fetch("undo", { method: "POST", headers, body: JSON.stringify({ group }) })
      const r = await res.json()
      if (r.ok) {
        $("result").hidden = true
        setStatus(`已恢复备份 ${r.restored}，规则回到上一版`, "ok")
      } else {
        setStatus(r.error || "恢复失败", "err")
      }
    } catch (e) {
      setStatus(`恢复失败：${e.message}`, "err")
    } finally {
      $("undo").disabled = false
    }
  }

  // 规划模型下拉的 label：display_name 在列表里唯一就用它（短）；撞名（不同供应商各有一个 GLM-5.3）带 id 区分，免得选错
  const plannerLabel = (m) => {
    const name = m.display_name || m.id
    const dup = (state.models || []).filter((x) => (x.display_name || x.id) === name).length > 1
    return dup ? `${name}（${m.id}）` : name
  }

  ;(async () => {
    try {
      const res = await fetch("state", { headers })
      Object.assign(state, await res.json())
      state.pendingGroups = state.pendingGroups || []
    } catch (e) {
      setStatus(`拉取状态失败：${e.message}`, "err")
      return
    }
    fillGroups(state.groups)
    fillSelect(
      $("planner"),
      state.models.map((m) => ({ label: plannerLabel(m), value: m.id })),
      state.settings.planner,
      "没有可选模型",
    )
    // 还没选过规划模型：第一项放占位并选中它，plan() 见空值拦住
    if (state.models.length && !state.settings.planner) {
      $("planner").prepend(new Option("先选一个规划模型", ""))
      $("planner").value = ""
    }
    renderNotes()
    const missing = [!state.groups.length && "分组", !state.models.length && "模型"].filter(Boolean)
    if (missing.length) {
      $("hint").hidden = false
      $("hint").textContent = `没有可选的${missing.join("和")}，在 novadesk 里建好后再刷新页面`
    }
    loadPending($("group").value)
  })()
})()
