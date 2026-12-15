// 插件页：编辑本插件在 plugins.json 里的规则，全部经 _novadesk/bridge.js 读写。
// 页面只做一件事：给每条正则规则指定供应商（可选模型）和作用位置。
// 保存前在本地校验正则；真正发请求时中间件还会再校验一次，坏规则只跳过。
(() => {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const MAX_RULES = 100;
  const MAX_PATTERN = 4000;
  const PREVIEW_LIMIT = 200000;
  const CALL_TIMEOUT_MS = 8000;
  const BRIDGE_RETRIES = 12;
  const BRIDGE_DELAY_MS = 300;
  const SCRIPT_TIMEOUT_MS = 1500;

  const state = {
    options: {},
    rules: [],
    views: new Map(),
    dirty: false,
    reloadArmed: false,
    saving: false,
    started: false,
    bridgeOk: true,
  };

  // -------------------------------------------------------------------------
  // 纯函数：与中间件保持同一套规则语义
  // -------------------------------------------------------------------------

  function truthy(v) {
    if (v === true || v === 1) return true;
    if (typeof v === "string") {
      const s = v.trim().toLowerCase();
      return s === "true" || s === "1" || s === "on" || s === "yes";
    }
    return false;
  }

  function normalizeFlags(v) {
    if (typeof v !== "string") return "g";
    let out = "";
    for (const ch of "gimsu") {
      if (v.includes(ch) && !out.includes(ch)) out += ch;
    }
    return out;
  }

  // 复选框只控制 g / i，其它手写标志（m、s、u）原样保留。
  function flagsFrom(current, ignoreCase, global) {
    const extra = String(current || "").replace(/[gi]/g, "");
    let out = "";
    if (global) out += "g";
    if (ignoreCase) out += "i";
    for (const ch of "msu") if (extra.includes(ch)) out += ch;
    return out;
  }

  function splitList(value) {
    if (typeof value !== "string") return [];
    return value
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
  }

  function matchesTarget(want, candidates) {
    if (!want) return true;
    if (!candidates.length) return false;
    const w = want.toLowerCase();
    const prefix = w.endsWith("*");
    const head = prefix ? w.slice(0, -1) : w;
    return candidates.some((c) => (prefix ? c.startsWith(head) : c === w));
  }

  function modelCandidates(id) {
    const s = String(id || "").trim().toLowerCase();
    if (!s) return [];
    const out = [s];
    const parts = s.split("/").filter(Boolean);
    if (parts.length > 1) {
      out.push(parts[parts.length - 1]);
      out.push(parts.slice(1).join("/"));
    }
    return out;
  }

  function ruleInScope(rule, provider, model) {
    const providers = splitList(rule.provider);
    const models = splitList(rule.model);
    const p = String(provider || "").trim().toLowerCase();
    const m = String(model || "").trim().toLowerCase();
    if (providers.length && (!p || !providers.some((w) => matchesTarget(w, [p])))) return false;
    if (models.length && (!m || !models.some((w) => matchesTarget(w, modelCandidates(m))))) return false;
    return true;
  }

  function compileRule(rule) {
    if (!rule.pattern) return { error: "正则为空，这条规则不会生效" };
    if (rule.pattern.length > MAX_PATTERN) return { error: `正则过长（最多 ${MAX_PATTERN} 字符）` };
    try {
      return { re: new RegExp(rule.pattern, normalizeFlags(rule.flags)) };
    } catch (err) {
      return { error: "正则无效：" + ((err && err.message) || err) };
    }
  }

  // 测试区：按顺序执行规则。真实请求里中间件也会做同样的事。
  function applyText(text, rules) {
    let out = text;
    let applied = 0;
    const errors = [];
    for (const rule of rules) {
      const c = compileRule(rule);
      if (c.error) {
        errors.push(c.error);
        continue;
      }
      try {
        c.re.lastIndex = 0;
        const next = out.replace(c.re, rule.replacement);
        if (next !== out) {
          out = next;
          applied++;
        }
      } catch (err) {
        errors.push("替换失败：" + ((err && err.message) || err));
      }
    }
    return { text: out, applied, errors };
  }

  function newId() {
    return "r-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 7);
  }

  function makeRule(raw = {}) {
    const r = raw && typeof raw === "object" ? raw : {};
    const provider =
      typeof r.provider === "string"
        ? r.provider
        : Array.isArray(r.providers)
          ? r.providers.join(", ")
          : "";
    const model =
      typeof r.model === "string" ? r.model : Array.isArray(r.models) ? r.models.join(", ") : "";
    return {
      id: typeof r.id === "string" && r.id ? r.id : newId(),
      enabled: r.enabled !== false,
      provider,
      model,
      target: r.target === "messages" || r.target === "all" ? r.target : "system",
      pattern: typeof r.pattern === "string" ? r.pattern : "",
      flags: typeof r.flags === "string" ? r.flags : "g",
      replacement: typeof r.replacement === "string" ? r.replacement : "",
    };
  }

  // -------------------------------------------------------------------------
  // DOM 构建
  // -------------------------------------------------------------------------

  function h(tag, props = {}, children = []) {
    const node = document.createElement(tag);
    for (const key of Object.keys(props)) {
      const val = props[key];
      if (val === undefined || val === null) continue;
      if (key === "class") node.className = val;
      else if (key === "text") node.textContent = val;
      else if (key === "dataset") Object.assign(node.dataset, val);
      else if (key === "attrs") {
        for (const a of Object.keys(val)) node.setAttribute(a, val[a]);
      } else node[key] = val;
    }
    for (const child of children) {
      if (child !== undefined && child !== null) node.appendChild(child);
    }
    return node;
  }

  function setStatus(text, kind) {
    const el = $("status");
    if (!el) return;
    el.textContent = text || "";
    el.dataset.kind = kind || "";
  }

  function setTestStatus(text, kind) {
    const el = $("test-status");
    if (!el) return;
    el.textContent = text || "";
    el.dataset.kind = kind || "";
  }

  // 页面运行在只开 allow-scripts 的沙箱 iframe 里，confirm() 会被浏览器拦掉。
  // 用“再点一次”代替弹窗：第一次只提醒，第二次才丢弃修改重新读取。
  function setReloadLabel(text) {
    const btn = $("reload");
    if (btn) btn.textContent = text;
  }

  function disarmReload() {
    if (!state.reloadArmed) return;
    state.reloadArmed = false;
    setReloadLabel("重新读取");
  }

  function markDirty() {
    state.dirty = true;
    // 已经按过一次「重新读取」时，再改一个字段不该让第二次点击丢掉这次修改；
    // 那条“再点一次”的提醒也随之过期。
    const wasArmed = state.reloadArmed;
    disarmReload();
    if (wasArmed) setStatus("");
    const d = $("dirty");
    if (d) d.hidden = false;
  }

  function updateDirtyBadge() {
    const d = $("dirty");
    if (d) d.hidden = !state.dirty;
  }

  function updateRuleError(view) {
    const rule = view.rule;
    let msg = "";
    let kind = "";
    if (!view.pattern.value) {
      msg = "正则为空，这条规则不会生效";
      kind = "warn";
    } else if (view.pattern.value.length > MAX_PATTERN) {
      msg = `正则过长（最多 ${MAX_PATTERN} 字符）`;
      kind = "error";
    } else {
      const flags = normalizeFlags(flagsFrom(rule.flags, view.i.checked, view.g.checked));
      try {
        new RegExp(view.pattern.value, flags);
      } catch (err) {
        msg = "正则无效：" + ((err && err.message) || err);
        kind = "error";
      }
    }
    view.error.textContent = msg;
    view.error.hidden = !msg;
    view.error.dataset.kind = kind;
    view.card.classList.toggle("has-error", kind === "error");
  }

  function actionButton(act, label, aria) {
    return h("button", {
      type: "button",
      class: "rule-action",
      text: label,
      dataset: { act },
      attrs: { "aria-label": aria },
    });
  }

  function buildCard(rule, index) {
    const card = h("article", {
      class: "rule" + (rule.enabled ? "" : " is-off"),
      dataset: { id: rule.id },
    });

    const enabled = h("input", {
      type: "checkbox",
      checked: rule.enabled,
      dataset: { field: "enabled" },
      attrs: { "aria-label": `第 ${index + 1} 条规则：启用` },
    });
    const head = h("header", { class: "rule-head" }, [
      h("label", { class: "inline-control rule-enable" }, [enabled, h("span", { text: "启用" })]),
      h("span", { class: "rule-index", text: `规则 ${index + 1}` }),
      h("div", { class: "rule-actions" }, [
        actionButton("up", "上移", `上移第 ${index + 1} 条规则`),
        actionButton("down", "下移", `下移第 ${index + 1} 条规则`),
        actionButton("dup", "复制", `复制第 ${index + 1} 条规则`),
        actionButton("del", "删除", `删除第 ${index + 1} 条规则`),
      ]),
    ]);

    const provider = h("input", {
      type: "text",
      value: rule.provider,
      placeholder: "留空 = 所有供应商，例如 codex, acme*",
      spellcheck: false,
      dataset: { field: "provider" },
      attrs: { list: "provider-list", "aria-label": "供应商" },
    });
    const model = h("input", {
      type: "text",
      value: rule.model,
      placeholder: "留空 = 所有模型，例如 gpt-5*",
      spellcheck: false,
      dataset: { field: "model" },
      attrs: { "aria-label": "模型（可选）" },
    });
    const target = h("select", {
      dataset: { field: "target" },
      attrs: { "aria-label": "作用位置" },
    });
    for (const [value, label] of [
      ["system", "系统提示词"],
      ["messages", "消息文本"],
      ["all", "两者都改"],
    ]) {
      target.appendChild(h("option", { value, text: label }));
    }
    target.value = rule.target;

    const pattern = h("input", {
      type: "text",
      value: rule.pattern,
      placeholder: "例如 ^You are Claude Code$",
      spellcheck: false,
      class: "mono",
      dataset: { field: "pattern" },
      attrs: { "aria-label": "正则" },
    });
    const flagI = h("input", {
      type: "checkbox",
      checked: rule.flags.includes("i"),
      dataset: { field: "flag-i" },
      attrs: { "aria-label": "忽略大小写（i）" },
    });
    const flagG = h("input", {
      type: "checkbox",
      checked: rule.flags.includes("g"),
      dataset: { field: "flag-g" },
      attrs: { "aria-label": "替换全部（g）" },
    });
    const flags = h("fieldset", { class: "flags" }, [
      h("legend", { text: "标志" }),
      h("label", { class: "inline-control" }, [flagI, h("span", { text: "忽略大小写（i）" })]),
      h("label", { class: "inline-control" }, [flagG, h("span", { text: "替换全部（g）" })]),
    ]);
    const replacement = h("textarea", {
      rows: 2,
      value: rule.replacement,
      placeholder: "留空 = 删除匹配内容；支持 $1、$& 等",
      spellcheck: false,
      dataset: { field: "replacement" },
      attrs: { "aria-label": "替换为" },
    });
    const error = h("p", {
      class: "rule-error",
      hidden: true,
      dataset: { field: "error" },
      attrs: { role: "alert" },
    });

    const body = h("div", { class: "rule-body" }, [
      h("label", { class: "field" }, [
        h("span", { class: "label", text: "供应商" }),
        provider,
        h("small", {
          class: "field-hint",
          text: "留空或 * = 所有供应商；逗号分隔多个；结尾 * 是前缀匹配。",
        }),
      ]),
      h("label", { class: "field" }, [
        h("span", { class: "label", text: "模型（可选）" }),
        model,
        h("small", {
          class: "field-hint",
          text: "短名或 provider/model 都行；结尾 * 是前缀匹配。",
        }),
      ]),
      h("label", { class: "field" }, [
        h("span", { class: "label", text: "作用位置" }),
        target,
        h("small", {
          class: "field-hint",
          text: "系统提示词 = system / developer / instructions / systemInstruction。",
        }),
      ]),
      h("label", { class: "field" }, [
        h("span", { class: "label", text: "正则" }),
        pattern,
        h("small", {
          class: "field-hint",
          text: "JavaScript 正则；不勾 g 只替换第一处。",
        }),
      ]),
      flags,
      h("label", { class: "field last-field" }, [
        h("span", { class: "label", text: "替换为" }),
        replacement,
        h("small", {
          class: "field-hint",
          text: "替换字符串按 JS 语义处理 $1、$<name>、$&、$$。",
        }),
      ]),
      error,
    ]);

    card.appendChild(head);
    card.appendChild(body);

    const view = {
      card,
      rule,
      enabled,
      provider,
      model,
      target,
      pattern,
      i: flagI,
      g: flagG,
      replacement,
      error,
    };

    enabled.addEventListener("change", () => {
      card.classList.toggle("is-off", !enabled.checked);
      markDirty();
    });
    for (const input of [provider, model, pattern, replacement]) {
      input.addEventListener("input", () => {
        markDirty();
        updateRuleError(view);
      });
    }
    target.addEventListener("change", markDirty);
    for (const box of [flagI, flagG]) {
      box.addEventListener("change", () => {
        rule.flags = flagsFrom(rule.flags, flagI.checked, flagG.checked);
        markDirty();
        updateRuleError(view);
      });
    }

    const actions = {
      up: () => moveRule(rule.id, -1),
      down: () => moveRule(rule.id, 1),
      dup: () => duplicateRule(rule.id),
      del: () => deleteRule(rule.id),
    };
    for (const [act, fn] of Object.entries(actions)) {
      const btn = findAction(card, act);
      if (btn) btn.addEventListener("click", fn);
    }

    updateRuleError(view);
    return view;
  }

  function findAction(card, act) {
    let found = null;
    (function walk(node) {
      for (const child of node.children || []) {
        if (child.dataset && child.dataset.act === act) found = child;
        walk(child);
      }
    })(card);
    return found;
  }

  function renderRules() {
    const box = $("rules");
    if (!box) return;
    state.views.clear();
    box.replaceChildren();
    state.rules.forEach((rule, index) => {
      const view = buildCard(rule, index);
      box.appendChild(view.card);
      state.views.set(rule.id, view);
    });
    const empty = $("empty");
    if (empty) empty.hidden = state.rules.length > 0;
  }

  // -------------------------------------------------------------------------
  // 编辑
  // -------------------------------------------------------------------------

  function addRule() {
    if (!state.bridgeOk) return;
    if (state.rules.length >= MAX_RULES) {
      setStatus(`最多 ${MAX_RULES} 条规则。`, "error");
      return;
    }
    const rule = makeRule({ enabled: true, target: "system", flags: "g" });
    state.rules.push(rule);
    renderRules();
    markDirty();
    const view = state.views.get(rule.id);
    if (view && typeof view.pattern.focus === "function") view.pattern.focus();
  }

  function deleteRule(id) {
    const i = state.rules.findIndex((r) => r.id === id);
    if (i < 0) return;
    state.rules.splice(i, 1);
    renderRules();
    markDirty();
  }

  function moveRule(id, delta) {
    const i = state.rules.findIndex((r) => r.id === id);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= state.rules.length) return;
    const [rule] = state.rules.splice(i, 1);
    state.rules.splice(j, 0, rule);
    renderRules();
    markDirty();
  }

  function duplicateRule(id) {
    const i = state.rules.findIndex((r) => r.id === id);
    if (i < 0 || state.rules.length >= MAX_RULES) return;
    const copy = makeRule({ ...state.rules[i], id: undefined });
    state.rules.splice(i + 1, 0, copy);
    renderRules();
    markDirty();
  }

  // 界面上看到的值才是保存的值。规则对象只用来保存 id 和手写的额外标志。
  function collectRules() {
    const out = [];
    for (const rule of state.rules) {
      const v = state.views.get(rule.id);
      if (!v) {
        out.push({ ...rule });
        continue;
      }
      out.push({
        id: rule.id,
        enabled: v.enabled.checked,
        provider: v.provider.value.trim(),
        model: v.model.value.trim(),
        target: v.target.value,
        pattern: v.pattern.value,
        flags: normalizeFlags(flagsFrom(rule.flags, v.i.checked, v.g.checked)),
        replacement: v.replacement.value,
      });
    }
    return out;
  }

  // -------------------------------------------------------------------------
  // 读取 / 保存
  // -------------------------------------------------------------------------

  function fill(opts) {
    state.options = opts && typeof opts === "object" ? { ...opts } : {};
    const enabled = $("enabled");
    if (enabled) enabled.checked = truthy(state.options.enabled);
    const rawRules = Array.isArray(state.options.rules) ? state.options.rules : [];
    state.rules = rawRules.slice(0, MAX_RULES).map(makeRule);
    renderRules();
    state.dirty = false;
    disarmReload();
    updateDirtyBadge();
    showCurrent(state.options);
  }

  function showCurrent(opts) {
    const box = $("current");
    const body = $("current-body");
    if (!box || !body) return;
    if (!opts || typeof opts !== "object" || !Object.keys(opts).length) {
      box.hidden = true;
      body.textContent = "";
      return;
    }
    box.hidden = false;
    body.textContent = JSON.stringify(opts, null, 2);
  }

  async function load(quiet) {
    if (!quiet) setStatus("读取中…");
    try {
      const opts = await withTimeout(callBridge(globalThis.novadesk && globalThis.novadesk.options, "get"), "读取选项");
      fill(opts && typeof opts === "object" ? opts : {});
      if (!quiet) setStatus("");
    } catch (err) {
      setStatus("读取失败：" + friendly(err), "error");
    }
  }

  async function save(ev) {
    if (ev && typeof ev.preventDefault === "function") ev.preventDefault();
    if (state.saving) return;
    disarmReload();
    state.saving = true;
    const btn = $("save");
    if (btn) btn.disabled = true;
    try {
      const rules = collectRules();
      for (let i = 0; i < rules.length; i++) {
        const r = rules[i];
        if (!r.enabled || !r.pattern) continue;
        try {
          new RegExp(r.pattern, r.flags);
        } catch (err) {
          const view = state.views.get(r.id);
          if (view) updateRuleError(view);
          setStatus(`第 ${i + 1} 条规则的正则无效：${(err && err.message) || err}`, "error");
          return;
        }
      }
      setStatus("保存中…");
      const next = { ...state.options, enabled: $("enabled").checked, rules };
      await withTimeout(callBridge(globalThis.novadesk && globalThis.novadesk.options, "set", [next]), "保存");
      let saved = next;
      try {
        saved = await withTimeout(callBridge(globalThis.novadesk && globalThis.novadesk.options, "get"), "读回保存结果");
      } catch (err) {
        // 读不回就用刚写进去的值，至少界面是对的
      }
      fill(saved && typeof saved === "object" ? saved : next);
      const valid = collectRules().filter((r) => r.enabled && r.pattern).length;
      setStatus(
        valid ? "已保存，下一个请求生效。" : "已保存；当前没有有效规则。",
        valid ? "ok" : "warn",
      );
    } catch (err) {
      setStatus("保存失败：" + friendly(err), "error");
    } finally {
      state.saving = false;
      if (btn) btn.disabled = false;
    }
  }

  async function reload(ev) {
    if (ev && typeof ev.preventDefault === "function") ev.preventDefault();
    if (state.dirty && !state.reloadArmed) {
      state.reloadArmed = true;
      setReloadLabel("确认重新读取");
      setStatus("有未保存的修改。再点一次「重新读取」会丢弃它们。", "warn");
      return;
    }
    disarmReload();
    await load(false);
  }

  // -------------------------------------------------------------------------
  // 供应商列表与测试区
  // -------------------------------------------------------------------------

  async function loadProviders() {
    const hint = $("provider-hint");
    const dl = $("provider-list");
    if (!dl) return;
    try {
      const novadesk = globalThis.novadesk;
      if (!novadesk || typeof novadesk.read !== "function") throw new Error("页面不支持读取供应商列表");
      const res = await withTimeout(novadesk.read("providers:list"), "读取供应商列表");
      const list = Array.isArray(res)
        ? res
        : res && Array.isArray(res.providers)
          ? res.providers
          : res && Array.isArray(res.data)
            ? res.data
            : [];
      dl.replaceChildren();
      let n = 0;
      for (const item of list) {
        const id =
          typeof item === "string"
            ? item
            : item && typeof item.id === "string"
              ? item.id
              : item && typeof item.provider === "string"
                ? item.provider
                : "";
        if (!id) continue;
        const name = item && typeof item === "object" && typeof item.name === "string" ? item.name : id;
        const opt = document.createElement("option");
        opt.value = id;
        opt.textContent = name && name !== id ? `${name}（${id}）` : id;
        dl.appendChild(opt);
        n++;
      }
      if (hint) hint.textContent = n ? `已读取 ${n} 个供应商，输入框里可以直接选。` : "可以手动填写供应商 id。";
    } catch (err) {
      if (hint) hint.textContent = "没有读到供应商列表，可以手动填写供应商 id。";
    }
  }

  function previewRules() {
    const provider = $("test-provider") ? $("test-provider").value : "";
    const model = $("test-model") ? $("test-model").value : "";
    return collectRules().filter((r) => r.enabled && ruleInScope(r, provider, model));
  }

  function runPreview() {
    const out = $("test-result");
    if (!out) return;
    const sample = $("sample") ? $("sample").value : "";
    if (!sample) {
      out.textContent = "";
      setTestStatus("先输入一段示例文本。", "");
      return;
    }
    if (sample.length > PREVIEW_LIMIT) {
      out.textContent = "";
      setTestStatus(`示例超过 ${PREVIEW_LIMIT} 字符，已跳过预览。`, "error");
      return;
    }
    const rules = previewRules();
    if (!rules.length) {
      out.textContent = sample;
      setTestStatus("没有规则匹配这个供应商/模型。", "warn");
      return;
    }
    const result = applyText(sample, rules);
    out.textContent = result.text;
    const parts = [];
    parts.push(result.applied ? `已应用 ${result.applied} 条规则` : "规则没有匹配到文本");
    for (const err of result.errors) parts.push(err);
    if (!truthy($("enabled") && $("enabled").checked)) parts.push("插件当前未启用");
    setTestStatus(parts.join("；"), result.errors.length ? "error" : "");
  }

  // -------------------------------------------------------------------------
  // 桥接
  // -------------------------------------------------------------------------

  function withTimeout(promise, what) {
    return new Promise((resolve, reject) => {
      let done = false;
      const timer = setTimeout(() => {
        if (done) return;
        done = true;
        reject(
          new Error(
            `窗口 ${CALL_TIMEOUT_MS / 1000} 秒没有回应${what}。多半是 novadesk 版本比插件旧，或页面是缓存的旧版：强制刷新一次（Ctrl+Shift+R），还不行就重启 novadesk。`,
          ),
        );
      }, CALL_TIMEOUT_MS);
      Promise.resolve(promise).then(
        (value) => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          resolve(value);
        },
        (err) => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          reject(err);
        },
      );
    });
  }

  function callBridge(obj, method, args) {
    if (!obj || typeof obj[method] !== "function") {
      throw new Error(`窗口没有提供 ${method} 接口，novadesk 版本可能比插件旧。`);
    }
    return obj[method].apply(obj, args || []);
  }

  function friendly(err) {
    const m = String((err && err.message) || err || "");
    if (/once a second|429/i.test(m)) {
      return "刚保存过一次，novadesk 限制每秒只能写一次，等一秒再试。";
    }
    if (/没有提供/.test(m)) return m;
    if (/is not a function|Cannot read properties/i.test(m)) {
      return "页面桥接不完整，novadesk 版本可能比插件旧，或脚本没有加载成功。强制刷新一次（Ctrl+Shift+R），还不行就重启 novadesk。";
    }
    return m;
  }

  function stopControls() {
    state.bridgeOk = false;
    for (const id of ["save", "reload", "enabled", "add-rule", "run-test", "sample", "test-provider", "test-model"]) {
      const el = $(id);
      if (el) el.disabled = true;
    }
  }

  function addScript(src, timeoutMs) {
    return new Promise((resolve) => {
      if (!document.createElement || !document.head) return resolve(false);
      const s = document.createElement("script");
      const done = (ok) => {
        clearTimeout(timer);
        resolve(ok);
      };
      const timer = setTimeout(() => done(false), timeoutMs || SCRIPT_TIMEOUT_MS);
      s.src = src;
      s.onload = () => done(true);
      s.onerror = () => done(false);
      document.head.appendChild(s);
    });
  }

  async function ensureBridge(attempt = 0) {
    if (globalThis.novadesk) return true;
    if (attempt >= BRIDGE_RETRIES) return false;
    if (attempt > 0) await new Promise((r) => setTimeout(r, BRIDGE_DELAY_MS));
    if (globalThis.novadesk) return true;
    await addScript("_novadesk/bridge.js?retry=" + attempt);
    return ensureBridge(attempt + 1);
  }

  async function start() {
    if (state.started) return;
    state.started = true;
    try {
      await withTimeout(Promise.resolve(globalThis.novadesk && globalThis.novadesk.ready), "完成握手");
    } catch (err) {
      setStatus("窗口没有应答：" + friendly(err), "error");
      stopControls();
      return;
    }
    if (!globalThis.novadesk) {
      setStatus("页面桥接没有加载成功，请刷新页面（Ctrl+Shift+R）再试。", "error");
      stopControls();
      return;
    }
    await load(true);
    loadProviders();
  }

  // -------------------------------------------------------------------------
  // 启动
  // -------------------------------------------------------------------------

  function bindStatic() {
    const add = $("add-rule");
    if (add) add.addEventListener("click", addRule);
    const saveBtn = $("save");
    if (saveBtn) saveBtn.addEventListener("click", save);
    const reloadBtn = $("reload");
    if (reloadBtn) reloadBtn.addEventListener("click", reload);
    const run = $("run-test");
    if (run) run.addEventListener("click", runPreview);
    const enabled = $("enabled");
    if (enabled) enabled.addEventListener("change", markDirty);
  }

  const bootHint = $("boot-hint");
  if (bootHint && typeof bootHint.remove === "function") bootHint.remove();

  bindStatic();
  if (globalThis.novadesk) {
    start();
  } else {
    ensureBridge().then((ok) => {
      if (ok && globalThis.novadesk) {
        start();
        return;
      }
      setStatus("页面桥接没有加载成功，请刷新页面（Ctrl+Shift+R）再试。", "error");
      stopControls();
    });
  }
})();
