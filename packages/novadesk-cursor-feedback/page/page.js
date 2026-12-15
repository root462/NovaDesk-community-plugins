/* global novadesk */
(() => {
  const $ = (id) => document.getElementById(id);
  let options = null, state = null, loading = false;
  const states = { opening: "连接中", running: "执行中", submitting: "提交工具结果", "awaiting-results": "等待工具结果", finalizing: "收尾中", complete: "已完成", failed: "失败", cancelled: "已取消", expired: "已过期" };
  const actions = { continue: "继续", complete: "完成", needs_user: "等待用户" };
  const active = (s) => !["complete", "failed", "cancelled", "expired"].includes(s);
  function text(tag, value) { const el = document.createElement(tag); el.textContent = value; return el; }
  const count = (value) => Number(value.toFixed(6)).toLocaleString(undefined, { maximumFractionDigits: 6 });
  const delta = (value) => `${value >= 0 ? "+" : ""}${count(value)}`;
  function billing(row, r) {
    const b = r.billing;
    row.append(text("h4", "Cursor 官方 request 用量"));
    if (!b) { row.append(text("p", "此 Run 没有官方用量快照；更新插件前的任务无法补录开始前用量。")); return; }
    const before = b.before ? count(b.before.total) : "读取失败";
    const after = b.after ? count(b.after.total) : "待确认";
    const afterLabel = b.endedAt ? b.after && b.after.at >= b.endedAt ? "结束后" : "最近读取（待结束后刷新）" : "最近读取";
    row.append(text("p", `账户累计：开始前 ${before} → ${afterLabel} ${after}${b.before && b.after ? `，期间变化 ${delta(b.after.total - b.before.total)}` : ""} request 值（含 token 折算及其他并发任务）。`));
    row.append(text("p", `账户统计起点：${new Date(b.windowStart).toLocaleString()}`));
    if (b.status === "token-based") row.append(text("p", "本任务含 token 计费记录，不能作为按次 request 扣费验证。"));
    else if (b.task?.events && !b.task.tokenBased) {
      row.append(text("p", `本任务按次扣费：${count(b.task.requests)} request · 官方记录 ${b.task.events} 条（按当前 Run 会话与开始时间匹配）。`));
      if (b.first) row.append(text("p", `首次入账 ${count(b.first.requests)} → 当前 ${count(b.task.requests)}，此后变化 ${delta(b.task.requests - b.first.requests)}；首次入账时已反馈 ${b.first.feedbackRounds} 次。`));
    } else row.append(text("p", "本任务待确认：尚无匹配的官方扣费记录，不能判定为零扣费。"));
    if (b.error) row.append(text("p", b.error));
    if (b.checkedAt) row.append(text("p", `官方记录读取于 ${new Date(b.checkedAt).toLocaleString()}${b.pollingEnded ? "；自动核对期已结束" : "；账单仍可能延迟更新"}`));
  }
  function render() {
    const fresh = state && Date.now() - state.updatedAt < 10000;
    $("freshness").textContent = fresh ? `已更新 · ${new Date(state.updatedAt).toLocaleTimeString()}` : "状态不可用或已过期：插件宿主可能未启动、已退出或状态文件无法写入。";
    const busy = fresh && state.runs.some((r) => active(r.state));
    $("save").disabled = !options || !fresh || busy;
    $("save").title = busy ? "有运行中的 Run，结束后才能保存" : !fresh ? "等待最新状态后保存" : "保存并重启插件";
    $("blocked").textContent = state?.blocked ? `最近一次续接被拒绝：${state.blocked.reason}（${new Date(state.blocked.at).toLocaleTimeString()}）。未为该续接自动新开 Run。` : "";
    $("catalog-note").textContent = state?.catalogError || "列表每 30 秒更新；也可以手动填写其他网关的模型 ID。";
    const catalog = state?.catalog ?? [];
    const cursor = catalog.filter((id) => id.startsWith("cursor/"));
    $("cursor-models").replaceChildren(...(cursor.length ? cursor.map((id) => text("li", id)) : [text("li", "模型列表尚未读取。可在供应商 → Cursor 查看和选择。") ]));
    // Keep the user's focus while status polls; the picker changes only when its catalog does.
    const choices = catalog.filter((id) => !id.startsWith("cursor/") && !id.startsWith("auto/"));
    const signature = JSON.stringify(choices);
    if ($("models").dataset.catalog !== signature) {
      $("models").dataset.catalog = signature;
      $("models").replaceChildren(...choices.map((id) => {
        const button = text("button", id); button.type = "button";
        button.onclick = () => { $("model").value = id; $("models").hidden = true; $("choose").setAttribute("aria-expanded", "false"); $("choose").focus({ preventScroll: true }); };
        return button;
      }));
    }
    const rows = (state?.runs ?? []).slice().reverse().map((r) => {
      const row = document.createElement("article");
      const used = r.resumptions > 0 || r.feedback.rounds > 0;
      row.append(text("h3", `${states[r.state] ?? r.state} · ${used ? "已在原 Run 内继续" : "新建，尚无复用记录"}${fresh ? "" : "（历史快照）"}`));
      const id = text("p", "Run："); id.append(text("code", r.id)); row.append(id);
      row.append(text("p", `实际模型：${r.model} · ${r.maxMode ? "Max" : "非 Max"}`));
      row.append(text("p", `自动反馈：${r.feedback.rounds} 次 · 工具回包续接：${r.resumptions} 次 · 最近反馈：${actions[r.feedback.action] ?? "尚无"}`));
      row.append(text("p", `开始于 ${new Date(r.openedAt).toLocaleString()}`));
      billing(row, r);
      return row;
    });
    $("runs").replaceChildren(...(rows.length ? rows : [text("p", "本次宿主尚无 Run。通过网关提交任务后会在这里显示。") ]));
  }
  async function refresh() {
    if (loading) return;
    loading = true;
    try {
      await new Promise((resolve, reject) => {
        const script = document.createElement("script"); script.src = `live.js?t=${Date.now()}`;
        script.onload = () => { script.remove(); resolve(); };
        script.onerror = () => { script.remove(); reject(new Error("状态读取失败")); };
        document.head.append(script);
      });
      state = window.cursorFeedbackState;
    } catch { state = null; }
    finally { loading = false; render(); }
  }
  $("choose").onclick = () => { $("models").hidden = !$("models").hidden; $("choose").setAttribute("aria-expanded", String(!$("models").hidden)); };
  $("refresh").onclick = refresh;
  $("settings").onsubmit = (event) => event.preventDefault();
  $("settings").onkeydown = (event) => {
    if (event.key === "Enter" && event.target.tagName === "INPUT") { event.preventDefault(); if (!$("save").disabled) $("save").click(); }
  };
  // Chromium blocks form submission in allow-scripts frames before submit fires.
  $("save").onclick = async () => {
    if (!$("settings").reportValidity()) return; $("error").textContent = ""; $("saved").textContent = "";
    await refresh();
    if ($("save").disabled) return;
    const model = $("model").value.trim();
    if (!model || /^cursor(?:\/|$)/i.test(model)) { $("error").textContent = "请选择非 Cursor 的自动反馈模型。"; return; }
    let url;
    try { url = new URL($("base").value); } catch { $("error").textContent = "请填写有效的反馈网关地址。"; return; }
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) { $("error").textContent = "网关地址须使用 HTTP(S)，不能包含密码、查询参数或片段。"; return; }
    const updated = { ...options, feedback: { ...options.feedback, model, baseURL: url.href.replace(/\/$/, ""), timeoutSeconds: Number($("timeout").value), maxRounds: Number($("rounds").value) } };
    $("save").disabled = true;
    try { options = await novadesk.options.set(updated); state = null; $("saved").textContent = "已保存；新任务使用新配置。"; }
    catch (error) { $("error").textContent = error.message; }
    render();
  };
  (async () => {
    await novadesk.ready;
    options = await novadesk.options.get();
    const feedback = options.feedback ?? {};
    $("model").value = feedback.model ?? ""; $("base").value = feedback.baseURL ?? "http://127.0.0.1:3425/v1";
    $("timeout").value = feedback.timeoutSeconds ?? 60; $("rounds").value = feedback.maxRounds ?? 64;
    await refresh();
    const timer = setInterval(() => { if (!document.hidden) refresh(); }, 2000);
    addEventListener("pagehide", () => clearInterval(timer), { once: true });
  })().catch((error) => { $("error").textContent = error.message; });
})();
