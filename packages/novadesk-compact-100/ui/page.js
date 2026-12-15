(() => {
  // ui/config.js
  var DEFAULT_RULE = Object.freeze({
    providerId: "",
    enabled: true,
    threshold: 90,
    keepRecent: 6,
    mode: "archive",
    resetSession: true,
    nativeSignalTokens: 2e6
  });
  var object = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
  var text = (value) => typeof value === "string" ? value.trim() : "";
  function normalizeOptions(raw) {
    const source = object(raw) ? raw : {};
    const { summarizer: retiredService, gatewayTimeoutMs: retiredTimeout, ...settings } = source;
    return {
      ...settings,
      enabled: source.enabled ?? true,
      rules: (Array.isArray(source.rules) ? source.rules : []).map((value) => {
        const rule = object(value) ? value : {};
        const normalized = { ...DEFAULT_RULE, ...rule, providerId: text(rule.providerId) };
        if (rule.keepRecent === void 0 && Number.isInteger(normalized.threshold) && normalized.threshold >= 2) {
          normalized.keepRecent = Math.min(DEFAULT_RULE.keepRecent, normalized.threshold - 1);
        }
        return normalized;
      })
    };
  }
  function validateOptions(raw) {
    const errors = [];
    const add = (path, message) => errors.push({ path, message });
    if (raw === void 0 || raw === null) return errors;
    if (!object(raw)) return [{ path: "options", message: "配置必须是一个 JSON 对象。" }];
    if (raw.enabled !== void 0 && typeof raw.enabled !== "boolean") add("enabled", "总开关必须是 true 或 false。");
    if (raw.rules !== void 0 && !Array.isArray(raw.rules)) add("rules", "供应商规则必须是数组。");
    if (Array.isArray(raw.rules) && raw.rules.length > 100) add("rules", "最多配置 100 个供应商。");
    const options = normalizeOptions(raw);
    const seen = [];
    options.rules.forEach((rule, index) => {
      const path = `rules.${index}`;
      if (!object(raw.rules[index])) {
        add(path, "每条供应商规则必须是对象。");
        return;
      }
      if (!rule.providerId || rule.providerId.length > 200 || /[\s\u0000-\u001f]/.test(rule.providerId) || ["__proto__", "constructor", "prototype"].includes(rule.providerId)) {
        add(`${path}.providerId`, "请填写有效的供应商 ID，不能包含空格。");
      } else if (rule.providerId.startsWith("auto/") || rule.providerId.startsWith("group/") && !/^group\/[^/:[\]]+$/.test(rule.providerId)) {
        add(`${path}.providerId`, "路由请填写完整的 group/路由ID，不带模型后缀；自动路由的 ID 可在 NovaDesk 路由设置中查看。");
      } else if (seen.includes(rule.providerId)) {
        add(`${path}.providerId`, "这个供应商或路由已经有一条规则。");
      }
      seen.push(rule.providerId);
      for (const field of rule.mode === "archive" ? ["enabled", "resetSession"] : ["enabled"]) {
        if (typeof rule[field] !== "boolean") add(`${path}.${field}`, "开关必须是 true 或 false。");
      }
      if (!Number.isInteger(rule.threshold) || rule.threshold < 2 || rule.threshold > 1e4) {
        add(`${path}.threshold`, "触发轮数必须是 2 到 10000 之间的整数。");
      }
      if (rule.mode === "archive" && (!Number.isInteger(rule.keepRecent) || rule.keepRecent < 1 || rule.keepRecent >= rule.threshold)) {
        add(`${path}.keepRecent`, "保留轮数必须至少为 1，并小于触发轮数。");
      }
      if (rule.mode === "native" && (!Number.isInteger(rule.nativeSignalTokens) || rule.nativeSignalTokens < 1e3 || rule.nativeSignalTokens > 1e9)) {
        add(`${path}.nativeSignalTokens`, "原生压缩触发信号必须是 1000 到 1000000000 之间的整数，并高于客户端自动压缩阈值。");
      }
      if (!["archive", "native"].includes(rule.mode)) {
        add(`${path}.mode`, rule.mode === "summary" ? `旧版「模型摘要」已移除。请在插件选项 JSON 中把 ${path}.mode 改为 archive（历史合并）或 native（原生压缩），再重新打开页面。` : "请选择历史合并或原生压缩。");
      } else if (rule.providerId.startsWith("group/") && rule.mode !== "native") {
        add(`${path}.mode`, "整个路由的保护请选择原生压缩；历史合并请单独配置实际供应商。");
      }
    });
    return errors;
  }

  // node_modules/lucide/dist/esm/icons/archive.mjs
  var Archive = [
    ["rect", { width: "20", height: "5", x: "2", y: "3", rx: "1" }],
    ["path", { d: "M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8" }],
    ["path", { d: "M10 12h4" }]
  ];

  // node_modules/lucide/dist/esm/icons/check.mjs
  var Check = [["path", { d: "M20 6 9 17l-5-5" }]];

  // node_modules/lucide/dist/esm/icons/chevron-right.mjs
  var ChevronRight = [["path", { d: "m9 18 6-6-6-6" }]];

  // node_modules/lucide/dist/esm/icons/info.mjs
  var Info = [
    ["circle", { cx: "12", cy: "12", r: "10" }],
    ["path", { d: "M12 16v-4" }],
    ["path", { d: "M12 8h.01" }]
  ];

  // node_modules/lucide/dist/esm/icons/minimize-2.mjs
  var Minimize2 = [
    ["path", { d: "m14 10 7-7" }],
    ["path", { d: "M20 10h-6V4" }],
    ["path", { d: "m3 21 7-7" }],
    ["path", { d: "M4 14h6v6" }]
  ];

  // node_modules/lucide/dist/esm/icons/minus.mjs
  var Minus = [["path", { d: "M5 12h14" }]];

  // node_modules/lucide/dist/esm/icons/plus.mjs
  var Plus = [
    ["path", { d: "M5 12h14" }],
    ["path", { d: "M12 5v14" }]
  ];

  // node_modules/lucide/dist/esm/icons/rotate-ccw.mjs
  var RotateCcw = [
    ["path", { d: "M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" }],
    ["path", { d: "M3 3v5h5" }]
  ];

  // node_modules/lucide/dist/esm/icons/server.mjs
  var Server = [
    ["rect", { width: "20", height: "8", x: "2", y: "2", rx: "2", ry: "2" }],
    ["rect", { width: "20", height: "8", x: "2", y: "14", rx: "2", ry: "2" }],
    ["line", { x1: "6", x2: "6.01", y1: "6", y2: "6" }],
    ["line", { x1: "6", x2: "6.01", y1: "18", y2: "18" }]
  ];

  // node_modules/lucide/dist/esm/icons/trash.mjs
  var Trash = [
    ["path", { d: "M10 11v6" }],
    ["path", { d: "M14 11v6" }],
    ["path", { d: "M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" }],
    ["path", { d: "M3 6h18" }],
    ["path", { d: "M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" }]
  ];

  // node_modules/lucide/dist/esm/icons/workflow.mjs
  var Workflow = [
    ["rect", { width: "8", height: "8", x: "3", y: "3", rx: "2" }],
    ["path", { d: "M7 11v4a2 2 0 0 0 2 2h4" }],
    ["rect", { width: "8", height: "8", x: "13", y: "13", rx: "2" }]
  ];

  // ui/icons.mjs
  function escapeAttribute(value) {
    return String(value).replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");
  }
  function renderIcon(nodes) {
    const children = nodes.map(([tag, attributes]) => `<${tag} ${Object.entries(attributes).map(([key, value]) => `${key}="${escapeAttribute(value)}"`).join(" ")}/>`).join("");
    return `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${children}</svg>`;
  }
  var icons = {
    compact: renderIcon(Minimize2),
    archive: renderIcon(Archive),
    native: renderIcon(RotateCcw),
    plus: renderIcon(Plus),
    minus: renderIcon(Minus),
    provider: renderIcon(Server),
    route: renderIcon(Workflow),
    trash: renderIcon(Trash),
    info: renderIcon(Info),
    check: renderIcon(Check),
    chevron: renderIcon(ChevronRight)
  };

  // ui/layout.mjs
  var disclosure = `<span class="disclosure-icon" aria-hidden="true">${icons.chevron}</span>`;
  var layout = `
  <header class="page-header full-only">
    <span class="eyebrow">NOVADESK · 网关插件</span>
    <h1>自动压缩</h1>
    <p class="subtitle">为有限轮数的供应商，提前整理长对话。</p>
  </header>
  <div id="error-summary" class="error-summary" role="alert" tabindex="-1" hidden></div>
  <fieldset id="settings-controls" disabled>
    <legend class="sr-only">自动压缩设置</legend>
    <section class="card master-card full-only" aria-label="总开关">
      <div class="master-label"><span class="brand-mark" aria-hidden="true">${icons.compact}</span><div><h2>启用自动压缩</h2><p id="master-state">按已配置的规则生效</p></div></div>
      <label class="switch"><input id="enabled" type="checkbox" role="switch"><span class="switch-track" aria-hidden="true"></span><span class="sr-only">启用自动压缩</span></label>
    </section>
    <section class="rule-section" aria-label="压缩规则">
      <div class="section-heading full-only"><div><h2>压缩规则 <span id="rule-count" class="count">0</span></h2><p>先配置需要限制轮数的供应商。</p></div><button id="show-add" class="secondary" type="button" aria-expanded="false" aria-controls="add-panel"><span class="button-icon" aria-hidden="true">${icons.plus}</span>添加规则</button></div>
      <div class="scope-picker full-only" role="group" aria-label="规则分类">
        <button id="suppliers-tab" type="button" aria-pressed="true" aria-controls="rules"><span class="button-icon" aria-hidden="true">${icons.provider}</span>供应商 <span id="supplier-count" class="tab-count">0</span></button>
        <button id="routes-tab" type="button" aria-pressed="false" aria-controls="rules"><span class="button-icon" aria-hidden="true">${icons.route}</span>路由 <span id="route-count" class="tab-count">0</span><span class="optional">可选</span></button>
      </div>
      <p id="scope-description" class="scope-description full-only">仅在指定供应商处理请求时检查轮数，适合受限供应商优先、其他供应商兜底的路由。</p>
      <section id="add-panel" class="card add-panel" hidden aria-label="添加压缩规则">
        <div class="add-heading"><h3>添加规则</h3><p>选择作用范围，再选择要保护的目标。</p></div>
        <div class="field"><label for="target-kind">作用范围</label><select id="target-kind"><option value="provider">供应商</option><option value="route">路由 · 可选</option></select></div>
        <div id="supplier-fields" class="target-fields">
          <div class="field"><label for="provider-picker">供应商</label><select id="provider-picker" aria-describedby="provider-read-status"><option value="">选择供应商…</option></select><span id="provider-read-status" class="helper"></span></div>
          <div id="manual-provider-field" class="field" hidden><label for="manual-provider">供应商 ID</label><input id="manual-provider" placeholder="例如 my-relay" spellcheck="false" autocomplete="off"></div>
        </div>
        <div id="route-fields" class="target-fields" hidden>
          <div class="field"><label for="route-id">路由 ID</label><input id="route-id" placeholder="group/auto-my-model" spellcheck="false" autocomplete="off" aria-describedby="route-read-status"><span id="route-read-status" class="helper">当前 NovaDesk 未开放路由列表，请从网关的路由设置复制 ID，手动添加。可填写 group/… 或省略 group/ 前缀。</span></div>
          <p class="scope-callout">路由规则会在所有候选供应商成功回复时检查轮数，仅支持原生压缩。供应商规则够用时，无需添加。</p>
        </div>
        <p id="add-error" class="field-error" role="alert"></p>
        <div class="add-actions"><button id="cancel-add" type="button" class="secondary">取消</button><button id="add-rule" type="button">添加规则</button></div>
      </section>
      <div id="rules" class="rules"></div>
      <div id="empty" class="card empty" hidden><span id="empty-icon" class="empty-mark" aria-hidden="true">${icons.provider}</span><h3>添加第一个供应商</h3><p>只为有轮数限制的供应商设置规则。100 轮上限可从 90 轮触发开始。</p><button id="empty-add" class="secondary" type="button">添加供应商规则</button></div>
    </section>
    <aside class="notice"><span class="info-icon" aria-hidden="true">${icons.info}</span><p>原生压缩由 Codex 或 Claude Code 完成，整理后的同一份历史会用于后续供应商请求。</p></aside>
    <div class="help-group full-only">
      <details class="help-item"><summary>如何选择模式${disclosure}</summary><div class="details-content prose"><p><strong>原生压缩：</strong>在成功回复达到轮数时，提示 Codex / Claude Code 执行自己的摘要流程。保持客户端自动压缩开启，无需另配摘要服务；摘要会损失部分细节，用量显示会受到触发信号影响。</p><p><strong>历史合并：</strong>将旧的可读内容和工具记录合成一份历史，保留近期结构。不调用模型，也不保证减少 token；引用、加密内容或无法安全切分的工具链会跳过。</p><p>工作区由客户端继续管理。插件不能通用地重置供应商在服务端累计的会话次数；已被拒绝的请求也无法靠成功回复信号恢复。</p></div></details>
      <details class="help-item"><summary>供应商和路由有什么区别${disclosure}</summary><div class="details-content prose"><p><strong>供应商规则：</strong>只在指定供应商处理请求时检查，适合把受限供应商排在前面。原生模式需由它成功回答后触发。</p><p><strong>路由规则（可选）：</strong>无论当前选中哪家供应商，整个逻辑路由都会检查轮数。适合无限制主供应商长期回答、受限供应商偶尔兜底的场景，会使整个会话提前整理。</p><p>原生压缩整理的是客户端共享的历史，两种范围都不能让各家供应商分别保留不同的客户端历史。轮数取自请求可见历史，并不是每家供应商的独立调用次数。</p></div></details>
      <details class="help-item"><summary>网关与客户端设置${disclosure}</summary><div class="details-content prose"><p>在实际转发上游请求的 NovaDesk 网关配置即可，客户端可位于另一台机器。Codex 使用标准 Responses 网关；Claude Code 使用 Anthropic Messages 网关。保留原始调用方信息的多级 NovaDesk 转发也适用。</p><p>Codex 自带账号登录的直通路径不经过本插件。自定义模型需由客户端正确识别上下文窗口；摘要请求应交给能接受完整历史的模型，可在 NovaDesk 路由设置中使用“压缩请求”条件。</p></div></details>
    </div>
  </fieldset>
  <footer class="save-bar" data-state="loading"><div class="save-message"><span class="status-dot" aria-hidden="true"></span><div><p id="status" role="status" aria-live="polite">正在读取配置…</p><p id="save-hint" class="helper">更改保存后，从下一次请求起生效。</p></div></div><div class="save-actions"><button id="undo-remove" type="button" class="secondary" hidden>撤销移除</button><button id="discard" type="button" class="quiet" disabled>还原更改</button><button id="save" type="button" disabled>保存更改</button></div></footer>`;

  // ui/app.mjs
  var copySettings = (value) => JSON.parse(JSON.stringify(value));
  function node(document2, tag, className, text2) {
    const element = document2.createElement(tag);
    if (className) element.className = className;
    if (text2 !== void 0) element.textContent = text2;
    return element;
  }
  async function createSettingsPage(document2, bridge) {
    const root = document2.getElementById("app");
    root.innerHTML = layout;
    const $ = (id) => document2.getElementById(id);
    const panel = document2.body.dataset.variant === "panel";
    const fields = /* @__PURE__ */ new Map();
    const touched = /* @__PURE__ */ new Set();
    const globalTouched = /* @__PURE__ */ new Set();
    let draft;
    let savedDraft;
    let providers = [];
    let providerReadFailed = false;
    let scope = "provider";
    let scopedId = "";
    let saving = false;
    let loaded = false;
    let serial = 0;
    let removed;
    let addTrigger;
    const canEdit = () => loaded && !panel && !saving;
    const kindOf = (rule) => rule.providerId.startsWith("group/") ? "route" : "provider";
    const status = (text2, error = false, state = "ready") => {
      $("status").textContent = text2;
      $("status").classList.toggle("error-text", error);
      document2.querySelector(".save-bar").dataset.state = error ? "error" : state;
    };
    function renderGlobals() {
      $("enabled").checked = draft.enabled;
      const active = draft.rules.filter((rule) => rule.enabled).length;
      $("master-state").textContent = draft.enabled ? `已开启 · ${active} 条规则生效` : "已关闭 · 所有规则暂停生效";
      for (const card of $("rules").children) {
        const rule = draft.rules.find((candidate) => candidate.providerId === card.dataset.providerId);
        if (rule) updateRuleHint(card, rule);
      }
    }
    function dirty() {
      if (!canEdit()) return;
      status("有未保存的更改", false, "dirty");
      $("save").disabled = false;
      $("discard").disabled = false;
    }
    function register(element, path, container = element.parentNode) {
      fields.set(path, element);
      const error = node(document2, "span", "field-error");
      error.id = element.id + "-error";
      error.hidden = true;
      container.append(error);
      const description = element.getAttribute("aria-describedby");
      element.setAttribute("aria-describedby", [description, error.id].filter(Boolean).join(" "));
      return element;
    }
    function clearErrors() {
      $("error-summary").hidden = true;
      $("error-summary").replaceChildren();
      for (const element of fields.values()) {
        element.removeAttribute("aria-invalid");
        const error = $(element.id + "-error");
        if (error) error.hidden = true;
      }
    }
    function showErrors(errors) {
      clearErrors();
      const heading = node(document2, "strong", "", "请先检查以下设置：");
      const list = node(document2, "ul");
      for (const error of errors) {
        const item = node(document2, "li");
        const field = fields.get(error.path);
        if (field) {
          const card = field.closest("[data-provider-id]");
          if (card?.hidden) setScope(card.dataset.providerId.startsWith("group/") ? "route" : "provider");
          const details = field.closest("details");
          if (details) details.open = true;
          field.setAttribute("aria-invalid", "true");
          const detail = $(field.id + "-error");
          detail.textContent = error.message;
          detail.hidden = false;
          const link = node(document2, "a", "", error.message);
          link.href = "#" + field.id;
          link.addEventListener("click", (event) => {
            event.preventDefault();
            if (card?.hidden) setScope(card.dataset.providerId.startsWith("group/") ? "route" : "provider");
            field.focus();
          });
          item.append(link);
        } else item.textContent = error.message;
        list.append(item);
      }
      $("error-summary").append(heading, list);
      $("error-summary").hidden = false;
      $("error-summary").focus();
      status("配置尚未保存，请检查标出的设置。", true);
    }
    function validateField(element, path) {
      const error = $(element.id + "-error");
      const invalid = validateOptions(draft).find((item) => item.path === path);
      if (invalid) element.setAttribute("aria-invalid", "true");
      else element.removeAttribute("aria-invalid");
      error.textContent = invalid?.message ?? "";
      error.hidden = !invalid;
    }
    function manageRuleSettings(rule) {
      if (rule.mode === "native") {
        if (!Number.isInteger(rule.nativeSignalTokens) || rule.nativeSignalTokens < 1e3 || rule.nativeSignalTokens > 1e9) {
          rule.nativeSignalTokens = DEFAULT_RULE.nativeSignalTokens;
        }
      } else if (rule.mode === "archive") {
        if (typeof rule.resetSession !== "boolean") rule.resetSession = DEFAULT_RULE.resetSession;
        if (Number.isInteger(rule.threshold) && rule.threshold >= 2 && rule.threshold <= 1e4) {
          rule.keepRecent = Math.min(
            Number.isInteger(rule.keepRecent) && rule.keepRecent >= 1 ? rule.keepRecent : DEFAULT_RULE.keepRecent,
            rule.threshold - 1
          );
        }
      }
    }
    function addField(card, rule, index, field, label, type) {
      const group = node(document2, "div", "field");
      const id = `rule-${++serial}-${field}`;
      const caption = node(document2, "label", "", label);
      caption.htmlFor = id;
      const input = node(document2, "input");
      input.id = id;
      input.dataset.field = field;
      input.type = type;
      if (type === "number") {
        input.min = "2";
        input.max = "10000";
        input.step = "1";
      }
      if (type === "checkbox") input.checked = rule[field];
      else input.value = rule[field];
      const control = node(document2, "span", type === "checkbox" ? "switch" : "number-control");
      control.append(input);
      if (type === "checkbox") {
        input.setAttribute("role", "switch");
        const track = node(document2, "span", "switch-track");
        track.setAttribute("aria-hidden", "true");
        control.append(track);
      } else {
        const unit = node(document2, "span", "input-unit", "轮");
        unit.setAttribute("aria-hidden", "true");
        control.append(unit);
      }
      if (type === "number") {
        for (const [action, delta, icon, caption2] of [["decrease", -1, icons.minus, "减少触发轮数"], ["increase", 1, icons.plus, "增加触发轮数"]]) {
          const step = node(document2, "button", "step-button");
          step.type = "button";
          step.dataset.action = action;
          step.innerHTML = icon;
          step.setAttribute("aria-label", caption2);
          step.addEventListener("click", () => {
            if (!canEdit()) return;
            const current = input.valueAsNumber;
            input.value = String(Math.max(2, Math.min(1e4, Number.isFinite(current) ? current + delta : DEFAULT_RULE.threshold)));
            input.dispatchEvent(new document2.defaultView.Event("input", { bubbles: true }));
            validateField(input, `rules.${index}.${field}`);
          });
          if (delta < 0) control.prepend(step);
          else control.append(step);
        }
        input.addEventListener("blur", () => {
          if (canEdit()) validateField(input, `rules.${index}.${field}`);
        });
      }
      group.append(caption, control);
      register(input, `rules.${index}.${field}`, group);
      input.addEventListener(type === "number" ? "input" : "change", () => {
        if (!canEdit()) return;
        rule[field] = type === "checkbox" ? input.checked : type === "number" ? Number(input.value) : input.value;
        manageRuleSettings(rule);
        if (input.hasAttribute("aria-invalid")) validateField(input, `rules.${index}.${field}`);
        touched.add(rule.providerId);
        updateRuleHint(card, rule);
        renderGlobals();
        dirty();
      });
      return group;
    }
    function modePicker(card, rule, index) {
      const group = node(document2, "fieldset", "strategy-picker");
      group.append(node(document2, "legend", "field-caption", "整理方式"));
      const choices = node(document2, "div", "strategy-grid");
      const name = `rule-${++serial}-mode`;
      for (const choice of [
        { value: "archive", title: "历史合并", detail: "保留旧文本，不调用模型", icon: icons.archive },
        { value: "native", title: "原生压缩", detail: "由 Codex / Claude Code 执行摘要", icon: icons.native }
      ]) {
        const label = node(document2, "label", "strategy-option");
        const input = node(document2, "input");
        input.type = "radio";
        input.name = name;
        input.value = choice.value;
        input.dataset.field = "mode";
        input.id = `${name}-${choice.value}`;
        input.checked = rule.mode === choice.value;
        input.disabled = rule.providerId.startsWith("group/") && choice.value === "archive";
        const content = node(document2, "span", "strategy-content");
        const mark = node(document2, "span", "strategy-icon");
        mark.innerHTML = choice.icon;
        const description = node(document2, "span", "strategy-copy");
        const detail = node(document2, "span", "strategy-detail", choice.detail);
        detail.id = `${input.id}-hint`;
        const title = node(document2, "span", "strategy-title", choice.title);
        title.id = `${input.id}-title`;
        input.setAttribute("aria-labelledby", title.id);
        input.setAttribute("aria-describedby", detail.id);
        description.append(title, detail);
        content.append(mark, description);
        label.append(input, content);
        choices.append(label);
        input.addEventListener("change", () => {
          if (!canEdit() || !input.checked) return;
          rule.mode = input.value;
          manageRuleSettings(rule);
          touched.add(rule.providerId);
          clearErrors();
          updateRuleHint(card, rule);
          dirty();
        });
      }
      group.append(choices);
      register(choices.querySelector("input"), `rules.${index}.mode`, group);
      return group;
    }
    function updateRuleHint(card, rule) {
      const retained = Math.max(0, rule.keepRecent);
      const native = rule.mode === "native";
      card.dataset.mode = rule.mode;
      card.dataset.paused = String(!draft.enabled || !rule.enabled);
      card.querySelector(".rule-state").textContent = !draft.enabled ? "总开关已关闭" : rule.enabled ? "已启用" : "已暂停";
      card.querySelector(".rule-hint").textContent = native ? rule.providerId.startsWith("group/") ? `可见历史达到 ${rule.threshold} 轮时，由任一供应商的成功回复触发 Codex / Claude Code 摘要。` : `仅由此供应商的成功回复触发 Codex / Claude Code 摘要；按可见历史 ${rule.threshold} 轮检查。` : `仅发往此供应商时合并旧记录，最近 ${retained} 轮保留原格式。`;
      const decrease = card.querySelector('[data-action="decrease"]');
      const increase = card.querySelector('[data-action="increase"]');
      if (decrease) decrease.disabled = panel || rule.threshold <= 2;
      if (increase) increase.disabled = panel || rule.threshold >= 1e4;
    }
    function setScope(next) {
      scope = next;
      const route = scope === "route";
      $("suppliers-tab").setAttribute("aria-pressed", String(!route));
      $("routes-tab").setAttribute("aria-pressed", String(route));
      $("supplier-count").textContent = String(draft.rules.filter((rule) => kindOf(rule) === "provider").length);
      $("route-count").textContent = String(draft.rules.filter((rule) => kindOf(rule) === "route").length);
      $("scope-description").textContent = route ? "可选：所有候选供应商都会检查轮数，适合受限供应商偶尔兜底。整个会话会随客户端一起压缩。" : "仅在指定供应商处理请求时检查轮数，适合受限供应商优先、其他供应商兜底的路由。";
      for (const card of $("rules").children) card.hidden = !panel && kindOf({ providerId: card.dataset.providerId }) !== scope;
      $("empty").hidden = [...$("rules").children].some((card) => !card.hidden);
      if (!panel) {
        $("empty-icon").innerHTML = route ? icons.route : icons.provider;
        $("empty").querySelector("h3").textContent = route ? "按需保护整个路由" : "添加第一个供应商";
        $("empty").querySelector("p").textContent = route ? "供应商规则够用时，这里留空即可。需要主供应商提前触发压缩时，再添加路由规则。" : "只为有轮数限制的供应商设置规则。100 轮上限可从 90 轮触发开始。";
        $("empty-add").textContent = route ? "添加路由规则" : "添加供应商规则";
      }
    }
    function refreshProviderPicker() {
      const previous = $("provider-picker").value;
      $("provider-picker").replaceChildren(node(document2, "option", "", "选择供应商…"));
      $("provider-picker").firstElementChild.value = "";
      for (const provider of providers) {
        const configured = draft.rules.some((rule) => rule.providerId === provider.id);
        const option = node(document2, "option", "", `${provider.name || provider.id} · ${provider.id}${configured ? "（已添加）" : ""}`);
        option.value = provider.id;
        option.disabled = configured;
        $("provider-picker").append(option);
      }
      const manual = node(document2, "option", "", "手动填写供应商 ID…");
      manual.value = "__manual__";
      $("provider-picker").append(manual);
      $("provider-picker").value = previous && [...$("provider-picker").options].some((option) => option.value === previous && !option.disabled) ? previous : providerReadFailed || !providers.length ? "__manual__" : "";
      updateAddFields();
    }
    function updateAddFields() {
      const route = $("target-kind").value === "route";
      $("supplier-fields").hidden = route;
      $("route-fields").hidden = !route;
      $("manual-provider-field").hidden = $("provider-picker").value !== "__manual__";
      $("add-error").textContent = "";
      for (const id of ["provider-picker", "manual-provider", "route-id"]) $(id).removeAttribute("aria-invalid");
    }
    function renderRules() {
      for (const path of fields.keys()) if (path.startsWith("rules.")) fields.delete(path);
      $("rules").replaceChildren();
      const visible = draft.rules.filter((rule) => !panel || rule.providerId === scopedId);
      $("empty").hidden = visible.length > 0;
      $("rule-count").textContent = String(draft.rules.length);
      for (const rule of visible) {
        const index = draft.rules.indexOf(rule);
        const provider = providers.find((value) => value.id === rule.providerId);
        const card = node(document2, "article", "card rule-card");
        card.dataset.providerId = rule.providerId;
        const header = node(document2, "div", "rule-header");
        const title = node(document2, "div", "provider-title");
        const mark = node(document2, "span", "provider-mark");
        mark.innerHTML = kindOf(rule) === "route" ? icons.route : icons.provider;
        mark.setAttribute("aria-hidden", "true");
        const labels = node(document2, "div");
        const providerName = provider?.name || (kindOf(rule) === "route" ? rule.providerId.slice(6) : rule.providerId);
        const heading = node(document2, "h3", "", providerName);
        heading.title = providerName;
        heading.id = `supplier-${++serial}`;
        card.setAttribute("aria-labelledby", heading.id);
        const identity = node(document2, "div", "provider-identity");
        const providerId = node(document2, "code", "provider-id", rule.providerId);
        providerId.title = rule.providerId;
        identity.append(node(document2, "span", "kind-label", kindOf(rule) === "route" ? "路由" : "供应商"), providerId, node(document2, "span", "rule-state"));
        labels.append(heading, identity);
        title.append(mark, labels);
        const actions = node(document2, "div", "rule-actions");
        const toggle = addField(card, rule, index, "enabled", "启用此规则", "checkbox");
        toggle.classList.add("inline-check", "toggle-only");
        toggle.querySelector("input").setAttribute("aria-label", `启用 ${providerName} 的压缩规则`);
        const remove = node(document2, "button", "icon-button remove-button");
        remove.innerHTML = icons.trash;
        remove.type = "button";
        remove.dataset.action = "remove";
        remove.hidden = panel;
        remove.setAttribute("aria-label", `移除 ${provider?.name || rule.providerId} 的压缩规则`);
        remove.addEventListener("click", () => {
          if (!canEdit()) return;
          removed = { rule: copySettings(rule), index: draft.rules.indexOf(rule), wasTouched: touched.has(rule.providerId) };
          touched.add(rule.providerId);
          draft.rules = draft.rules.filter((candidate) => candidate !== rule);
          clearErrors();
          renderRules();
          renderGlobals();
          dirty();
          $("undo-remove").hidden = false;
          status(`已移除 ${providerName} · 保存后生效`, false, "dirty");
          $("undo-remove").focus();
        });
        actions.append(toggle, remove);
        header.append(title, actions);
        const settings = node(document2, "div", "rule-settings");
        const row = node(document2, "div", "settings-rows");
        row.append(addField(card, rule, index, "threshold", "触发轮数", "number"));
        settings.append(modePicker(card, rule, index), row, node(document2, "p", "rule-hint"));
        card.append(header, settings);
        if (panel) settings.append(node(document2, "p", "helper", "在侧边栏「自动压缩」页面编辑此规则。"));
        updateRuleHint(card, rule);
        $("rules").append(card);
      }
      setScope(scope);
      refreshProviderPicker();
    }
    function showAdd() {
      if (!canEdit()) return;
      addTrigger = document2.activeElement;
      $("target-kind").value = scope;
      refreshProviderPicker();
      $("add-panel").hidden = false;
      $("show-add").setAttribute("aria-expanded", "true");
      $("target-kind").focus();
    }
    $("show-add").addEventListener("click", showAdd);
    $("empty-add").addEventListener("click", showAdd);
    $("suppliers-tab").addEventListener("click", () => {
      if (canEdit()) {
        setScope("provider");
        if (!$("add-panel").hidden) {
          $("target-kind").value = scope;
          updateAddFields();
        }
      }
    });
    $("routes-tab").addEventListener("click", () => {
      if (canEdit()) {
        setScope("route");
        if (!$("add-panel").hidden) {
          $("target-kind").value = scope;
          updateAddFields();
        }
      }
    });
    $("target-kind").addEventListener("change", updateAddFields);
    $("provider-picker").addEventListener("change", updateAddFields);
    function cancelAdd() {
      if (!canEdit()) return;
      $("add-panel").hidden = true;
      $("show-add").setAttribute("aria-expanded", "false");
      (addTrigger?.id === "empty-add" && !$("empty").hidden ? addTrigger : $("show-add")).focus();
    }
    $("cancel-add").addEventListener("click", cancelAdd);
    $("add-panel").addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        cancelAdd();
      }
    });
    $("undo-remove").addEventListener("click", () => {
      if (!canEdit() || !removed) return;
      const existing = draft.rules.findIndex((rule) => rule.providerId === removed.rule.providerId);
      if (existing >= 0) {
        status("此供应商已有新规则，保留当前草稿。", true);
        return;
      }
      draft.rules.splice(Math.min(removed.index, draft.rules.length), 0, removed.rule);
      scope = kindOf(removed.rule);
      const id = removed.rule.providerId;
      if (!removed.wasTouched) touched.delete(id);
      removed = void 0;
      $("undo-remove").hidden = true;
      clearErrors();
      renderRules();
      renderGlobals();
      dirty();
      [...$("rules").children].find((card) => card.dataset.providerId === id)?.querySelector("input")?.focus();
    });
    $("add-rule").addEventListener("click", () => {
      if (!canEdit()) return;
      const route = $("target-kind").value === "route";
      const selected = $("provider-picker").value;
      const field = route ? $("route-id") : selected === "__manual__" ? $("manual-provider") : $("provider-picker");
      const value = field.value.trim();
      if (!value) {
        $("add-error").textContent = route ? "请填写路由 ID。" : selected === "__manual__" ? "请填写供应商 ID。" : "请选择供应商，或选择手动填写 ID。";
        field.setAttribute("aria-invalid", "true");
        field.focus();
        return;
      }
      const id = route && value && !value.startsWith("group/") ? `group/${value}` : value;
      if (!route && id.startsWith("group/")) {
        $("add-error").textContent = "这是一个路由 ID，请将作用范围改为「路由」。";
        field.setAttribute("aria-invalid", "true");
        field.focus();
        return;
      }
      const candidate = { ...DEFAULT_RULE, providerId: id, mode: id.startsWith("group/") ? "native" : DEFAULT_RULE.mode };
      const candidatePath = `rules.${draft.rules.length}.`;
      const errors = validateOptions({ ...draft, rules: [...draft.rules, candidate] }).filter((error) => error.path === "rules" || error.path.startsWith(candidatePath));
      if (errors.length) {
        $("add-error").textContent = errors[0].message;
        if (errors[0].path.startsWith(candidatePath)) field.setAttribute("aria-invalid", "true");
        else field.removeAttribute("aria-invalid");
        field.focus();
        return;
      }
      $("add-error").textContent = "";
      draft.rules.push(candidate);
      touched.add(id);
      if (removed?.rule.providerId === id) {
        removed = void 0;
        $("undo-remove").hidden = true;
      }
      $("add-panel").hidden = true;
      $("show-add").setAttribute("aria-expanded", "false");
      $("manual-provider").value = "";
      $("route-id").value = "";
      $("provider-picker").value = "";
      scope = route ? "route" : "provider";
      clearErrors();
      renderRules();
      renderGlobals();
      dirty();
      $("rules").lastElementChild?.querySelector('[data-field="threshold"]')?.focus();
    });
    $("discard").addEventListener("click", () => {
      if (!canEdit()) return;
      draft = copySettings(savedDraft);
      touched.clear();
      globalTouched.clear();
      removed = void 0;
      $("undo-remove").hidden = true;
      $("add-panel").hidden = true;
      $("show-add").setAttribute("aria-expanded", "false");
      clearErrors();
      renderRules();
      renderGlobals();
      $("save").disabled = true;
      $("discard").disabled = true;
      status("已还原到上次读取的配置");
      $("show-add").focus();
    });
    $("save").addEventListener("click", async () => {
      if (!canEdit()) return;
      clearErrors();
      const errors = validateOptions(draft);
      if (errors.length) {
        showErrors(errors);
        return;
      }
      saving = true;
      $("save").disabled = true;
      $("settings-controls").disabled = true;
      $("save").textContent = "正在保存…";
      $("undo-remove").disabled = true;
      $("discard").disabled = true;
      status("正在保存配置…", false, "saving");
      try {
        const rawLatest = await bridge.options.get();
        const latestErrors = validateOptions(rawLatest);
        if (latestErrors.length) {
          showErrors(latestErrors);
          status("当前已存配置有误，草稿未写入。请先在「插件 → 选项」修正 JSON。", true);
          $("save").disabled = false;
          return;
        }
        const latest = normalizeOptions(rawLatest);
        let merged = { ...latest };
        for (const key of globalTouched) merged[key] = draft[key];
        merged.rules = latest.rules.filter((rule) => !touched.has(rule.providerId));
        merged.rules.push(...draft.rules.filter((rule) => touched.has(rule.providerId)));
        const order = new Map(draft.rules.map((rule, index) => [rule.providerId, index]));
        merged.rules.sort((a, b) => (order.get(a.providerId) ?? Infinity) - (order.get(b.providerId) ?? Infinity));
        const mergedErrors = validateOptions(merged);
        if (mergedErrors.length) {
          showErrors(mergedErrors);
          $("save").disabled = false;
          return;
        }
        const saved = await bridge.options.set(merged);
        const savedErrors = validateOptions(saved);
        if (savedErrors.length) throw new Error("主程序返回了无效配置，请重新打开页面检查。");
        draft = normalizeOptions(saved);
        savedDraft = copySettings(draft);
        touched.clear();
        globalTouched.clear();
        removed = void 0;
        $("undo-remove").hidden = true;
        renderRules();
        renderGlobals();
        status("已保存 · 从下一次请求起生效", false, "saved");
        $("save").disabled = true;
      } catch (error) {
        status(`保存失败，草稿已保留。${error.message || "请稍后重试。"}`, true);
        $("save").disabled = false;
      } finally {
        saving = false;
        $("settings-controls").disabled = false;
        $("save").textContent = "保存更改";
        $("undo-remove").disabled = false;
        $("discard").disabled = !touched.size && !globalTouched.size;
      }
    });
    try {
      await bridge.ready;
      scopedId = bridge.context?.provider?.id ?? "";
      if (panel && !scopedId) throw new Error("没有收到当前供应商信息，请重新打开供应商编辑页。");
      const raw = await bridge.options.get();
      const errors = validateOptions(raw);
      if (errors.length) {
        showErrors(errors);
        status("现有配置有误，未启用编辑。请先在「插件 → 选项」修正 JSON，再重新打开页面。", true);
        return;
      }
      draft = normalizeOptions(raw);
      savedDraft = copySettings(draft);
    } catch (error) {
      status(`读取配置失败。${error.message || "请重新打开页面。"}`, true);
      return;
    }
    try {
      const list = await bridge.read("providers:list");
      providers = Array.isArray(list) ? list.filter((value) => typeof value?.id === "string") : [];
      $("provider-read-status").textContent = "来自当前网关。已添加的供应商无需重复配置。";
    } catch {
      providerReadFailed = true;
      $("provider-read-status").textContent = "暂时无法读取供应商列表，可手动填写供应商 ID。";
    }
    if (panel && !providers.some((provider) => provider.id === scopedId)) providers.push(bridge.context.provider);
    if (panel) {
      $("save").hidden = true;
      $("discard").hidden = true;
      $("empty-add").hidden = true;
      $("empty").querySelector("h3").textContent = "此供应商尚未配置规则";
      $("empty").querySelector("p").textContent = "请在侧边栏「自动压缩」页面添加供应商规则。";
      $("save-hint").textContent = "只读概览。请在侧边栏「自动压缩」页面统一编辑；编辑后重新打开本面板查看。";
      if (!draft.enabled) $("save-hint").textContent += " 当前总开关已关闭。";
    }
    $("enabled").addEventListener("change", () => {
      if (!canEdit()) return;
      draft.enabled = $("enabled").checked;
      globalTouched.add("enabled");
      renderGlobals();
      dirty();
    });
    renderRules();
    renderGlobals();
    loaded = true;
    $("settings-controls").disabled = panel;
    $("save").disabled = true;
    status(panel ? "此供应商的配置概览" : draft.rules.length ? "配置已加载" : "尚未配置规则");
  }

  // ui/entry.mjs
  if (typeof globalThis.novadesk === "object") {
    createSettingsPage(document, globalThis.novadesk).catch(() => {
      document.getElementById("app").textContent = "配置页面加载失败，请在 NovaDesk 中重新打开此页。";
    });
  } else {
    document.getElementById("app").textContent = "请在 NovaDesk 的插件页面中打开自动压缩设置。";
  }
})();
