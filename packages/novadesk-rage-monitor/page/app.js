(async () => {
  // NovaDesk's page bridge: a page that does not say hello within 10s is
  // shown as "页面没有响应". The bridge is only served inside NovaDesk, so
  // local file previews skip this.
  if (globalThis.novadesk?.ready) await globalThis.novadesk.ready;

  const $ = (id) => document.getElementById(id);
  const pad = (value) => String(value).padStart(2, "0");

  function levelFor(index) {
    if (index >= 93) return "Ⅴ 级 · 濒临拔电";
    if (index >= 72) return "Ⅳ 级 · 重度磨损";
    if (index >= 48) return "Ⅲ 级 · 明显烦躁";
    if (index >= 22) return "Ⅱ 级 · 有点上火";
    return "Ⅰ 级 · 平稳";
  }

  function shortTime(value) {
    if (!value) return "—";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "—";
    return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }

  function relative(value) {
    if (!value) return "尚未扫描";
    const then = new Date(value).getTime();
    if (Number.isNaN(then)) return "尚未扫描";
    const minutes = Math.max(0, Math.round((Date.now() - then) / 60000));
    if (minutes < 1) return "刚刚扫描";
    if (minutes < 60) return `${minutes} 分钟前扫描`;
    return `${Math.round(minutes / 60)} 小时前扫描`;
  }

  function renderModels(models) {
    const box = $("models");
    box.textContent = "";
    if (!models.length) {
      const empty = document.createElement("p");
      empty.className = "muted";
      empty.textContent = "这个区间还没有达到上榜门槛的模型。";
      box.appendChild(empty);
      return;
    }
    const max = Math.max(1, ...models.map((item) => Number(item.rate) || 0));
    models.forEach((item, index) => {
      const row = document.createElement("div");
      row.className = "model-row";
      const rank = document.createElement("span");
      rank.className = "rank";
      rank.textContent = pad(index + 1);
      const name = document.createElement("span");
      name.className = "model-name";
      name.textContent = item.model || "未记录";
      if (!item.min_met) {
        const sample = document.createElement("em");
        sample.textContent = "样本不足";
        name.appendChild(sample);
      }
      const rate = document.createElement("span");
      rate.className = "rate";
      rate.textContent = (Number(item.rate) || 0).toFixed(1);
      const track = document.createElement("span");
      track.className = "track";
      const fill = document.createElement("i");
      fill.style.width = `${Math.max(6, ((Number(item.rate) || 0) / max) * 100)}%`;
      track.appendChild(fill);
      row.append(rank, name, rate, track);
      box.appendChild(row);
    });
  }

  function render(data) {
    if (!data) return;
    if (data.ok === false) {
      $("state").innerHTML = "<i></i>未连接";
      $("state").classList.add("bad");
      $("fault").hidden = false;
      $("fault").textContent = `${data.fault?.state || "后台未连接"}：${data.fault?.notice || "先运行 rage serve"}`;
      return;
    }
    $("state").innerHTML = "<i></i>本地";
    $("state").classList.remove("bad");
    $("fault").hidden = true;

    const index = Math.round(Number(data.index) || 0);
    $("index").textContent = String(index);
    $("level").textContent = levelFor(index);
    $("today").textContent = String(data.today_events ?? 0);
    $("hour").textContent = `${Number(data.last_hour_events) >= 0 ? "+" : ""}${Number(data.last_hour_events) || 0}`;
    $("per100").textContent = String(Math.round(Number(data.latest_week_rate) || 0));

    const delta = Number(data.latest_week_rate) - Number(data.baseline);
    $("delta").textContent = Number.isFinite(delta)
      ? `较基线 ${delta >= 0 ? "+" : ""}${delta.toFixed(1)} · 基线 ${Number(data.baseline || 0).toFixed(1)}`
      : "还没有足够的周对照";

    renderModels(data.models || []);

    const latest = data.latest_case;
    $("caseFlag").hidden = !(Array.isArray(latest?.flags) && latest.flags.includes("venting"));
    $("caseText").textContent = latest?.excerpt || "最近没有破防事件。";
    $("caseTime").textContent = latest ? shortTime(latest.ts) : "";
    $("caseMeta").textContent = latest
      ? `${latest.model || "未记录"} · ${latest.source_label || ""} · ${Number(latest.score || 0).toFixed(2)}`
      : "";

    $("sources").textContent = (data.sources || []).join(" / ") || "—";
    $("scan").textContent = relative(data.scan?.finished_at || data.scan?.started_at);
  }

  function poll() {
    const script = document.createElement("script");
    script.src = `data.js?t=${Date.now()}`;
    script.onload = () => {
      render(globalThis.RAGE);
      script.remove();
    };
    script.onerror = () => {
      $("state").innerHTML = "<i></i>快照读取失败";
      $("state").classList.add("bad");
      script.remove();
    };
    document.head.append(script);
  }

  render(globalThis.RAGE);
  poll();
  setInterval(poll, 15000);
})();
