// Localized presentation. Counts describe planned plugin assignments, never live verification.
(() => {
  const { t } = globalThis.DucoroI18n;

  function makeLibrarySets(inventory) {
    const library = inventory?.library;
    if (!library) return null;
    return {
      mcp: Array.isArray(library.mcp) ? new Set(library.mcp.map((item) => item.name)) : null,
      skills: Array.isArray(library.skills)
        ? new Set(library.skills.map((item) => item.name))
        : null,
    };
  }

  function resource(options, inventory, bot, kind, librarySet = null) {
    const title = kind === "mcp" ? t("连接器") : t("技能");
    if (bot.runtime !== "pi-agent") return t`${title}：资源库分配不支持`;
    if (!options[kind === "mcp" ? "syncMcp" : "syncSkills"]) {
      return t`${title}：同步已关闭`;
    }
    const scope = options[kind === "mcp" ? "mcpScope" : "skillsScope"];
    const singleBotScope = scope !== "global" && scope !== "agents";
    const capability = inventory?.capabilities?.[kind === "mcp" ? "botMcp" : "botSkills"];
    if ((scope === "agents" || scope === bot.id) && capability === "unavailable") {
      return t`${title}：分配命令不可用`;
    }
    const library = inventory?.library?.[kind];
    if (singleBotScope) {
      if (bot.id !== scope) return t`${title}：${t("不分配")}`;
      return t`${title}：${
        Array.isArray(library) ? t`${library.length} 项 · 单 Bot 同步` : t("单 Bot 同步 · 待核实")
      }`;
    }
    const explicit =
      scope === "agents" ? options.resourceAssignments?.[bot.id]?.[kind] : undefined;
    const plan = scope === "agents" ? DucoroPlans.planFor(options, bot.id) : undefined;
    const values = explicit ?? plan?.[kind];
    const mode =
      explicit !== undefined
        ? t("指定")
        : plan?.[kind] !== undefined
          ? t("方案")
          : t("继承");
    if (values !== undefined) {
      const set =
        librarySet ?? (Array.isArray(library) ? new Set(library.map((item) => item.name)) : null);
      const missing = Boolean(set) && values.some((name) => !set.has(name));
      if (!values.length) return t`${title}：${t("不分配")}`;
      const suffix = missing ? t(" · 含不可用项") : "";
      return t`${title}：${t`${values.length} 项 · ${mode}${suffix}`}`;
    }
    return t`${title}：${
      Array.isArray(library) ? t`${library.length} 项 · 继承` : t("继承 · 待核实")
    }`;
  }

  function project(options, inventory, bot, equipmentCount, librarySets = null) {
    const account = options.accountConnectors?.[bot.id];
    const count = account !== undefined ? Object.keys(account).length : equipmentCount;
    const supported = ["pi-agent", "claude-code", "codex"].includes(bot.runtime);
    const accountText = !supported
      ? ""
      : inventory?.capabilities?.accountPolicy === "unavailable"
        ? t(" · 账户命令不可用")
        : count === undefined
          ? t(" · 账户待查看")
          : t` · 账户 ${count} 项${account !== undefined ? t("（草稿）") : ""}`;
    const sets = librarySets ?? makeLibrarySets(inventory);
    const unavailable = ["mcp", "skills"].some((kind) => {
      const scope = kind === "mcp" ? "mcpScope" : "skillsScope";
      const set = sets?.[kind];
      const plan = DucoroPlans.planFor(options, bot.id);
      const values = options.resourceAssignments?.[bot.id]?.[kind] ?? plan?.[kind];
      return (
        bot.runtime === "pi-agent" &&
        options[kind === "mcp" ? "syncMcp" : "syncSkills"] &&
        options[scope] === "agents" &&
        Boolean(set) &&
        values?.some((name) => !set.has(name))
      );
    });
    return {
      unavailable,
      connectors: t`${resource(options, inventory, bot, "mcp", sets?.mcp)}${accountText}`,
      skills: resource(options, inventory, bot, "skills", sets?.skills),
    };
  }

  globalThis.DucoroBotSummary = { project, makeLibrarySets };
})();

// Keep the summary projector in the same served script as its consumers.
if (typeof document !== "undefined") {
  const { t } = globalThis.DucoroI18n;
  (() => {
    const $ = (id) => document.getElementById(id);
    const { make: el, openDialog } = globalThis.DucoroComponents;
    let baseline = {};
    let issues = [];
    let draft = {};
    let data = null;
    let inventoryToken = null;
    let refreshBusy = false;
    let refreshPromise = null;
    let activeDrawer = null;
    let comparison = null;
    let comparisonState = "idle";
    let comparisonTime = null;
    let requestId = 0;
    let draftRevision = 0;
    let refreshController = null;
    let comparisonRequest = 0;
    let draftEditTimer;
    let pendingFocus = null;
    const jumpReasons = new Map();
    let botsById = new Map();

    const showResourceError = (error) => {
      const box = $("message");
      if (!box) return;
      DucoroI18n.setText(box, t(DucoroComponents.errorText(error)));
      box.classList.add("error");
      box.hidden = false;
      DucoroComponents.reveal(box);
    };

    const invalidateComparison = () => {
      clearTimeout(draftEditTimer);
      ++draftRevision;
      comparisonState = "stale";
      applyFilters();
      for (const note of document.querySelectorAll(".comparison-freshness")) {
        DucoroI18n.setText(note, t("草稿已变化，可点击「预览变化」重新核对。"));
      }
    };
    const scheduleInvalidateComparison = () => {
      clearTimeout(draftEditTimer);
      draftEditTimer = setTimeout(invalidateComparison, 120);
    };

    const onDraftEdit = (event) => {
      if (
        event.target.type === "search" ||
        event.target.id === "bot-filter" ||
        event.target.closest?.('.resource-search,[data-local-controls="true"]')
      ) {
        return;
      }
      if (event.type === "input" && event.target.matches?.('textarea,input:not([type="checkbox"]):not([type="radio"])')) {
        scheduleInvalidateComparison();
        return;
      }
      invalidateComparison();
    };
    document.addEventListener("input", onDraftEdit);
    document.addEventListener("change", onDraftEdit);
    document.addEventListener("ducoro-editor-change", scheduleInvalidateComparison);
    document.addEventListener("ducoro-configuration-saved", () => {
      clearTimeout(draftEditTimer);
    });

    const equipmentCounts = new Map();
    const notify = () => {
      document.dispatchEvent(new Event("input", { bubbles: true }));
    };
    const option = (selectEl, value, text) => {
      const n = el("option", text);
      n.value = value;
      selectEl.append(n);
    };
    const labelFor = (text, input) => {
      const n = el("label", text);
      n.append(input);
      return n;
    };
    const select = (entries, value) => {
      const n = el("select");
      for (const [k, v] of entries) option(n, k, v);
      n.value = value;
      return n;
    };
    const picked = (parent, title, checked, onChange) => {
      const row = el("label", undefined, "choice");
      const check = el("input");
      check.type = "checkbox";
      check.checked = checked;
      check.addEventListener("change", () => {
        onChange(check.checked);
      });
      row.append(check, el("span", title));
      parent.append(row);
      return check;
    };

    function libraryField(bot, key, title, scopeKey, initialResolved = null) {
      const box = el("div", undefined, "resource-field");
      box.dataset.setting = key;
      box.append(el("h3", title));
      const supported = bot.runtime === "pi-agent";
      if (!supported) {
        box.append(el("p", t("此 Bot 的运行方式暂不支持资源库分配。"), "muted"));
        return box;
      }
      if (
        (draft[scopeKey] === "agents" || draft[scopeKey] === bot.id) &&
        data?.capabilities?.[key === "mcp" ? "botMcp" : "botSkills"] === "unavailable"
      ) {
        box.append(
          el("p", t("当前宿主缺少按 Bot 分配此资源的命令，现有设置已保留。"), "muted"),
        );
        return box;
      }
      const all = data?.library?.[key];
      if (!all) {
        box.append(el("p", t("资源库暂不可读，保留现有分配。"), "muted"));
        return box;
      }
      const assignment = draft.resourceAssignments[bot.id] ?? {};
      const values = assignment[key];
      const mode = select(
        [
          ["inherit", draft.botPlans?.[bot.id] ? t("继承配置方案") : t("继承资源库勾选")],
          ["custom", t("单独选择")],
          ["none", t("不分配")],
        ],
        values === undefined ? "inherit" : values.length ? "custom" : "none",
      );
      DucoroI18n.setAttribute(mode, "aria-label", t`${bot.name} ${title}分配方式`);

      const details = el("details", undefined, "resource-picker");
      details.dataset.resourceKind = key;
      details.append(el("summary", t`选择${title}`));
      const choices = el("div", undefined, "choices");
      details.append(choices);
      const allSet = new Set(all.map((x) => x.name));
      const valueSet = new Set(values ?? []);
      const names = [...new Set([...allSet, ...valueSet])];
      for (const name of names) {
        picked(
          choices,
          t`${name}${allSet.has(name) ? "" : t("（当前不可用）")}`,
          valueSet.has(name),
          (checked) => {
            const currentAssignment = (draft.resourceAssignments[bot.id] ??= {});
            const set = new Set(currentAssignment[key] ?? []);
            if (checked) set.add(name);
            else set.delete(name);
            currentAssignment[key] = [...set];
            summary();
          },
        );
      }
      if (!names.length) {
        choices.append(el("p", t("资源库中尚无可分配资源。"), "muted"));
      }
      DucoroComponents.searchable(choices, title);

      const effectiveNote = el("p", undefined, "effective-summary");
      box.append(effectiveNote);

      function summary(precomputed = null) {
        const count = draft.resourceAssignments[bot.id]?.[key]?.length ?? 0;
        DucoroI18n.setText(details.querySelector("summary"), t`已选择 ${count} 项`);
        let resolved = precomputed;
        if (!resolved) {
          try { resolved = DucoroPlans.resolve(draft); } catch { resolved = draft; }
        }
        const scope = draft[scopeKey];
        const effective =
          scope === "global" || scope === bot.id
            ? all.map((x) => x.name)
            : scope === "agents"
              ? resolved.resourceAssignments?.[bot.id]?.[key] ?? all.map((x) => x.name)
              : [];
        const source = DucoroPlans.source(draft, bot.id, key);
        const enabled = draft[key === "mcp" ? "syncMcp" : "syncSkills"];
        const sourceName =
          source.type === "plan"
            ? source.plan
            : source.type === "override"
              ? t("单项指定")
              : t("全局设置");
        DucoroI18n.setText(
          effectiveNote,
          t`${enabled ? t("已启用") : t("已关闭，配置保留")} · ${
            enabled ? t("有效资源") : t("保留选择")
          } ${effective.length} 项 · 来源：${sourceName}`,
        );
      }

      const sync = () => {
        const perBot = draft[scopeKey] === "agents";
        mode.disabled = !perBot;
        mode.dataset.locked = String(!perBot);
        details.hidden = !perBot || mode.value !== "custom";
        box.querySelector(".inherit-note").hidden = perBot;
      };

      mode.addEventListener("change", () => {
        const currentAssignment = (draft.resourceAssignments[bot.id] ??= {});
        if (mode.value === "inherit") delete currentAssignment[key];
        else {
          currentAssignment[key] =
            mode.value === "none"
              ? []
              : [...choices.querySelectorAll("input")].flatMap((n, i) =>
                  n.checked ? [names[i]] : [],
                );
        }
        if (!Object.keys(currentAssignment).length) {
          delete draft.resourceAssignments[bot.id];
        }
        sync();
        summary();
      });

      const notes = el("div", undefined, "resource-notes");
      const evidence = el("details", undefined, "resource-evidence");
      evidence.dataset.resourceKind = `${key}-evidence`;
      const scopeNoteText =
        draft[scopeKey] === "global" || draft[scopeKey] === "agents"
          ? t`全局同步 · ${all.length} 项资源库勾选`
          : draft[scopeKey] === bot.id
            ? t`仅同步到此 Bot · ${all.length} 项资源库勾选`
            : t`技能作用域已限定为 ${draft[scopeKey]}，此 Bot 不分配技能`;
      evidence.append(
        el("summary", t("来源与同步依据")),
        el("p", t("来自 NovaDesk 资源库")),
        el("p", scopeNoteText, "inherit-note muted"),
      );
      notes.append(details, evidence);
      box.append(mode, notes);
      sync();
      summary(initialResolved);
      return box;
    }

    function modelField(bot) {
      const box = el("div", undefined, "resource-field");
      box.dataset.setting = "model";
      box.append(el("h3", t("模型")));
      const inTargets = !draft.targetAgents?.length || draft.targetAgents.includes(bot.id);
      const eligible =
        bot.runtime === "pi-agent" &&
        bot.connectionSlug === draft.connectionSlug &&
        inTargets;
      const expectedText = (value) => {
        if (draft.pausedModels?.includes(bot.id)) return t("模型管理已暂停，保持当前模型");
        if (!eligible || !draft.syncAgentModels || !draft.syncConnection) {
          return t("保持当前模型");
        }
        if (data.gatewayStatus === "disconnected") return t("尚未接入 NovaDesk，保持当前模型");
        if (data.gatewayStatus === "unknown") return t("接入信息暂不可读，模型同步暂缓");
        return value || t("已接入，模型目录待更新");
      };

      const model = select(
        [
          ["", draft.botPlans?.[bot.id] ? t("继承配置方案") : t("跟随全局模型")],
          ...(data?.models ?? []).map((x) => [x.id, x.name]),
        ],
        draft.botModels[bot.id] ?? "",
      );
      if (
        draft.botModels[bot.id] &&
        !data?.models?.some((x) => x.id === draft.botModels[bot.id])
      ) {
        option(model, draft.botModels[bot.id], t`${draft.botModels[bot.id]}（当前不可用）`);
        model.value = draft.botModels[bot.id];
      }
      DucoroI18n.setAttribute(model, "aria-label", t`${bot.name} 模型`);
      model.disabled =
        !eligible ||
        draft.modelScope === "global" ||
        !data.models.length ||
        data.capabilities?.botModelWrite === "unavailable";
      model.dataset.locked = String(model.disabled);
      model.addEventListener("change", () => {
        if (model.value) draft.botModels[bot.id] = model.value;
        else delete draft.botModels[bot.id];
        const nextExpected =
          model.value || DucoroPlans.planFor(draft, bot.id)?.model || data.defaultModel;
        DucoroI18n.setText(expectedNote, t`NovaDesk 期望：${expectedText(nextExpected)}`);
        updateSourceNote();
      });

      const expected =
        draft.modelScope === "agents"
          ? draft.botModels[bot.id] ?? DucoroPlans.planFor(draft, bot.id)?.model ?? data.defaultModel
          : data.defaultModel;
      const expectedNote = el("p", t`NovaDesk 期望：${expectedText(expected)}`, "effective-summary");
      const notes = el("div", undefined, "resource-notes");
      const sourceNote = el("p");
      const updateSourceNote = () => {
        const modelSource = DucoroPlans.source(draft, bot.id, "model");
        const modelSourceLabel =
          modelSource.type === "plan"
            ? modelSource.plan
            : modelSource.type === "override"
              ? t("单项指定")
              : t("全局设置");
        DucoroI18n.setText(
          sourceNote,
          t`来源：${modelSourceLabel} · ${
            draft.syncAgentModels ? t("已启用") : t("已关闭，配置保留")
          }`,
        );
      };
      updateSourceNote();
      notes.append(expectedNote, sourceNote);
      if (data.capabilities?.botModelWrite !== "available") {
        notes.append(el("p", t("模型写入命令不可用或未确认，其他资源可独立同步。"), "muted"));
      }
      if (!inTargets) {
        notes.append(el("p", t("此 Bot 不在目标列表中，模型设置保持不变。"), "muted"));
      }
      notes.append(
        el(
          "p",
          eligible
            ? t`全局模型：${data.defaultModel || t("尚不可用")}；当前：${bot.model || t("未配置")}`
            : t`当前：${bot.model || t("未配置")}。仅管理绑定本插件连接的 Pi Agent 模型。`,
          "muted",
        ),
      );
      const evidence = el("details", undefined, "resource-evidence");
      evidence.dataset.resourceKind = "model-evidence";
      evidence.append(el("summary", t("来源与同步依据")), notes);
      box.append(model, evidence);
      return box;
    }

    // Shared rows keep each Bot's three resource editors aligned, including wrapped text.
    function alignResourceField(box) {
      const children = [...box.children];
      const heading = children.find((node) => node.matches("h3,.resource-heading"));
      const control =
        children.find((node) => node.matches("select")) ??
        children.find((node) => node.matches("p")) ??
        el("div");
      const status = el("div", undefined, "resource-status");
      const note = box.querySelector(".effective-summary");
      if (note && note !== control) status.append(note);
      const actions = heading?.querySelector(".account-actions");
      if (actions) status.append(actions);
      const details = el("div", undefined, "resource-details");
      for (const selector of [".resource-evidence", ".resource-picker"]) {
        for (const node of box.querySelectorAll(selector)) details.append(node);
      }
      const title = el("div", undefined, "resource-title");
      if (heading) title.append(heading);
      control.classList.add("resource-control");
      box.replaceChildren(title, control, status, details);
      return box;
    }

    function updateAccountSummary(botId, bot = null, cardNode = null, { skipBotSummary = false } = {}) {
      const card = cardNode ?? botCards.get(botId)?.node;
      if (!card) return;
      if (!skipBotSummary) {
        updateBotSummary(card, bot ?? botsById.get(botId) ?? data?.bots?.find((b) => b.id === botId));
      }
      const summary = card.querySelector(".account-summary");
      if (!summary) return;
      if (Object.hasOwn(draft.accountConnectors, botId)) {
        const count = Object.keys(draft.accountConnectors[botId]).length;
        DucoroI18n.setText(summary, count ? t`已选择 ${count} 项` : t("不分配"));
      } else {
        DucoroI18n.setText(
          summary,
          equipmentCounts.has(botId)
            ? t`已配备 ${equipmentCounts.get(botId)} 项`
            : t("配备待查看"),
        );
      }
    }

    function closeAccountDrawer() {
      if (activeDrawer) activeDrawer.dialog.close();
    }

    function accountField(bot, parent) {
      const title = parent.querySelector("h3");
      const heading = el("div", undefined, "resource-heading");
      title.replaceWith(heading);
      heading.append(title);
      if (!["pi-agent", "claude-code", "codex"].includes(bot.runtime)) return;
      if (data.capabilities?.accountPolicy === "unavailable") {
        heading.append(el("span", t("账户工具命令不可用"), "muted"));
        return;
      }
      const actions = el("div", undefined, "account-actions");
      const summary = el("span", "", "account-summary");
      const button = el("button", t("账户配置"), "text-button");
      button.type = "button";
      DucoroI18n.setAttribute(button, "aria-label", t`${bot.name} 账户配置`);
      DucoroI18n.setAttribute(button, "aria-haspopup", "dialog");
      actions.append(summary, button);
      heading.append(actions);
      button.addEventListener("click", () => openAccountDrawer(bot, button));
    }

    function openAccountDrawer(bot, opener) {
      closeAccountDrawer();
      const dialog = el("dialog", undefined, "account-drawer");
      DucoroI18n.setAttribute(dialog, "aria-labelledby", "account-drawer-title");
      DucoroI18n.setAttribute(dialog, "aria-describedby", "account-drawer-description");
      const header = el("header", undefined, "drawer-header");
      const copy = el("div");
      const title = el("h2", t("账户连接器"));
      title.id = "account-drawer-title";
      const description = el("p", t`${bot.name} · 来自 Ducoro · 按 Bot 配备`, "muted");
      description.id = "account-drawer-description";
      copy.append(title, description);

      const close = el("button", "×", "drawer-close");
      close.type = "button";
      DucoroI18n.setAttribute(close, "aria-label", t("关闭账户配置"));
      close.autofocus = true;
      close.addEventListener("click", () => dialog.close());
      header.append(copy, close);

      const body = el("div", undefined, "drawer-body");
      const footer = el("footer", undefined, "drawer-footer");
      const done = el("button", t("完成"), "primary");
      done.type = "button";
      done.addEventListener("click", () => dialog.close());
      footer.append(
        el("p", t("关闭后保留草稿，点击「预览并保存」后生效。"), "muted"),
        done,
      );
      dialog.append(header, body, footer);

      dialog.addEventListener("click", (event) => {
        if (event.target !== dialog) return;
        const rect = dialog.getBoundingClientRect();
        if (
          event.clientX < rect.left ||
          event.clientX > rect.right ||
          event.clientY < rect.top ||
          event.clientY > rect.bottom
        ) {
          dialog.close();
        }
      });
      dialog.addEventListener(
        "close",
        () => {
          if (activeDrawer?.dialog === dialog) activeDrawer = null;
          dialog.remove();
          if (!activeDrawer) document.body.classList.remove("drawer-open");
          updateAccountSummary(bot.id);
          if (!activeDrawer && opener.isConnected) opener.focus();
        },
        { once: true },
      );

      document.body.append(dialog);
      activeDrawer = { dialog, botId: bot.id };
      document.body.classList.add("drawer-open");
      openDialog(dialog, { focusTarget: close });

      async function load() {
        body.replaceChildren(el("p", t("正在读取当前配备…"), "muted"));
        DucoroI18n.setAttribute(body, "aria-busy", "true");
        try {
          if (!data.catalog || data.catalog.sourceStatus !== "ok") {
            throw DucoroI18n.error(
              t("账户目录暂不可用，请关闭抽屉并刷新 Bot 列表后重试。现有配备已保留。"),
            );
          }
          const current = await ducoroApi(`equipment?id=${encodeURIComponent(bot.id)}`);
          if (!dialog.open || !dialog.isConnected) return;
          equipmentCounts.set(bot.id, current.length);
          updateAccountSummary(bot.id);
          body.replaceChildren();
          const state = el(
            "p",
            t`当前配备 ${current.length} 项。仅已连接的账户可同步；请先在 Ducoro 中连接需要的服务。`,
            "drawer-state muted",
          );
          DucoroI18n.setAttribute(state, "role", "status");
          const mode = select(
            [
              ["keep", t("保持现有配备")],
              ["custom", t("单独指定")],
              ["none", t("不分配插件管理的连接器")],
            ],
            !Object.hasOwn(draft.accountConnectors, bot.id)
              ? "keep"
              : Object.keys(draft.accountConnectors[bot.id]).length
                ? "custom"
                : "none",
          );
          DucoroI18n.setAttribute(mode, "aria-label", t`${bot.name} 账户连接器分配方式`);
          const choices = el("div", undefined, "account-choices");

          const renderChoices = () => {
            choices.replaceChildren();
            choices.hidden = mode.value !== "custom";
            const policies = draft.accountConnectors[bot.id] ?? {};
            const entries = data.catalog.items.filter((x) => x.status === "connected");
            for (const slug of Object.keys(policies)) {
              if (!entries.some((x) => x.slug === slug)) {
                entries.push({ slug, name: slug, status: "unavailable" });
              }
            }
            for (const item of entries) {
              const details = el("details", undefined, "resource-picker");
              const summary = el(
                "summary",
                t`${item.name}${item.status === "connected" ? "" : t("（当前未连接）")} · 已选择 ${
                  policies[item.slug]?.allow?.length ?? 0
                } 项工具`,
              );
              details.append(summary);
              const content = el("div", undefined, "choices");
              details.append(content);
              const loadTools = el("button", t("选择允许使用的工具"), "secondary");
              loadTools.type = "button";
              content.append(loadTools);
              loadTools.addEventListener("click", async () => {
                loadTools.disabled = true;
                try {
                  const tools = await ducoroApi(`tools?slug=${encodeURIComponent(item.slug)}`);
                  if (!content.isConnected) return;
                  content.replaceChildren();
                  const policy = draft.accountConnectors[bot.id]?.[item.slug];
                  const all = [...tools];
                  for (const slug of policy?.allow ?? []) {
                    if (!all.some((x) => x.slug === slug)) {
                      all.push({ slug, name: t`${slug}（当前不可用）` });
                    }
                  }
                  for (const tool of all) {
                    const check = picked(
                      content,
                      tool.name || tool.slug,
                      (policy?.allow ?? []).includes(tool.slug),
                      (checked) => {
                        const connectorPolicies = (draft.accountConnectors[bot.id] ??= {});
                        const next = connectorPolicies[item.slug] ?? { allow: [], deny: [] };
                        const allow = new Set(next.allow);
                        if (checked) allow.add(tool.slug);
                        else allow.delete(tool.slug);
                        if (allow.size) {
                          connectorPolicies[item.slug] = {
                            allow: [...allow],
                            deny: (next.deny ?? []).filter((x) => !allow.has(x)),
                          };
                        } else {
                          delete connectorPolicies[item.slug];
                        }
                        DucoroI18n.setText(
                          summary,
                          t`${item.name}${item.status === "connected" ? "" : t("（当前未连接）")} · 已选择 ${allow.size} 项工具`,
                        );
                        updateAccountSummary(bot.id);
                      },
                    );
                    DucoroI18n.setAttribute(
                      check.parentElement,
                      "title",
                      tool.description || tool.slug,
                    );
                    if (tool.description) {
                      check.parentElement.append(el("small", tool.description));
                    }
                  }
                  DucoroComponents.searchable(content, t("账户工具"));
                  if (!all.length) {
                    content.append(el("p", t("当前没有可分配工具。"), "muted"));
                  }
                } catch (error) {
                  DucoroI18n.setText(state, t(DucoroComponents.errorText(error)));
                  loadTools.disabled = false;
                }
              });
              choices.append(details);
            }
            if (!entries.length) {
              choices.append(
                el(
                  "p",
                  t("尚无已连接的账户连接器。请先在 Ducoro 连接服务，再刷新列表。"),
                  "muted",
                ),
              );
            }
          };

          mode.addEventListener("change", () => {
            if (mode.value === "keep") delete draft.accountConnectors[bot.id];
            else if (mode.value === "none") draft.accountConnectors[bot.id] = {};
            else {
              draft.accountConnectors[bot.id] ??= Object.fromEntries(
                current
                  .filter((x) => x.allow.length)
                  .map((x) => [x.slug, { allow: x.allow, deny: x.deny }]),
              );
            }
            renderChoices();
            updateAccountSummary(bot.id);
          });

          body.append(labelFor(t("分配方式"), mode), state, choices);
          renderChoices();
        } catch (error) {
          if (!dialog.open || !dialog.isConnected) return;
          const message = el("p", t(DucoroComponents.errorText(error)), "notice error");
          DucoroI18n.setAttribute(message, "role", "alert");
          const retry = el("button", t("重试读取"), "secondary");
          retry.type = "button";
          retry.addEventListener("click", load);
          body.replaceChildren(message, retry);
        } finally {
          body.removeAttribute("aria-busy");
        }
      }
      void load();
    }

    const fingerprint = (value) =>
      globalThis.DucoroUI?.stable
        ? globalThis.DucoroUI.stable(value ?? null)
        : JSON.stringify(value ?? null);
    function changedBot(id) {
      const botKeys = [
        "botModels",
        "resourceAssignments",
        "accountConnectors",
        "accountResolutions",
        "botPlans",
        "botInstructions",
        "modelGuards",
      ];
      return (
        botKeys.some((key) => fingerprint(draft[key]?.[id]) !== fingerprint(baseline[key]?.[id])) ||
        fingerprint(DucoroPlans.planFor(draft, id)) !==
          fingerprint(DucoroPlans.planFor(baseline, id)) ||
        (draft.pausedModels ?? []).includes(id) !== (baseline.pausedModels ?? []).includes(id)
      );
    }

    function applyFilters() {
      const query = $("bot-search").value.trim().toLowerCase();
      const filter = $("bot-filter").value;
      const botsByIdLocal = botsById.size
        ? botsById
        : new Map((data?.bots ?? []).map((bot) => [bot.id, bot]));
      const rowsById = new Map((comparison?.rows ?? []).map((row) => [row.id, row]));
      const librarySets = globalThis.DucoroBotSummary.makeLibrarySets(data);
      const failedIds = new Set(issues.flatMap((issue) => issue.targets ?? []));
      const awaiting = ["conflict", "unavailable"].includes(filter) && comparisonState !== "ready";
      let visible = 0;
      let dirtyCount = 0;

      for (const card of $("assignments").children) {
        const id = card.dataset.botId;
        const bot = botsByIdLocal.get(id);
        const row = rowsById.get(id);
        const isChanged = changedBot(id);
        if (bot && isChanged) dirtyCount++;
        const projected = bot
          ? globalThis.DucoroBotSummary.project(
              draft,
              data,
              bot,
              equipmentCounts.get(bot.id),
              librarySets,
            )
          : null;
        const flags = {
          changed: isChanged,
          conflict: row?.accounts?.some((x) => x.action === "conflict"),
          unavailable: row?.model?.status === "unavailable",
          failed:
            failedIds.has(id) ||
            row?.accountsUnknown ||
            (comparisonState === "ready" &&
              (["unknown", "source-unknown"].includes(row?.model?.status) ||
                row?.resources?.some((x) => x.action === "unknown"))),
        };
        const badge = card.querySelector(".bot-dirty");
        if (badge) {
          badge.hidden = !flags.changed;
          DucoroI18n.setText(badge, t("有单项草稿"));
        }
        const status = card.querySelector(".bot-alert");
        if (status) {
          const messages = [];
          if (flags.failed) messages.push(t("同步失败 / 待核实"));
          if (projected?.unavailable) messages.push(t("所选资源含不可用项"));
          if (comparisonState === "ready" && flags.conflict) messages.push(t("有权限冲突"));
          if (comparisonState === "ready" && flags.unavailable) messages.push(t("模型不可用"));
          if (
            comparisonState !== "ready" &&
            (row?.accounts?.some((x) => x.action === "conflict") ||
              row?.model?.status === "unavailable")
          ) {
            messages.push(t("上次检查有异常，待重新核实"));
          }
          if (draft.pausedModels?.includes(id)) messages.push(t("模型管理已暂停"));
          status.hidden = !messages.length;
          DucoroI18n.setText(status, t`${DucoroI18n.joinMessages(messages, " · ")}`);
        }
        const check = card.querySelector(".bot-check");
        if (check) {
          const checkText =
            comparisonState === "ready"
              ? row
                ? t("差异已检查")
                : t("差异待核实")
              : comparisonState === "failed"
                ? t("差异检查失败")
                : comparisonState === "stale"
                  ? t("差异待重新检查")
                  : t("差异待检查");
          DucoroI18n.setText(check, checkText);
        }
        updateBotSummary(card, bot, projected);
        card.hidden = !(
          `${bot?.name} ${id}`.toLowerCase().includes(query) &&
          (filter === "all" || awaiting || flags[filter])
        );
        if (!card.hidden) visible++;
      }

      $("filter-empty").hidden = visible > 0 || !data?.bots?.length;
      DucoroI18n.setText(
        $("filter-empty"),
        query ? t("没有匹配名称或 ID 的 Bot。") : t("当前筛选没有匹配结果。"),
      );
      const comparisonNote = awaiting
        ? t("差异尚未检查或已过期，暂显示符合名称的 Bot，不能据此确认零冲突。")
        : comparisonState === "ready"
          ? t`差异检查于 ${DucoroI18n.dateTime(comparisonTime)}；全局设置的有效影响请查看预览。`
          : comparisonState === "failed"
            ? t("名册可用，差异检查失败。请重新检查；原有草稿已保留。")
            : comparisonState === "stale"
              ? t("草稿已变化，差异检查已过期。")
              : t("差异正在读取或尚未检查。");
      DucoroI18n.setText($("comparison-state"), comparisonNote);
      const filterSuffix =
        filter === "failed" ? t("（依据最近报告与预览，先刷新诊断确认）") : "";
      DucoroI18n.setText(
        $("bot-count"),
        t`显示 ${visible} / ${data?.bots?.length ?? 0} 个 Bot · ${dirtyCount} 个 Bot 有单项草稿${filterSuffix}`,
      );
    }

    $("bot-search").addEventListener("input", applyFilters);
    $("bot-filter").addEventListener("change", applyFilters);

    $("copy-bots").addEventListener("click", () => {
      const bots = data?.bots?.filter((x) => x.runtime === "pi-agent") ?? [];
      const dialog = el("dialog", undefined, "preview-dialog");
      dialog.dataset.localControls = "true";
      dialog.append(
        el("h2", t("复制与批量分配")),
        el("p", t("复制到草稿后仍需预览并保存；模型与资源需开启按 Bot 分配。账户权限需逐 Bot 配置。")),
      );
      const source = select(
        bots.map((x) => [x.id, x.name]),
        bots[0]?.id ?? "",
      );
      dialog.append(labelFor(t("来源 Bot"), source));
      const keys = new Set(["model", "mcp", "skills"]);
      const targets = new Set();
      for (const [key, title] of [
        ["model", t("模型")],
        ["mcp", t("资源库连接器")],
        ["skills", t("技能")],
      ]) {
        picked(dialog, title, true, (checked) => (checked ? keys.add(key) : keys.delete(key)));
      }
      dialog.append(el("h3", t("受影响 Bot（请勾选目标）")));
      for (const bot of bots) {
        picked(dialog, `${bot.name} · ${bot.id}`, false, (checked) =>
          checked ? targets.add(bot.id) : targets.delete(bot.id),
        );
      }
      const notice = el("p", "");
      const preview = el("button", t("查看应用预览"), "secondary");
      const apply = el("button", t("确认写入草稿"), "primary");
      const cancel = el("button", t("关闭"), "secondary");
      apply.disabled = true;
      apply.dataset.independentBusy = "true";
      let plan = null;
      dialog.addEventListener("change", () => {
        plan = null;
        apply.disabled = true;
        notice.className = "";
      });
      preview.onclick = () => {
        notice.className = "";
        plan = {
          source: source.value,
          targets: [...targets].filter((id) => id !== source.value),
          keys: [...keys],
        };
        const sourceName = bots.find((x) => x.id === plan.source)?.name ?? t("未选择");
        const keyLabels = plan.keys.map(
          (key) => ({ model: t("模型"), mcp: t("资源库连接器"), skills: t("技能") })[key],
        );
        const targetNames = plan.targets.length
          ? DucoroI18n.joinMessages(
              plan.targets.map((id) => bots.find((x) => x.id === id)?.name),
            )
          : t("无");
        DucoroI18n.setText(
          notice,
          t`来源：${sourceName}；内容：${DucoroI18n.joinMessages(keyLabels)}；将覆盖这些 Bot 的对应草稿：${targetNames}`,
        );
        apply.disabled = !plan.source || !plan.targets.length || !plan.keys.length;
      };
      apply.onclick = () => {
        if (!plan) return;
        try {
          const next = DucoroPlans.copyEffective(
            DucoroWorkspace.collect(),
            plan.source,
            plan.targets,
            plan.keys,
            data,
          );
          DucoroWorkspace.stage(next);
          dialog.close();
        } catch (error) {
          notice.className = "notice error";
          DucoroI18n.setText(notice, t(DucoroComponents.errorText(error)));
        }
      };
      cancel.onclick = () => dialog.close();
      dialog.append(notice, DucoroBackupFiles.actions(preview, apply, cancel));
      dialog.addEventListener("close", () => dialog.remove(), { once: true });
      document.body.append(dialog);
      openDialog(dialog);
    });

    // Both refresh and manual checks use the same request/draft guard.
    async function checkComparison(options, apiOptions = {}) {
      const guard = { request: ++comparisonRequest, roster: requestId, revision: draftRevision };
      comparisonState = "loading";
      applyFilters();
      try {
        const token = apiOptions.inventoryToken ?? inventoryToken;
        const requestOptions = token
          ? {
              ...apiOptions,
              inventoryToken: token,
              headers: { ...(apiOptions.headers ?? {}), "x-ducoro-inventory": token },
            }
          : apiOptions;
        const result = await ducoroApi("preview", options, requestOptions);
        if (guard.request !== comparisonRequest || guard.roster !== requestId) return false;
        if (guard.revision !== draftRevision) {
          comparisonState = "stale";
          applyFilters();
          return false;
        }
        globalThis.DucoroResources.showComparison(result);
        return true;
      } catch {
        if (guard.request === comparisonRequest && guard.roster === requestId) {
          comparisonState = guard.revision === draftRevision ? "failed" : "stale";
          applyFilters();
        }
        return false;
      }
    }

    $("check-comparison").onclick = async () => {
      const button = $("check-comparison");
      button.dataset.independentBusy = "true";
      button.disabled = true;
      try {
        let snapshot;
        try {
          snapshot = structuredClone(globalThis.DucoroResources.getDraft?.() ?? draft);
        } catch (error) {
          comparisonState = "failed";
          applyFilters();
          DucoroI18n.setText($("comparison-state"), t(DucoroComponents.errorText(error)));
          return;
        }
        await checkComparison(snapshot);
      } finally {
        delete button.dataset.independentBusy;
        button.disabled = document.body.dataset.busy === "true";
      }
    };

    function updateBotSummary(card, bot, precomputed = null) {
      if (!bot) return;
      const summary =
        precomputed ??
        globalThis.DucoroBotSummary.project(
          draft,
          data,
          bot,
          equipmentCounts.get(bot.id),
        );
      for (const [selector, text] of [
        [".bot-connectors", summary.connectors],
        [".bot-skills", summary.skills],
      ]) {
        const node = card.querySelector(selector);
        if (node) DucoroI18n.setText(node, text);
      }
    }

    function flushPendingFocus() {
      if (!pendingFocus) return false;
      const { id, reason, kind } = pendingFocus;
      const card = botCards.get(id)?.node;
      if (!card) return false;
      if (reason) {
        jumpReasons.set(id, reason);
        let note = card.querySelector(".jump-reason");
        if (!note) {
          note = el("p", undefined, "jump-reason notice");
          card.prepend(note);
        }
        DucoroI18n.setText(note, reason);
      }
      if (kind === "instructions") {
        pendingFocus = null;
        DucoroPlanEditor?.focusBot(id);
        return true;
      }
      card.querySelector(".bot-editor").open = true;
      const field = ["model", "skills", "mcp"].includes(kind)
        ? card.querySelector(`[data-setting="${kind}"] h3`)
        : null;
      DucoroComponents.reveal(field ?? card.querySelector("h3"));
      if (kind === "accountConnectors") {
        card.querySelector(".account-actions button")?.click();
      }
      pendingFocus = null;
      return true;
    }

    const botCards = new Map();
    function render() {
      botsById = new Map((data?.bots ?? []).map((bot) => [bot.id, bot]));
      const openDetails = new Set(
        [...$("assignments").querySelectorAll("details[open]")].map(
          (node) =>
            `${node.closest("[data-bot-id]")?.dataset.botId}:${
              node.dataset.resourceKind ?? node.className
            }`,
        ),
      );
      if (activeDrawer && data?.bots && !data.bots.some((bot) => bot.id === activeDrawer.botId)) {
        closeAccountDrawer();
      }
      const roster = new Set((data?.bots ?? []).map((bot) => bot.id));
      for (const [id, cached] of botCards) {
        if (!roster.has(id)) {
          cached.node.remove();
          botCards.delete(id);
        }
      }
      const comparisons = new Map((comparison?.rows ?? []).map((row) => [row.id, row]));
      const shared = JSON.stringify([
        data?.library,
        data?.models,
        data?.capabilities,
        data?.defaultModel,
        draft.targetAgents,
        draft.connectionSlug,
        draft.syncAgentModels,
        draft.syncConnection,
        draft.modelScope,
        draft.mcpScope,
        draft.skillsScope,
        draft.botPlansCatalog,
        draft.planTrial,
        draft.pausedModels,
        draft.syncMcp,
        draft.syncSkills,
        data?.gatewayStatus,
        document.documentElement.lang,
      ]);
      $("assignment-empty").hidden = !data?.bots || data.bots.length > 0;
      if (!data?.bots) return;
      let cursor = $("assignments").firstElementChild;
      const place = (node) => {
        if (node === cursor) cursor = cursor.nextElementSibling;
        else $("assignments").insertBefore(node, cursor);
      };
      let resolvedDraft = draft;
      try { resolvedDraft = DucoroPlans.resolve(draft); } catch {}

      for (const bot of data.bots) {
        const signature =
          shared +
          JSON.stringify([
            bot,
            draft.botModels?.[bot.id],
            draft.botInstructions?.[bot.id],
            draft.botPlans?.[bot.id],
            draft.resourceAssignments?.[bot.id],
            draft.accountConnectors?.[bot.id],
            draft.accountResolutions?.[bot.id],
            comparisons.get(bot.id),
          ]);
        const cached = botCards.get(bot.id);
        if (cached?.signature === signature) {
          place(cached.node);
          const freshness = cached.node.querySelector(".comparison-freshness");
          if (freshness && comparison) {
            DucoroI18n.setText(
              freshness,
              t`读取于 ${DucoroI18n.dateTime(comparison.updatedAt, true)}`,
            );
          }
          updateAccountSummary(bot.id, bot, cached.node, { skipBotSummary: true });
          continue;
        }

        const card = el("section", undefined, "assignment-row");
        card.dataset.botId = bot.id;
        if (jumpReasons.has(bot.id)) {
          card.append(el("p", jumpReasons.get(bot.id), "jump-reason notice"));
        }
        const heading = el("div", undefined, "bot-heading");
        const editor = el("details", undefined, "bot-editor");
        editor.open = openDetails.has(`${bot.id}:bot-editor`);
        const summary = el("summary", undefined, "bot-summary");
        const identity = el("div", undefined, "bot-identity");
        identity.append(
          el("h3", bot.name),
          el("span", t("有单项草稿"), "pill bot-dirty"),
          el("span", "", "bot-alert status-warning"),
          el("span", "", "bot-check muted"),
        );
        const current = el("div", undefined, "bot-current");
        current.append(el("small", t("当前模型")), el("span", bot.model || t("未配置")));
        const connectorsSummary = el("div", undefined, "bot-connectors");
        const skillsSummary = el("div", undefined, "bot-skills");
        summary.append(
          identity,
          current,
          connectorsSummary,
          skillsSummary,
          el("span", t("配置"), "bot-configure"),
        );
        editor.append(summary);
        card.append(editor);
        const content = el("div", undefined, "bot-editor-body");
        editor.append(content);

        heading.append(el("span", bot.id, "bot-id"));
        if (draft.pausedModels?.includes(bot.id)) {
          const resume = el("button", t("恢复模型管理"), "secondary");
          resume.onclick = () => {
            try {
              const next = DucoroWorkspace.collect();
              next.pausedModels = (next.pausedModels ?? []).filter((id) => id !== bot.id);
              DucoroWorkspace.stage(next);
            } catch (error) {
              showResourceError(error);
            }
          };
          heading.append(el("strong", t("模型管理已暂停")), resume);
        }
        content.append(heading);

        const inherited = draft.botPlans?.[bot.id];
        if (inherited) {
          const plan = DucoroPlans.planFor(draft, bot.id);
          const label = plan?.name ?? inherited;
          content.append(
            el(
              "p",
              draft.planTrial?.botId === bot.id ? t`试用方案：${label}` : t`继承方案：${label}`,
            ),
          );
          const reset = el("button", t("清除单项覆盖，跟随方案"));
          reset.type = "button";
          reset.className = "secondary";
          reset.onclick = () => {
            try {
              DucoroWorkspace.stage(DucoroPlans.clearOverrides(DucoroWorkspace.collect(), bot.id));
            } catch (error) {
              showResourceError(error);
            }
          };
          content.append(reset);
        }

        const grid = el("div", undefined, "resource-grid bot-resource-grid");
        const connectors = libraryField(bot, "mcp", t("连接器"), "mcpScope", resolvedDraft);
        accountField(bot, connectors);
        grid.append(
          alignResourceField(modelField(bot)),
          alignResourceField(connectors),
          alignResourceField(libraryField(bot, "skills", t("技能"), "skillsScope", resolvedDraft)),
        );
        content.append(grid);

        const row = comparisons.get(bot.id);
        if (row) {
          const details = el("details", undefined, "bot-comparison");
          details.append(
            el("summary", t("期望与当前状态")),
            el(
              "p",
              t`读取于 ${DucoroI18n.dateTime(comparison.updatedAt, true)}`,
              "comparison-freshness muted",
            ),
          );
          details.append(
            DucoroPreview.renderRow(row, (id, item, mode) =>
              globalThis.DucoroResources.resolveConflict(id, item, mode),
            ),
          );
          content.append(details);
        }

        for (const node of card.querySelectorAll("details")) {
          node.open = openDetails.has(
            `${bot.id}:${node.dataset.resourceKind ?? node.className}`,
          );
        }

        const targetCard = cached ? cached.node : card;
        if (cached) {
          DucoroComponents.preserveFocus(cached.node, () =>
            cached.node.replaceChildren(...card.childNodes),
          );
          cached.signature = signature;
          place(cached.node);
        } else {
          botCards.set(bot.id, { node: card, signature });
          place(card);
        }
        updateAccountSummary(bot.id, bot, targetCard, { skipBotSummary: true });
        if (document.body.dataset.busy === "true") {
          for (const input of targetCard.querySelectorAll("input,select,button")) {
            if (input.closest('dialog, [data-independent-busy="true"]')) continue;
            if (!Object.hasOwn(input.dataset, "busyPrevDisabled")) {
              input.dataset.busyPrevDisabled = input.disabled ? "1" : "0";
            }
            input.disabled = true;
          }
        }
      }

      applyFilters();
      if (!refreshBusy) flushPendingFocus();
    }

    document.addEventListener("ducoro-language", () => {
      applyFilters();
    });

    globalThis.DucoroResources = {
      set(options, preserveBaseline = false) {
        ++requestId;
        ++comparisonRequest;
        ++draftRevision;
        refreshController?.abort();
        refreshBusy = false;
        refreshPromise = null;
        closeAccountDrawer();
        if (!preserveBaseline) baseline = structuredClone(options);
        draft = structuredClone(options);
        comparison = null;
        comparisonState = "idle";
        render();
      },
      updateSettings(options) {
        const keys = [
          "syncConnection",
          "syncAgentModels",
          "syncMcp",
          "syncSkills",
          "syncInstructions",
          "syncSubagents",
          "targetAgents",
          "connectionSlug",
          "modelScope",
          "mcpScope",
          "skillsScope",
        ];
        if (keys.some((k) => JSON.stringify(options[k]) !== JSON.stringify(draft[k]))) {
          for (const k of keys) draft[k] = structuredClone(options[k]);
          invalidateComparison();
          render();
        }
      },
      setIssues(value) {
        issues = value;
        applyFilters();
      },
      focusBot(id, reason, kind) {
        $("bot-search").value = id;
        $("bot-filter").value = "all";
        if (reason) jumpReasons.set(id, reason);
        pendingFocus = { id, reason, kind };
        applyFilters();
        if (!refreshBusy) flushPendingFocus();
      },
      showComparison(value) {
        ++comparisonRequest;
        comparison = value;
        comparisonState = "ready";
        comparisonTime = value.updatedAt;
        render();
      },
      resolveConflict(id, item, mode) {
        draft.accountResolutions ??= {};
        draft.accountResolutions[id] ??= {};
        draft.accountResolutions[id][item.slug] = {
          mode,
          revision: item.revision,
          actual: item.current,
        };
        if (mode === "keep") {
          draft.accountConnectors[id] ??= {};
          if (item.current?.allow.length) {
            draft.accountConnectors[id][item.slug] = structuredClone(item.current);
          } else {
            delete draft.accountConnectors[id][item.slug];
          }
        }
        notify();
        for (const note of document.querySelectorAll(".comparison-freshness")) {
          DucoroI18n.setText(note, t("冲突处理已加入草稿，请重新预览后保存。"));
        }
      },
      collect() {
        const assignments = Object.fromEntries(
          Object.entries(draft.resourceAssignments ?? {}).filter(
            ([, x]) => Object.keys(x).length,
          ),
        );
        return {
          accountResolutions: draft.accountResolutions ?? {},
          resourceAssignments: assignments,
          botModels: draft.botModels ?? {},
          accountConnectors: draft.accountConnectors ?? {},
        };
      },
      scopes(values) {
        invalidateComparison();
        Object.assign(draft, values);
        render();
      },
      get inventory() {
        return structuredClone(data);
      },
      get bots() {
        return data?.bots ?? [];
      },
      getInventoryToken() {
        return inventoryToken;
      },
      get refreshing() {
        return refreshBusy;
      },
      refresh() {
        if (refreshBusy) return refreshPromise;
        refreshBusy = true;
        const request = ++requestId;
        ++comparisonRequest;
        refreshController = new AbortController();
        const signal = refreshController.signal;
        $("refresh-bots").dataset.independentBusy = "true";
        $("refresh-bots").disabled = true;
        DucoroI18n.setText($("inventory-state"), t("正在刷新 Bot 和资源…"));
        refreshPromise = (async () => {
          try {
            const next = await ducoroApi("inventory", undefined, { signal });
            if (request !== requestId) return;
            inventoryToken = next.inventoryToken ?? null;
            // A failed source is not an empty source. Preserve a successful roster
            // and all draft assignments until the source can be read again.
            data = {
              ...next,
              bots: next.bots ?? data?.bots ?? null,
              library: next.library ?? data?.library ?? null,
            };
            comparison = null;
            comparisonState = "idle";
            render();
            flushPendingFocus();
            document.dispatchEvent(new Event("ducoro-inventory"));
            document.dispatchEvent(new Event("ducoro-controls"));
            DucoroI18n.setText(
              $("inventory-message"),
              t(
                DucoroI18n.joinMessages(
                  (next.warningMessages ?? next.warnings).map((x) => t(x)),
                  " ",
                ),
              ),
            );
            $("inventory-message").hidden = !next.warnings.length;
            DucoroI18n.setText(
              $("inventory-state"),
              next.bots
                ? t`${next.bots.length} 个 Bot · 刷新于 ${DucoroI18n.dateTime(next.updatedAt, true)} · 未保存的选择已保留`
                : t("Bot 列表读取失败，现有选择已保留。"),
            );
            let snapshot = draft;
            try {
              snapshot = structuredClone(globalThis.DucoroResources.getDraft?.() ?? draft);
            } catch {}
            if (await checkComparison(snapshot, { inventoryToken: next.inventoryToken, signal })) {
              document.dispatchEvent(new Event("ducoro-inventory"));
              document.dispatchEvent(new Event("ducoro-controls"));
            }
          } catch (error) {
            if (request === requestId) {
              DucoroI18n.setText($("inventory-state"), t(DucoroComponents.errorText(error)));
            }
          } finally {
            if (request === requestId) {
              refreshBusy = false;
              refreshPromise = null;
              delete $("refresh-bots").dataset.independentBusy;
              $("refresh-bots").disabled = document.body.dataset.busy === "true";
              flushPendingFocus();
              document.dispatchEvent(new Event("ducoro-controls"));
            }
          }
        })();
        return refreshPromise;
      },
    };
  })();
}
