// 「生图」页面：提示词、参考图、模型与参数，出图后从本地服务读回来看。
// 状态都在这一个文件里：输入区的参数、已选中的记录、正在看的那张图。

(() => {
  const $ = (id) => document.getElementById(id);

  const QUALITY = [
    ["auto", "自动"],
    ["low", "低"],
    ["medium", "中"],
    ["high", "高"],
  ];
  const COUNTS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  const SCALES = [
    ["auto", "自动", 0],
    ["1k", "1k", 1024],
    ["2k", "2k", 2048],
    ["4k", "4k", 4096],
  ];
  const RATIOS = [
    ["1:1", 1, 1],
    ["2:3", 2, 3],
    ["3:2", 3, 2],
    ["4:3", 4, 3],
    ["3:4", 3, 4],
    ["16:9", 16, 9],
    ["9:16", 9, 16],
    ["21:9", 21, 9],
    ["9:21", 9, 21],
    ["auto", 0, 0],
  ];

  const state = {
    models: [],
    records: [],
    settings: { model: "", quality: "auto", size: "1024x1024", count: 1, background: "" },
    references: [], // {mime, data(base64), url}
    picked: new Set(),
    viewing: null, // 记录 id
    viewingIndex: 0,
    busy: false,
    abort: null,
    width: 1024,
    height: 1024,
    ratio: "1:1",
    align: true,
    scale: "auto",
  };

  // ---- 请求 ----

  // 从别的电脑打开时，novadesk 的登录态到不了沙盒页面（它的 origin 是 opaque）：
  // 带路页把 novadesk 的页面令牌放在地址里，这一页的每个请求都原样带上。
  const carry = (() => {
    try {
      const q = new URLSearchParams(location.search);
      if (q.get("k")) return `k=${encodeURIComponent(q.get("k"))}`;
      const t = q.get("t");
      if (!t) return "";
      const p = q.get("p") || "";
      const s = q.get("s") || "";
      return `t=${encodeURIComponent(t)}&p=${encodeURIComponent(p)}${s ? "&s=" + encodeURIComponent(s) : ""}`;
    } catch {
      return "";
    }
  })();
  const withToken = (path) => (carry ? path + (path.includes("?") ? "&" : "?") + carry : path);

  async function api(path, { method = "GET", body, signal, timeout } = {}) {
    // 沙盒页面的 origin 是 opaque：带上 cookie（局域网里别的电脑靠它证明登录过）
    const opt = { method, headers: {}, credentials: "include" };
    if (body !== undefined) {
      opt.headers["content-type"] = "application/json";
      opt.body = JSON.stringify(body);
    }
    if (signal) opt.signal = signal;
    else if (timeout) opt.signal = AbortSignal.timeout(timeout);
    const res = await fetch(withToken(path), opt);
    const text = await res.text();
    let data = {};
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      data = { error: text };
    }
    if (!res.ok) throw new Error(data.error || `请求失败（${res.status}）`);
    return data;
  }

  // 沙盒框架里 window.confirm 被禁（返回 false），自己问一句
  function ask(text, yes = "删除") {
    return new Promise((resolve) => {
      const box = $("ask");
      $("askText").textContent = text;
      $("askYes").textContent = yes;
      box.hidden = false;
      const done = (ok) => {
        box.hidden = true;
        $("askYes").removeEventListener("click", onYes);
        $("askNo").removeEventListener("click", onNo);
        box.removeEventListener("click", onBackdrop);
        document.removeEventListener("keydown", onKey);
        resolve(ok);
      };
      const onYes = () => done(true);
      const onNo = () => done(false);
      const onBackdrop = (e) => {
        if (e.target === box) done(false);
      };
      const onKey = (e) => {
        if (e.key === "Escape") done(false);
        if (e.key === "Enter") done(true);
      };
      $("askYes").addEventListener("click", onYes);
      $("askNo").addEventListener("click", onNo);
      box.addEventListener("click", onBackdrop);
      document.addEventListener("keydown", onKey);
      $("askYes").focus();
    });
  }

  // ---- 小工具 ----

  const thumbURL = (id, index = 0, from = "images") => withToken(`/api/image/${id}/${index}/${from}`);

  function when(iso) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    const now = Date.now();
    const diff = now - d.getTime();
    if (diff < 60e3) return "刚刚";
    if (diff < 3600e3) return `${Math.floor(diff / 60e3)} 分钟前`;
    if (diff < 24 * 3600e3) return `${Math.floor(diff / 3600e3)} 小时前`;
    const pad = (n) => String(n).padStart(2, "0");
    return `${d.getMonth() + 1}月${d.getDate()}日 ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function seg(host, items, value, onPick) {
    host.replaceChildren(
      ...items.map(([key, label]) => {
        const b = document.createElement("button");
        b.type = "button";
        b.textContent = label;
        b.dataset.value = key;
        b.setAttribute("aria-pressed", String(key === value));
        b.addEventListener("click", () => onPick(key));
        return b;
      }),
    );
  }

  function markSeg(host, value) {
    host.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.value === value)));
  }

  // ---- 尺寸 ----

  const align16 = (n) => Math.max(256, Math.min(4096, Math.round(n / 16) * 16));
  const clampSide = (n) => Math.max(256, Math.min(4096, Math.round(Number(n) || 0)));

  function baseSide() {
    const scale = SCALES.find((s) => s[0] === state.scale);
    return scale && scale[2] ? scale[2] : 1024;
  }

  // 按宽高比与分辨率算宽高：短边是基准，长边跟着比例走
  function applyRatio(key) {
    state.ratio = key;
    if (key === "auto") {
      state.width = state.height = 0;
    } else {
      const [, a, b] = RATIOS.find((r) => r[0] === key) || [null, 1, 1];
      const base = baseSide();
      let w;
      let h;
      if (a >= b) {
        w = base;
        h = Math.round((base * b) / a);
      } else {
        h = base;
        w = Math.round((base * a) / b);
      }
      state.width = state.align ? align16(w) : clampSide(w);
      state.height = state.align ? align16(h) : clampSide(h);
    }
    paintSize();
  }

  // inputs=false：只改高亮，不动输入框里正在打字的数字
  function paintSize({ inputs = true } = {}) {
    markSeg($("scale"), state.scale);
    markSeg($("ratios"), state.ratio);
    if (inputs) {
      $("width").value = state.width || "";
      $("height").value = state.height || "";
    }
    $("width").placeholder = state.ratio === "auto" ? "自动" : "";
    $("height").placeholder = state.ratio === "auto" ? "自动" : "";
    $("align").setAttribute("aria-checked", String(state.align));
  }

  function sizeString() {
    if (!state.width || !state.height) return "auto";
    return `${state.width}x${state.height}`;
  }

  // ---- 参考图 ----

  function readFile(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const m = /^data:([^;]+);base64,(.*)$/s.exec(String(reader.result) || "");
        if (!m) reject(new Error("这张图读不出来"));
        else resolve({ mime: m[1], data: m[2], url: String(reader.result) });
      };
      reader.onerror = () => reject(reader.error || new Error("这张图读不出来"));
      reader.readAsDataURL(file);
    });
  }

  async function addFiles(files) {
    const images = [...files].filter((f) => f && f.type.startsWith("image/"));
    if (!images.length) return;
    const room = 8 - state.references.length;
    if (room <= 0) {
      warnRef("参考图最多 8 张");
      return;
    }
    for (const file of images.slice(0, room)) {
      try {
        state.references.push(await readFile(file));
      } catch (err) {
        warnRef(String(err.message || err));
      }
    }
    if (images.length > room) warnRef("参考图最多 8 张");
    paintRefs();
  }

  function warnRef(text) {
    setRefHint(text, true);
  }

  function setRefHint(text, temporary = false) {
    const el = $("refHint");
    el.textContent = text;
    el.hidden = !text;
    clearTimeout(setRefHint.timer);
    if (text && temporary) setRefHint.timer = setTimeout(() => { el.hidden = true; }, 4000);
  }

  function paintRefs() {
    const host = $("refs");
    host.replaceChildren(
      ...state.references.map((ref, i) => {
        const box = document.createElement("div");
        box.className = "ref";
        const img = document.createElement("img");
        img.src = ref.url || (ref.data ? `data:${ref.mime};base64,${ref.data}` : "");
        img.alt = `参考图 ${i + 1}`;
        const del = document.createElement("button");
        del.type = "button";
        del.textContent = "×";
        del.title = "移除";
        del.addEventListener("click", () => {
          state.references.splice(i, 1);
          paintRefs();
        });
        box.append(img, del);
        return box;
      }),
    );
    $("dropEmpty").hidden = state.references.length > 0;
  }

  // ---- 模型 ----

  // 弹窗仿 novadesk「设置 › 模型 › 生图」的选择器：顶部筛选，按供应商分组，
  // 当前的钉在最上面。供应商按网关给的目录顺序（首次出现）排。
  let pickQ = "";
  let pickCursor = 0;

  const modelById = (id) => state.models.find((m) => m.id === id);

  function modelGroups() {
    const out = [];
    const seen = new Map();
    for (const m of state.models) {
      const key = m.provider || m.providerName || "";
      let g = seen.get(key);
      if (!g) {
        g = { key, name: m.providerName || m.provider || "其他", models: [] };
        seen.set(key, g);
        out.push(g);
      }
      g.models.push(m);
    }
    return out;
  }

  function paintModelBtn() {
    const cur = modelById(state.settings.model);
    $("modelName").textContent = cur ? cur.name : state.models.length ? "选择模型" : "没有可用的生图模型";
    $("modelProv").textContent = cur?.providerName || "";
    $("modelBtn").disabled = !state.models.length;
  }

  const matches = (m, q) =>
    m.id.toLowerCase().includes(q) || String(m.name || "").toLowerCase().includes(q) || String(m.providerName || "").toLowerCase().includes(q);

  const optRows = () => [...$("pickList").querySelectorAll("li.opt")];

  function setCursor(i) {
    const rows = optRows();
    if (!rows.length) return;
    pickCursor = Math.min(Math.max(i, 0), rows.length - 1);
    rows.forEach((el, j) => el.classList.toggle("cursor", j === pickCursor));
    rows[pickCursor].scrollIntoView({ block: "nearest" });
  }

  function pickRow(m, note) {
    const li = document.createElement("li");
    li.className = "opt";
    li.dataset.id = m.id;
    const v = document.createElement("span");
    v.className = "v";
    v.textContent = m.name;
    v.title = m.id;
    li.append(v);
    if (note) {
      const n = document.createElement("span");
      n.className = "n";
      n.textContent = note;
      li.append(n);
    }
    if (m.id === state.settings.model) {
      li.classList.add("cur");
      const check = document.createElement("span");
      check.className = "check";
      check.textContent = "✓";
      li.append(check);
    }
    li.addEventListener("click", () => pickModel(m.id));
    li.addEventListener("mouseenter", () => setCursor(optRows().indexOf(li)));
    return li;
  }

  function paintPick() {
    const list = $("pickList");
    const q = pickQ.trim().toLowerCase();
    const cur = modelById(state.settings.model);
    const rows = [];
    const head = (text, count) => {
      const li = document.createElement("li");
      li.className = "group";
      li.textContent = text;
      if (count !== undefined) {
        const c = document.createElement("span");
        c.textContent = String(count);
        li.append(c);
      }
      return li;
    };

    if (!state.models.length) {
      const li = document.createElement("li");
      li.className = "empty";
      li.textContent = "没有可用的生图模型";
      list.replaceChildren(li);
      return;
    }

    // 当前的钉在最上面（和 novadesk 的弹窗一样）；筛选时按普通分组走
    if (cur && !q) {
      rows.push(head("当前"));
      rows.push(pickRow(cur, cur.providerName || cur.provider || ""));
    }
    let shown = 0;
    for (const g of modelGroups()) {
      const hit = g.models.filter((m) => (!q || matches(m, q)) && !(cur && !q && m.id === cur.id));
      if (!hit.length) continue;
      rows.push(head(g.name, hit.length));
      for (const m of hit) rows.push(pickRow(m, m.id !== m.name ? m.id : ""));
      shown += hit.length;
    }
    if (q && !shown) {
      const li = document.createElement("li");
      li.className = "empty";
      li.textContent = "没有匹配的模型";
      rows.push(li);
    }
    list.replaceChildren(...rows);
    const at = optRows().findIndex((el) => el.classList.contains("cur"));
    setCursor(at >= 0 ? at : 0);
  }

  function openPick() {
    if (!state.models.length) return;
    pickQ = "";
    $("pickQ").value = "";
    $("pick").hidden = false;
    $("modelBtn").setAttribute("aria-expanded", "true");
    paintPick();
    const rows = optRows();
    if (rows[pickCursor]) rows[pickCursor].scrollIntoView({ block: "nearest" });
    $("pickQ").focus();
  }

  function closePick() {
    $("pick").hidden = true;
    $("modelBtn").setAttribute("aria-expanded", "false");
  }

  function pickModel(id) {
    if (!modelById(id)) return;
    state.settings.model = id;
    saveSettings();
    paintModelBtn();
    closePick();
  }

  // ---- 记录 ----

  function paintRecords() {
    const host = $("records");
    $("recordsEmpty").hidden = state.records.length > 0;
    host.replaceChildren(
      $("recordsEmpty"),
      ...state.records.map((r) => {
        const box = document.createElement("button");
        box.type = "button";
        box.className = "record";
        box.dataset.id = r.id;
        box.setAttribute("aria-selected", String(r.id === state.viewing));
        if (state.picked.has(r.id)) box.classList.add("picked");

        const img = document.createElement("img");
        img.loading = "lazy";
        img.src = thumbURL(r.id, 0);
        img.alt = "";
        img.onerror = () => {
          const ph = document.createElement("span");
          ph.className = "ph";
          img.replaceWith(ph);
        };

        const meta = document.createElement("span");
        meta.className = "meta";
        const text = document.createElement("span");
        text.className = "text";
        text.textContent = r.prompt || "（无提示词）";
        const whenEl = document.createElement("span");
        whenEl.className = "when";
        whenEl.textContent = `${when(r.createdAt)}${r.images.length > 1 ? ` · ${r.images.length} 张` : ""}`;
        meta.append(text, whenEl);

        const tick = document.createElement("span");
        tick.className = "tick";
        tick.title = "选择";
        tick.addEventListener("click", (e) => {
          e.stopPropagation();
          if (state.picked.has(r.id)) state.picked.delete(r.id);
          else state.picked.add(r.id);
          paintRecords();
        });

        box.append(img, meta, tick);
        box.addEventListener("click", () => openViewer(r.id));
        return box;
      }),
    );
    $("removeSelected").disabled = state.picked.size === 0;
    $("selectAll").textContent = state.picked.size === state.records.length && state.records.length ? "取消全选" : "全选";
  }

  // ---- 结果 ----

  function openViewer(id, index = 0) {
    const record = state.records.find((r) => r.id === id);
    if (!record) return;
    closeSide();
    state.viewing = id;
    state.viewingIndex = Math.min(index, record.images.length - 1);
    $("viewer").hidden = false;
    paintViewer();
    paintRecords();
  }

  function closeViewer() {
    $("viewer").hidden = true;
    state.viewing = null;
    paintRecords();
  }

  function paintViewer() {
    const record = state.records.find((r) => r.id === state.viewing);
    if (!record) return closeViewer();
    const index = state.viewingIndex;
    $("viewerTitle").textContent = record.images.length > 1 ? `生成结果 · ${index + 1}/${record.images.length}` : "生成结果";
    $("stageImg").src = thumbURL(record.id, index);
    $("viewerPrompt").textContent = record.prompt || "";
    const bits = [record.model, record.size, record.quality !== "auto" ? record.quality : "", record.ms ? `${(record.ms / 1000).toFixed(1)}s` : ""];
    $("viewerMeta").textContent = bits.filter(Boolean).join(" · ");

    const thumbs = $("thumbs");
    thumbs.hidden = record.images.length < 2;
    thumbs.replaceChildren(
      ...record.images.map((_, i) => {
        const b = document.createElement("button");
        b.type = "button";
        b.setAttribute("aria-pressed", String(i === index));
        const img = document.createElement("img");
        img.src = thumbURL(record.id, i);
        img.alt = `第 ${i + 1} 张`;
        b.append(img);
        b.addEventListener("click", () => {
          state.viewingIndex = i;
          paintViewer();
        });
        return b;
      }),
    );
  }

  // 复用一条记录的参数：提示词、参考图、模型与尺寸都放回输入区
  async function reuse() {
    const record = state.records.find((r) => r.id === state.viewing);
    if (!record) return;
    closeViewer();
    $("prompt").value = record.prompt || "";
    if (record.model && state.models.some((m) => m.id === record.model)) {
      state.settings.model = record.model;
      paintModelBtn();
    }
    if (QUALITY.some(([k]) => k === record.quality)) state.settings.quality = record.quality;
    state.settings.count = Math.min(Math.max(record.images.length || 1, 1), 10);
    $("transparent").setAttribute("aria-checked", String(record.background === "transparent"));
    $("transparent").dataset.on = String(record.background === "transparent");
    const m = /^(\d+)x(\d+)$/.exec(record.size || "");
    if (m) {
      state.width = Number(m[1]);
      state.height = Number(m[2]);
      state.ratio = nearestRatio(state.width, state.height);
      state.scale = nearestScale(Math.min(state.width, state.height));
      paintSize();
      paintSettings();
    }
    state.references = [];
    for (let i = 0; i < record.references.length; i++) {
      const ref = record.references[i];
      if (ref.url) {
        state.references.push({ url: ref.url, mime: ref.mime || "" });
        continue;
      }
      try {
        const res = await fetch(thumbURL(record.id, i, "refs"));
        const blob = await res.blob();
        state.references.push(await readFile(new File([blob], "ref.png", { type: blob.type || "image/png" })));
      } catch {
        /* 参考图取不回来就算了 */
      }
    }
    paintRefs();
    saveSettings();
    focusPrompt();
  }

  function nearestScale(side) {
    if (side >= 3000) return "4k";
    if (side >= 1500) return "2k";
    return "1k";
  }

  function nearestRatio(w, h) {
    const want = Math.log(w / h);
    let best = "1:1";
    let bestD = Infinity;
    for (const [key, a, b] of RATIOS) {
      if (!a || !b) continue;
      const d = Math.abs(Math.log(a / b) - want);
      if (d < bestD) {
        bestD = d;
        best = key;
      }
    }
    return best;
  }

  // 沙盒框架里下载会被浏览器挡掉：让本机服务把副本写到磁盘（下载文件夹），再把它指出来
  async function saveCopy(reveal) {
    const record = state.records.find((r) => r.id === state.viewing);
    if (!record) return;
    try {
      const out = await api("/api/save", {
        method: "POST",
        body: { id: record.id, index: state.viewingIndex, reveal: Boolean(reveal) },
      });
      setStatus(`已保存到 ${out.path}`, false);
    } catch (err) {
      showError(String(err?.message || err));
    }
  }

  async function removeViewing() {
    const record = state.records.find((r) => r.id === state.viewing);
    if (!record) return;
    if (!(await ask("删除这条记录和它的图片？"))) return;
    await api(`/api/records/${record.id}`, { method: "DELETE" });
    state.records = state.records.filter((r) => r.id !== record.id);
    state.picked.delete(record.id);
    closeViewer();
  }

  // ---- 表单 ----

  function paintSettings() {
    markSeg($("quality"), state.settings.quality);
    markSeg($("counts"), String(state.settings.count));
    $("transparent").setAttribute("aria-checked", String(state.settings.background === "transparent"));
  }

  function setStatus(text, busy) {
    const el = $("status");
    el.replaceChildren();
    if (busy) {
      const sp = document.createElement("span");
      sp.className = "spinner";
      el.append(sp, document.createTextNode(" " + text));
    } else {
      el.textContent = text;
    }
  }

  function showError(text) {
    const el = $("error");
    el.textContent = text || "";
    el.hidden = !text;
  }

  async function generate() {
    if (state.busy) return;
    const prompt = $("prompt").value.trim();
    if (!prompt) {
      showError("先写提示词：主体、风格、构图、光线");
      focusPrompt();
      return;
    }
    showError("");
    state.busy = true;
    const abort = new AbortController();
    state.abort = abort;
    $("generate").disabled = true;
    $("stop").hidden = false;
    const began = Date.now();
    const tick = setInterval(() => setStatus(`正在生成… ${Math.round((Date.now() - began) / 1000)}s`, true), 500);
    setStatus("正在生成…", true);
    try {
      const out = await api("/api/generate", {
        method: "POST",
        signal: abort.signal,
        body: {
          prompt,
          model: state.settings.model,
          quality: state.settings.quality,
          size: sizeString(),
          n: state.settings.count,
          background: state.settings.background,
          references: state.references.map((r) => (r.url && !r.data ? r.url : `data:${r.mime};base64,${r.data}`)),
        },
      });
      state.records.unshift(out.record);
      paintModelBtn();
      paintRecords();
      const got = out.record.images.length;
      const partial = got < state.settings.count ? `（${state.settings.count} 张里有 ${state.settings.count - got} 张没出来）` : "";
      setStatus(`已生成 ${got} 张，用时 ${(out.record.ms / 1000).toFixed(1)}s${partial}`, false);
      openViewer(out.record.id);
    } catch (err) {
      if (err?.name === "AbortError") setStatus("已取消", false);
      else {
        showError(String(err?.message || err));
        setStatus("", false);
      }
    } finally {
      clearInterval(tick);
      state.busy = false;
      state.abort = null;
      $("generate").disabled = false;
      $("stop").hidden = true;
    }
  }

  // H5：侧栏抽屉
  function closeSide() {
    document.body.classList.remove("side-open");
    $("sideBackdrop").hidden = true;
  }

  // ---- 事件接线 ----

  function wire() {
    seg($("quality"), QUALITY, state.settings.quality, (v) => {
      state.settings.quality = v;
      paintSettings();
      saveSettings();
    });
    seg($("counts"), COUNTS.map((n) => [String(n), String(n)]), String(state.settings.count), (v) => {
      state.settings.count = Number(v);
      paintSettings();
      saveSettings();
    });
    seg($("scale"), SCALES.map(([k, label]) => [k, label]), state.scale, (v) => {
      state.scale = v;
      if (state.ratio !== "auto") applyRatio(state.ratio);
      else paintSize();
      saveSettings();
    });

    $("ratios").replaceChildren(
      ...RATIOS.map(([key]) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.dataset.value = key;
        btn.textContent = key === "auto" ? "自动" : key;
        btn.addEventListener("click", () => {
          if (key === "auto") {
            state.ratio = "auto";
            state.width = state.height = 0;
            paintSize();
          } else {
            applyRatio(key);
          }
          saveSettings();
        });
        return btn;
      }),
    );

    const side = (raw) => (String(raw).trim() === "" ? 0 : state.align ? align16(raw) : clampSide(raw));

    $("width").addEventListener("input", () => {
      state.width = side($("width").value);
      if (state.width && state.height) state.ratio = nearestRatio(state.width, state.height);
      paintSize({ inputs: false });
    });
    $("height").addEventListener("input", () => {
      state.height = side($("height").value);
      if (state.width && state.height) state.ratio = nearestRatio(state.width, state.height);
      paintSize({ inputs: false });
    });
    // 打完字再按 16 的倍数修整，免得打到一半就被改
    for (const [id, key] of [["width", "width"], ["height", "height"]]) {
      $(id).addEventListener("blur", () => {
        if (String($(id).value).trim() === "") return;
        state[key] = side($(id).value);
        $(id).value = state[key];
        paintSize({ inputs: false });
        saveSettings();
      });
    }
    $("align").addEventListener("click", () => {
      state.align = !state.align;
      if (state.align) {
        state.width = align16(state.width);
        state.height = align16(state.height);
      }
      paintSize();
    });

    $("transparent").addEventListener("click", () => {
      const on = $("transparent").getAttribute("aria-checked") !== "true";
      $("transparent").setAttribute("aria-checked", String(on));
      state.settings.background = on ? "transparent" : "";
      saveSettings();
    });

    // 模型弹窗：点开、筛选、键盘、点外面关
    $("modelBtn").addEventListener("click", () => ($("pick").hidden ? openPick() : closePick()));
    $("pickQ").addEventListener("input", () => {
      pickQ = $("pickQ").value;
      paintPick();
    });
    $("pickQ").addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setCursor(pickCursor + 1);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setCursor(pickCursor - 1);
      } else if (e.key === "Enter") {
        e.preventDefault();
        optRows()[pickCursor]?.click();
      }
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !$("pick").hidden) {
        closePick();
        $("modelBtn").focus();
      }
    });
    document.addEventListener("pointerdown", (e) => {
      if (!$("pick").hidden && !$("modelWrap").contains(e.target)) closePick();
    });

    $("generate").addEventListener("click", generate);
    $("stop").addEventListener("click", () => state.abort?.abort());

    // 参考图：+ 号、拖放、粘贴
    $("upload").addEventListener("click", () => $("file").click());
    $("file").addEventListener("change", async () => {
      await addFiles($("file").files || []);
      $("file").value = "";
    });

    const drop = $("drop");
    for (const type of ["dragenter", "dragover"]) {
      drop.addEventListener(type, (e) => {
        e.preventDefault();
        drop.classList.add("over");
      });
    }
    for (const type of ["dragleave", "drop"]) {
      drop.addEventListener(type, (e) => {
        e.preventDefault();
        if (type === "dragleave" && drop.contains(e.relatedTarget)) return;
        drop.classList.remove("over");
      });
    }
    drop.addEventListener("drop", (e) => {
      const files = e.dataTransfer?.files || [];
      addFiles(files);
    });
    // 页面在 novadesk 的沙盒框架里（allow-scripts），表单提交被禁，用快捷键代替
    $("prompt").addEventListener("keydown", (e) => {
      if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        generate();
      }
    });
    document.addEventListener("paste", (e) => {
      const files = [...(e.clipboardData?.items || [])]
        .filter((i) => i.kind === "file" && i.type.startsWith("image/"))
        .map((i) => i.getAsFile())
        .filter(Boolean);
      if (files.length) {
        e.preventDefault();
        addFiles(files);
      }
    });

    // 记录
    $("sideToggle").addEventListener("click", () => {
      const open = document.body.classList.toggle("side-open");
      $("sideBackdrop").hidden = !open;
    });
    $("sideBackdrop").addEventListener("click", closeSide);
    $("new").addEventListener("click", () => {
      closeSide();
      $("prompt").value = "";
      state.references = [];
      paintRefs();
      showError("");
      setStatus("", false);
      focusPrompt();
    });
    $("selectAll").addEventListener("click", () => {
      if (state.picked.size === state.records.length && state.records.length) state.picked.clear();
      else state.records.forEach((r) => state.picked.add(r.id));
      paintRecords();
    });
    $("removeSelected").addEventListener("click", async () => {
      const ids = [...state.picked];
      if (!ids.length) return;
      if (!(await ask(`删除选中的 ${ids.length} 条记录和它们的图片？`))) return;
      for (const id of ids) {
        try {
          await api(`/api/records/${id}`, { method: "DELETE" });
        } catch {
          /* 单条失败不影响其余的 */
        }
      }
      state.records = state.records.filter((r) => !state.picked.has(r.id));
      state.picked.clear();
      if (state.viewing && !state.records.some((r) => r.id === state.viewing)) closeViewer();
      paintRecords();
    });

    // 结果
    $("closeViewer").addEventListener("click", closeViewer);
    $("viewer").addEventListener("click", (e) => {
      if (e.target === $("viewer")) closeViewer();
    });
    $("reuse").addEventListener("click", reuse);
    $("download").addEventListener("click", () => saveCopy(false));
    $("reveal").addEventListener("click", () => saveCopy(true));
    $("remove").addEventListener("click", removeViewing);
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !$("viewer").hidden) closeViewer();
    });
  }

  let saveTimer = 0;
  function saveSettings() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      api("/api/settings", {
        method: "POST",
        body: {
          model: state.settings.model,
          quality: state.settings.quality,
          size: sizeString(),
          count: state.settings.count,
          background: state.settings.background,
        },
      }).catch(() => {});
    }, 400);
  }

  // 聚焦提示词，但不让容器跟着滚动（页面一打开就顶到上面去很奇怪）
  function focusPrompt() {
    try {
      $("prompt").focus({ preventScroll: true });
    } catch {
      $("prompt").focus();
    }
  }

  // ---- 启动 ----

  async function boot() {
    wire();
    applyRatio("1:1");
    paintRefs();
    try {
      const data = await api("/api/bootstrap");
      state.models = data.models || [];
      state.records = data.records || [];
      state.settings = { ...state.settings, ...(data.settings || {}) };
      paintModelBtn();
      paintSettings();
      if (state.settings.size && state.settings.size !== "auto") {
        const m = /^(\d+)x(\d+)$/.exec(state.settings.size);
        if (m) {
          state.width = Number(m[1]);
          state.height = Number(m[2]);
          state.ratio = nearestRatio(state.width, state.height);
          state.scale = nearestScale(Math.min(state.width, state.height));
          paintSize();
        }
      } else if (state.settings.size === "auto") {
        state.ratio = "auto";
        state.width = state.height = 0;
        paintSize();
      }
      paintRecords();
      if (data.error) showError(`读不到生图模型：${data.error}`);
      else if (!state.models.length) showError("novadesk 里还没有能生图的模型：在「设置 › 模型 › 生图」里选一个，或添加一个生图供应商");
    } catch (err) {
      showError(String(err?.message || err));
    }
    focusPrompt();
  }

  boot();
})();
