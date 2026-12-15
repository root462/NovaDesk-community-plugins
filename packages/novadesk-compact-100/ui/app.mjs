import { DEFAULT_RULE, normalizeOptions, validateOptions } from "./config.js";
import { icons } from "./icons.mjs";
import { layout } from "./layout.mjs";

const copySettings = value => JSON.parse(JSON.stringify(value));

function node(document, tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

export async function createSettingsPage(document, bridge) {
  const root = document.getElementById("app");
  root.innerHTML = layout;
  const $ = id => document.getElementById(id);
  const panel = document.body.dataset.variant === "panel";
  const fields = new Map();
  const touched = new Set();
  const globalTouched = new Set();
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
  const kindOf = rule => rule.providerId.startsWith("group/") ? "route" : "provider";
  const status = (text, error = false, state = "ready") => {
    $("status").textContent = text;
    $("status").classList.toggle("error-text", error);
    document.querySelector(".save-bar").dataset.state = error ? "error" : state;
  };
  function renderGlobals() {
    $("enabled").checked = draft.enabled;
    const active = draft.rules.filter(rule => rule.enabled).length;
    $("master-state").textContent = draft.enabled ? `已开启 · ${active} 条规则生效` : "已关闭 · 所有规则暂停生效";
    for (const card of $("rules").children) {
      const rule = draft.rules.find(candidate => candidate.providerId === card.dataset.providerId);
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
    const error = node(document, "span", "field-error");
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
    const heading = node(document, "strong", "", "请先检查以下设置：");
    const list = node(document, "ul");
    for (const error of errors) {
      const item = node(document, "li");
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
        const link = node(document, "a", "", error.message);
        link.href = "#" + field.id;
        link.addEventListener("click", event => {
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
    const invalid = validateOptions(draft).find(item => item.path === path);
    if (invalid) element.setAttribute("aria-invalid", "true"); else element.removeAttribute("aria-invalid");
    error.textContent = invalid?.message ?? "";
    error.hidden = !invalid;
  }
  function manageRuleSettings(rule) {
    // Existing valid compatibility settings survive edits. Only repair an
    // unused setting when selecting its mode, or clamp retention when the
    // user lowers the threshold below it; hidden fields cannot block saving.
    if (rule.mode === "native") {
      if (!Number.isInteger(rule.nativeSignalTokens) || rule.nativeSignalTokens < 1000 || rule.nativeSignalTokens > 1000000000) {
        rule.nativeSignalTokens = DEFAULT_RULE.nativeSignalTokens;
      }
    } else if (rule.mode === "archive") {
      if (typeof rule.resetSession !== "boolean") rule.resetSession = DEFAULT_RULE.resetSession;
      if (Number.isInteger(rule.threshold) && rule.threshold >= 2 && rule.threshold <= 10000) {
        rule.keepRecent = Math.min(Number.isInteger(rule.keepRecent) && rule.keepRecent >= 1 ? rule.keepRecent : DEFAULT_RULE.keepRecent,
          rule.threshold - 1);
      }
    }
  }
  function addField(card, rule, index, field, label, type) {
    const group = node(document, "div", "field");
    const id = `rule-${++serial}-${field}`;
    const caption = node(document, "label", "", label);
    caption.htmlFor = id;
    const input = node(document, "input");
    input.id = id;
    input.dataset.field = field;
    input.type = type;
    if (type === "number") {
      input.min = "2";
      input.max = "10000";
      input.step = "1";
    }
    if (type === "checkbox") input.checked = rule[field]; else input.value = rule[field];
    const control = node(document, "span", type === "checkbox" ? "switch" : "number-control");
    control.append(input);
    if (type === "checkbox") {
      input.setAttribute("role", "switch");
      const track = node(document, "span", "switch-track");
      track.setAttribute("aria-hidden", "true");
      control.append(track);
    } else {
      const unit = node(document, "span", "input-unit", "轮");
      unit.setAttribute("aria-hidden", "true");
      control.append(unit);
    }
    if (type === "number") {
      for (const [action, delta, icon, caption] of [["decrease", -1, icons.minus, "减少触发轮数"], ["increase", 1, icons.plus, "增加触发轮数"]]) {
        const step = node(document, "button", "step-button");
        step.type = "button";
        step.dataset.action = action;
        step.innerHTML = icon;
        step.setAttribute("aria-label", caption);
        step.addEventListener("click", () => {
          if (!canEdit()) return;
          const current = input.valueAsNumber;
          input.value = String(Math.max(2, Math.min(10000, Number.isFinite(current) ? current + delta : DEFAULT_RULE.threshold)));
          input.dispatchEvent(new document.defaultView.Event("input", { bubbles: true }));
          validateField(input, `rules.${index}.${field}`);
        });
        if (delta < 0) control.prepend(step); else control.append(step);
      }
      input.addEventListener("blur", () => { if (canEdit()) validateField(input, `rules.${index}.${field}`); });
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
    const group = node(document, "fieldset", "strategy-picker");
    group.append(node(document, "legend", "field-caption", "整理方式"));
    const choices = node(document, "div", "strategy-grid");
    const name = `rule-${++serial}-mode`;
    for (const choice of [{ value: "archive", title: "历史合并", detail: "保留旧文本，不调用模型", icon: icons.archive },
      { value: "native", title: "原生压缩", detail: "由 Codex / Claude Code 执行摘要", icon: icons.native }]) {
      const label = node(document, "label", "strategy-option");
      const input = node(document, "input");
      input.type = "radio";
      input.name = name;
      input.value = choice.value;
      input.dataset.field = "mode";
      input.id = `${name}-${choice.value}`;
      input.checked = rule.mode === choice.value;
      input.disabled = rule.providerId.startsWith("group/") && choice.value === "archive";
      const content = node(document, "span", "strategy-content");
      const mark = node(document, "span", "strategy-icon");
      mark.innerHTML = choice.icon;
      const description = node(document, "span", "strategy-copy");
      const detail = node(document, "span", "strategy-detail", choice.detail);
      detail.id = `${input.id}-hint`;
      const title = node(document, "span", "strategy-title", choice.title);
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
    card.querySelector(".rule-hint").textContent = native
      ? rule.providerId.startsWith("group/")
        ? `可见历史达到 ${rule.threshold} 轮时，由任一供应商的成功回复触发 Codex / Claude Code 摘要。`
        : `仅由此供应商的成功回复触发 Codex / Claude Code 摘要；按可见历史 ${rule.threshold} 轮检查。`
      : `仅发往此供应商时合并旧记录，最近 ${retained} 轮保留原格式。`;
    const decrease = card.querySelector('[data-action="decrease"]');
    const increase = card.querySelector('[data-action="increase"]');
    if (decrease) decrease.disabled = panel || rule.threshold <= 2;
    if (increase) increase.disabled = panel || rule.threshold >= 10000;
  }
  function setScope(next) {
    scope = next;
    const route = scope === "route";
    $("suppliers-tab").setAttribute("aria-pressed", String(!route));
    $("routes-tab").setAttribute("aria-pressed", String(route));
    $("supplier-count").textContent = String(draft.rules.filter(rule => kindOf(rule) === "provider").length);
    $("route-count").textContent = String(draft.rules.filter(rule => kindOf(rule) === "route").length);
    $("scope-description").textContent = route
      ? "可选：所有候选供应商都会检查轮数，适合受限供应商偶尔兜底。整个会话会随客户端一起压缩。"
      : "仅在指定供应商处理请求时检查轮数，适合受限供应商优先、其他供应商兜底的路由。";
    for (const card of $("rules").children) card.hidden = !panel && kindOf({ providerId: card.dataset.providerId }) !== scope;
    $("empty").hidden = [...$("rules").children].some(card => !card.hidden);
    if (!panel) {
      $("empty-icon").innerHTML = route ? icons.route : icons.provider;
      $("empty").querySelector("h3").textContent = route ? "按需保护整个路由" : "添加第一个供应商";
      $("empty").querySelector("p").textContent = route
        ? "供应商规则够用时，这里留空即可。需要主供应商提前触发压缩时，再添加路由规则。"
        : "只为有轮数限制的供应商设置规则。100 轮上限可从 90 轮触发开始。";
      $("empty-add").textContent = route ? "添加路由规则" : "添加供应商规则";
    }
  }
  function refreshProviderPicker() {
    const previous = $("provider-picker").value;
    $("provider-picker").replaceChildren(node(document, "option", "", "选择供应商…"));
    $("provider-picker").firstElementChild.value = "";
    for (const provider of providers) {
      const configured = draft.rules.some(rule => rule.providerId === provider.id);
      const option = node(document, "option", "", `${provider.name || provider.id} · ${provider.id}${configured ? "（已添加）" : ""}`);
      option.value = provider.id;
      option.disabled = configured;
      $("provider-picker").append(option);
    }
    const manual = node(document, "option", "", "手动填写供应商 ID…");
    manual.value = "__manual__";
    $("provider-picker").append(manual);
    $("provider-picker").value = previous && [...$("provider-picker").options].some(option => option.value === previous && !option.disabled)
      ? previous : providerReadFailed || !providers.length ? "__manual__" : "";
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
    const visible = draft.rules.filter(rule => !panel || rule.providerId === scopedId);
    $("empty").hidden = visible.length > 0;
    $("rule-count").textContent = String(draft.rules.length);
    for (const rule of visible) {
      const index = draft.rules.indexOf(rule);
      const provider = providers.find(value => value.id === rule.providerId);
      const card = node(document, "article", "card rule-card");
      card.dataset.providerId = rule.providerId;
      const header = node(document, "div", "rule-header");
      const title = node(document, "div", "provider-title");
      const mark = node(document, "span", "provider-mark");
      mark.innerHTML = kindOf(rule) === "route" ? icons.route : icons.provider;
      mark.setAttribute("aria-hidden", "true");
      const labels = node(document, "div");
      const providerName = provider?.name || (kindOf(rule) === "route" ? rule.providerId.slice(6) : rule.providerId);
      const heading = node(document, "h3", "", providerName);
      heading.title = providerName;
      heading.id = `supplier-${++serial}`;
      card.setAttribute("aria-labelledby", heading.id);
      const identity = node(document, "div", "provider-identity");
      const providerId = node(document, "code", "provider-id", rule.providerId);
      providerId.title = rule.providerId;
      identity.append(node(document, "span", "kind-label", kindOf(rule) === "route" ? "路由" : "供应商"), providerId, node(document, "span", "rule-state"));
      labels.append(heading, identity);
      title.append(mark, labels);
      const actions = node(document, "div", "rule-actions");
      const toggle = addField(card, rule, index, "enabled", "启用此规则", "checkbox");
      toggle.classList.add("inline-check", "toggle-only");
      toggle.querySelector("input").setAttribute("aria-label", `启用 ${providerName} 的压缩规则`);
      const remove = node(document, "button", "icon-button remove-button");
      remove.innerHTML = icons.trash;
      remove.type = "button";
      remove.dataset.action = "remove";
      remove.hidden = panel;
      remove.setAttribute("aria-label", `移除 ${provider?.name || rule.providerId} 的压缩规则`);
      remove.addEventListener("click", () => {
        if (!canEdit()) return;
        removed = { rule: copySettings(rule), index: draft.rules.indexOf(rule), wasTouched: touched.has(rule.providerId) };
        touched.add(rule.providerId);
        draft.rules = draft.rules.filter(candidate => candidate !== rule);
        clearErrors(); renderRules(); renderGlobals(); dirty();
        $("undo-remove").hidden = false;
        status(`已移除 ${providerName} · 保存后生效`, false, "dirty");
        $("undo-remove").focus();
      });
      actions.append(toggle, remove);
      header.append(title, actions);
      const settings = node(document, "div", "rule-settings");
      const row = node(document, "div", "settings-rows");
      row.append(addField(card, rule, index, "threshold", "触发轮数", "number"));
      settings.append(modePicker(card, rule, index), row, node(document, "p", "rule-hint"));
      card.append(header, settings);
      if (panel) settings.append(node(document, "p", "helper", "在侧边栏「自动压缩」页面编辑此规则。"));
      updateRuleHint(card, rule);
      $("rules").append(card);
    }
    setScope(scope);
    refreshProviderPicker();
  }
  function showAdd() {
    if (!canEdit()) return;
    addTrigger = document.activeElement;
    $("target-kind").value = scope;
    refreshProviderPicker();
    $("add-panel").hidden = false;
    $("show-add").setAttribute("aria-expanded", "true");
    $("target-kind").focus();
  }
  $("show-add").addEventListener("click", showAdd);
  $("empty-add").addEventListener("click", showAdd);
  $("suppliers-tab").addEventListener("click", () => { if (canEdit()) { setScope("provider"); if (!$("add-panel").hidden) { $("target-kind").value = scope; updateAddFields(); } } });
  $("routes-tab").addEventListener("click", () => { if (canEdit()) { setScope("route"); if (!$("add-panel").hidden) { $("target-kind").value = scope; updateAddFields(); } } });
  $("target-kind").addEventListener("change", updateAddFields);
  $("provider-picker").addEventListener("change", updateAddFields);
  function cancelAdd() {
    if (!canEdit()) return;
    $("add-panel").hidden = true;
    $("show-add").setAttribute("aria-expanded", "false");
    (addTrigger?.id === "empty-add" && !$("empty").hidden ? addTrigger : $("show-add")).focus();
  }
  $("cancel-add").addEventListener("click", cancelAdd);
  $("add-panel").addEventListener("keydown", event => {
    if (event.key === "Escape") { event.preventDefault(); cancelAdd(); }
  });
  $("undo-remove").addEventListener("click", () => {
    if (!canEdit() || !removed) return;
    const existing = draft.rules.findIndex(rule => rule.providerId === removed.rule.providerId);
    // Re-adding that supplier establishes a new draft; do not replace it.
    if (existing >= 0) {
      status("此供应商已有新规则，保留当前草稿。", true);
      return;
    }
    draft.rules.splice(Math.min(removed.index, draft.rules.length), 0, removed.rule);
    scope = kindOf(removed.rule);
    const id = removed.rule.providerId;
    if (!removed.wasTouched) touched.delete(id);
    removed = undefined;
    $("undo-remove").hidden = true;
    clearErrors(); renderRules(); renderGlobals(); dirty();
    [...$("rules").children].find(card => card.dataset.providerId === id)?.querySelector("input")?.focus();
  });
  $("add-rule").addEventListener("click", () => {
    if (!canEdit()) return;
    const route = $("target-kind").value === "route";
    const selected = $("provider-picker").value;
    const field = route ? $("route-id") : selected === "__manual__" ? $("manual-provider") : $("provider-picker");
    const value = field.value.trim();
    if (!value) {
      $("add-error").textContent = route ? "请填写路由 ID。" : selected === "__manual__" ? "请填写供应商 ID。" : "请选择供应商，或选择手动填写 ID。";
      field.setAttribute("aria-invalid", "true"); field.focus(); return;
    }
    const id = route && value && !value.startsWith("group/") ? `group/${value}` : value;
    if (!route && id.startsWith("group/")) {
      $("add-error").textContent = "这是一个路由 ID，请将作用范围改为「路由」。";
      field.setAttribute("aria-invalid", "true"); field.focus(); return;
    }
    const candidate = { ...DEFAULT_RULE, providerId: id, mode: id.startsWith("group/") ? "native" : DEFAULT_RULE.mode };
    // Existing draft errors belong to their own fields. Keep duplicate and
    // collection-limit checks, but only attribute candidate errors here.
    const candidatePath = `rules.${draft.rules.length}.`;
    const errors = validateOptions({ ...draft, rules: [...draft.rules, candidate] })
      .filter(error => error.path === "rules" || error.path.startsWith(candidatePath));
    if (errors.length) {
      $("add-error").textContent = errors[0].message;
      if (errors[0].path.startsWith(candidatePath)) field.setAttribute("aria-invalid", "true");
      else field.removeAttribute("aria-invalid");
      field.focus(); return;
    }
    $("add-error").textContent = "";
    draft.rules.push(candidate);
    touched.add(id);
    if (removed?.rule.providerId === id) { removed = undefined; $("undo-remove").hidden = true; }
    $("add-panel").hidden = true;
    $("show-add").setAttribute("aria-expanded", "false");
    $("manual-provider").value = "";
    $("route-id").value = "";
    $("provider-picker").value = "";
    scope = route ? "route" : "provider";
    clearErrors();
    renderRules(); renderGlobals(); dirty();
    $("rules").lastElementChild?.querySelector('[data-field="threshold"]')?.focus();
  });

  $("discard").addEventListener("click", () => {
    if (!canEdit()) return;
    draft = copySettings(savedDraft);
    touched.clear(); globalTouched.clear(); removed = undefined;
    $("undo-remove").hidden = true;
    $("add-panel").hidden = true;
    $("show-add").setAttribute("aria-expanded", "false");
    clearErrors(); renderRules(); renderGlobals();
    $("save").disabled = true; $("discard").disabled = true;
    status("已还原到上次读取的配置");
    $("show-add").focus();
  });

  $("save").addEventListener("click", async () => {
    if (!canEdit()) return;
    clearErrors();
    const errors = validateOptions(draft);
    if (errors.length) { showErrors(errors); return; }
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
      merged.rules = latest.rules.filter(rule => !touched.has(rule.providerId));
      merged.rules.push(...draft.rules.filter(rule => touched.has(rule.providerId)));
      const order = new Map(draft.rules.map((rule, index) => [rule.providerId, index]));
      merged.rules.sort((a, b) => (order.get(a.providerId) ?? Infinity) - (order.get(b.providerId) ?? Infinity));
      const mergedErrors = validateOptions(merged);
      if (mergedErrors.length) { showErrors(mergedErrors); $("save").disabled = false; return; }
      const saved = await bridge.options.set(merged);
      const savedErrors = validateOptions(saved);
      if (savedErrors.length) throw new Error("主程序返回了无效配置，请重新打开页面检查。");
      draft = normalizeOptions(saved);
      savedDraft = copySettings(draft);
      touched.clear(); globalTouched.clear();
      removed = undefined;
      $("undo-remove").hidden = true;
      renderRules(); renderGlobals();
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
    providers = Array.isArray(list) ? list.filter(value => typeof value?.id === "string") : [];
    $("provider-read-status").textContent = "来自当前网关。已添加的供应商无需重复配置。";
  } catch {
    providerReadFailed = true;
    $("provider-read-status").textContent = "暂时无法读取供应商列表，可手动填写供应商 ID。";
  }
  if (panel && !providers.some(provider => provider.id === scopedId)) providers.push(bridge.context.provider);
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
    draft.enabled = $("enabled").checked; globalTouched.add("enabled"); renderGlobals(); dirty();
  });
  renderRules(); renderGlobals();
  loaded = true;
  $("settings-controls").disabled = panel;
  $("save").disabled = true;
  status(panel ? "此供应商的配置概览" : draft.rules.length ? "配置已加载" : "尚未配置规则");
}
