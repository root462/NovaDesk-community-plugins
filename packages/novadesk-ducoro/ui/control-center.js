(async () => {
  await DucoroUIReady;
  const { t, setText, statusLabel, featureLabel, settingLabel } = DucoroI18n;
  const $ = (id) => document.getElementById(id);
  const { actions, mount } = DucoroBackupFiles;
  const { make: el, confirmDialog } = globalThis.DucoroComponents;

  const button = (text, work) => {
    const b = el("button", text);
    b.type = "button";
    b.className = "secondary";
    b.onclick = async () => {
      b.disabled = true;
      b.dataset.independentBusy = "true";
      b.parentElement?.querySelector(".local-error")?.remove();
      try {
        await work();
      } catch (e) {
        if (!b.isConnected || !b.parentElement) return;
        let note = b.parentElement.querySelector(".local-error");
        if (!note) {
          note = el("p");
          note.className = "local-error field-error";
          note.setAttribute("role", "alert");
          b.after(note);
        }
        setText(note, t(e.localizedMessage ?? e.message));
      } finally {
        delete b.dataset.independentBusy;
        b.disabled = document.body.dataset.busy === "true";
      }
    };
    return b;
  };

  const field = (label, type = "input") => {
    const wrap = el("div");
    const caption = el("label", label);
    const input = el(type);
    input.id = `plan-field-${crypto.randomUUID()}`;
    caption.htmlFor = input.id;
    wrap.append(caption, input);
    return { wrap, input };
  };

  const card = (parent, title) => {
    const c = el("section");
    c.className = "card";
    c.append(el("h2", title));
    $(parent).append(c);
    return c;
  };

  const plans = card("resources", t("Bot 配置方案"));
  plans.append(
    el("p", t("方案持续继承；已有单项选择优先。应用方案与修改方案均先进入草稿，预览保存后生效。")),
  );
  const manager = el("details");
  manager.className = "card plan-manager";
  manager.append(el("summary", t("管理方案")), plans);
  $("resources").append(manager);
  plans.className = "plan-editor";

  const choices = el("select");
  DucoroI18n.setAttribute(choices, "aria-label", t("配置方案"));
  plans.append(choices);

  const name = field(t("方案名称"));
  const model = field(t("模型 ID（留空跟随全局）"));
  const mcp = field(t("连接器名称（每行一个）"), "textarea");
  const skills = field(t("技能名称（每行一个）"), "textarea");
  const instructions = field(t("追加指令"), "textarea");
  instructions.wrap.className = "plan-instructions";

  const fields = el("div");
  fields.className = "field-grid";
  fields.append(name.wrap, model.wrap, mcp.wrap, skills.wrap, instructions.wrap);
  plans.append(fields);

  const targets = el("div");
  targets.className = "plan-targets";
  const targetGroup = el("div");
  targetGroup.className = "plan-target-group";
  targetGroup.setAttribute("role", "group");
  targetGroup.setAttribute("aria-labelledby", "plan-target-title");
  const targetTitle = el("p", t("选择继承此方案的 Bot"));
  targetTitle.id = "plan-target-title";
  targetGroup.append(targetTitle, targets);
  plans.append(targetGroup);

  // Native searchable model suggestions preserve unknown IDs typed by users.
  const modelChoices = el("datalist");
  modelChoices.id = "plan-model-choices";
  model.input.setAttribute("list", modelChoices.id);
  plans.append(modelChoices);

  const resourcePicker = (targetField, kind) => {
    const list = el("div");
    list.className = "choices";
    const advanced = el("details");
    const textLabel = el("label", t("每行一个名称"));
    textLabel.htmlFor = targetField.input.id;
    advanced.append(el("summary", t("高级：按名称输入")), textLabel, targetField.input);
    targetField.wrap.append(list, advanced);
    const searchUpdate = DucoroComponents.searchable(
      list,
      kind === "mcp" ? t("方案连接器") : t("方案技能"),
    );
    const refresh = () => {
      list.replaceChildren();
      const items = DucoroResources.inventory?.library?.[kind] ?? [];
      const selectedValues = targetField.input.value.split("\n").filter(Boolean);
      const names = [...new Set([...items.map((x) => x.name), ...selectedValues])];
      for (const value of names) {
        const label = el("label");
        const check = el("input");
        label.className = "choice";
        check.type = "checkbox";
        check.checked = selectedValues.includes(value);
        check.onchange = () => {
          const values = new Set(targetField.input.value.split("\n").filter(Boolean));
          if (check.checked) values.add(value);
          else values.delete(value);
          targetField.input.value = [...values].join("\n");
          searchUpdate();
        };
        const suffix = items.some((x) => x.name === value) ? "" : t("（当前不可用）");
        label.append(check, el("span", t`${value}${suffix}`));
        list.append(label);
      }
      searchUpdate();
    };
    targetField.input.oninput = refresh;
    return refresh;
  };

  const refreshMcp = resourcePicker(mcp, "mcp");
  const refreshSkills = resourcePicker(skills, "skills");

  const modes = {};
  for (const [kind, targetField] of [
    ["mcp", mcp],
    ["skills", skills],
  ]) {
    const mode = el("select");
    for (const [value, label] of [
      ["inherit", t("继承资源库勾选")],
      ["custom", t("指定资源")],
      ["none", t("不分配")],
    ]) {
      const option = el("option", label);
      option.value = value;
      mode.append(option);
    }
    DucoroI18n.setAttribute(
      mode,
      "aria-label",
      kind === "mcp" ? t("方案连接器分配方式") : t("方案技能分配方式"),
    );
    targetField.wrap.querySelector("label").after(mode);
    modes[kind] = mode;
    mode.onchange = () => {
      targetField.wrap
        .querySelectorAll("input,textarea,details,.choices,.resource-search")
        .forEach((n) => {
          n.hidden = mode.value !== "custom";
        });
      editorDirty = true;
    };
  }

  const modelMode = el("select");
  for (const [value, label] of [
    ["inherit", t("继承全局模型")],
    ["custom", t("指定模型")],
  ]) {
    const option = el("option", label);
    option.value = value;
    modelMode.append(option);
  }
  DucoroI18n.setAttribute(modelMode, "aria-label", t("方案模型分配方式"));
  model.wrap.querySelector("label").after(modelMode);
  modelMode.onchange = () => {
    model.input.hidden = modelMode.value !== "custom";
    editorDirty = true;
  };

  const scopeNotice = el("p", t("应用到 Bot 前请确认作用域变化。"));
  plans.append(scopeNotice);

  let selected = "";
  let targetDraft = null;
  let editorDirty = false;
  const editorChanged = () => {
    editorDirty = true;
    document.dispatchEvent(new Event("ducoro-editor-change"));
  };
  const onEditorInput = (event) => {
    if (event.target.type !== "search" && !event.target.closest(".resource-search")) {
      editorDirty = true;
    }
  };
  fields.addEventListener("input", onEditorInput);
  fields.addEventListener("change", onEditorInput);

  globalThis.DucoroPlanEditor = {
    snapshot: () => ({
      selected,
      dirty: editorDirty,
      targets: targetDraft ? [...targetDraft] : null,
      modes: Object.fromEntries(Object.entries(modes).map(([k, v]) => [k, v.value])),
      modelMode: modelMode.value,
      values: [name, model, mcp, skills, instructions].map((f) => f.input.value),
    }),
    restore(value) {
      if (!value) return;
      value = DucoroPlans.editorSnapshot(value, DucoroWorkspace.collect());
      for (const [k, v] of Object.entries(modes)) v.value = value.modes[k];
      modelMode.value = value.modelMode;
      selected = value.selected;
      editorDirty = value.dirty;
      targetDraft = Array.isArray(value.targets) ? new Set(value.targets) : null;
      [name, model, mcp, skills, instructions].forEach((f, i) => {
        f.input.value = value.values[i];
      });
      refreshPlans();
      document.dispatchEvent(new Event("ducoro-editor-change"));
    },
  };

  addEventListener("beforeunload", (event) => {
    if (editorDirty || globalThis.DucoroWorkspace?.dirty()) {
      event.preventDefault();
      event.returnValue = "";
    }
  });

  const splitTokens = (value) =>
    value
      .split(/[\n,]/)
      .map((s) => s.trim())
      .filter(Boolean);
  let targetBotsSignature = "";
  let subagentListSignature = "";
  function syncTargetPicker() {
    const targetPicker = $("target-picker");
    const bots = DucoroResources.bots ?? [];
    const nextBotsSig = JSON.stringify(bots.map((b) => [b.id, b.name]));
    const selectedTargets = new Set(splitTokens($("targetAgents").value));
    if (nextBotsSig !== targetBotsSignature) {
      targetBotsSignature = nextBotsSig;
      targetPicker.replaceChildren();
      for (const bot of bots) {
        const label = el("label");
        const check = el("input");
        label.className = "choice";
        check.type = "checkbox";
        check.value = bot.id;
        check.checked = selectedTargets.has(bot.id);
        check.onchange = () => {
          const values = new Set(splitTokens($("targetAgents").value));
          if (check.checked) values.add(bot.id);
          else values.delete(bot.id);
          $("targetAgents").value = [...values].join("\n");
          $("targetAgents").dispatchEvent(new Event("input", { bubbles: true }));
        };
        label.append(check, el("span", `${bot.name} · ${bot.id}`));
        targetPicker.append(label);
      }
      return;
    }
    for (const check of targetPicker.querySelectorAll("input[type=checkbox]")) {
      check.checked = selectedTargets.has(check.value);
    }
  }
  function syncSubagentPicker() {
    const roles = $("subagent-picker");
    const subagents = DucoroResources.inventory?.library?.subagents ?? [];
    const nextListSig = JSON.stringify(subagents.map((x) => x.name));
    const selectedRoles = new Set(splitTokens($("subagentNames").value));
    if (nextListSig !== subagentListSignature) {
      subagentListSignature = nextListSig;
      roles.replaceChildren();
      for (const item of subagents) {
        const label = el("label");
        const check = el("input");
        label.className = "choice";
        check.type = "checkbox";
        check.value = item.name;
        check.checked = selectedRoles.has(item.name);
        check.onchange = () => {
          const values = new Set(splitTokens($("subagentNames").value));
          if (check.checked) values.add(item.name);
          else values.delete(item.name);
          $("subagentNames").value = [...values].join("\n");
          $("subagentNames").dispatchEvent(new Event("input", { bubbles: true }));
        };
        label.append(check, el("span", item.name));
        roles.append(label);
      }
      if (!roles.children.length) {
        roles.append(el("p", t("暂无可枚举子代理，可在上方按名称输入。")));
      }
      return;
    }
    for (const check of roles.querySelectorAll("input[type=checkbox]")) {
      check.checked = selectedRoles.has(check.value);
    }
  }
  $("targetAgents").addEventListener("input", syncTargetPicker);
  $("targetAgents").addEventListener("change", syncTargetPicker);
  $("subagentNames").addEventListener("input", syncSubagentPicker);
  $("subagentNames").addEventListener("change", syncSubagentPicker);

  function refreshPlans() {
    if (!globalThis.DucoroWorkspace?.ready()) return;
    refreshMcp();
    refreshSkills();
    modelChoices.replaceChildren();
    syncTargetPicker();
    syncSubagentPicker();

    for (const item of DucoroResources.inventory?.models ?? []) {
      const option = el("option");
      option.value = typeof item === "string" ? item : item.id;
      modelChoices.append(option);
    }
    for (const [k, v] of Object.entries(modes)) {
      const targetField = k === "mcp" ? mcp : skills;
      targetField.wrap
        .querySelectorAll("input,textarea,details,.choices,.resource-search")
        .forEach((n) => {
          n.hidden = v.value !== "custom";
        });
    }
    model.input.hidden = modelMode.value !== "custom";

    let draft;
    try {
      draft = DucoroWorkspace.collect();
    } catch {
      draft = DucoroWorkspace.saved() ?? {};
    }
    const catalog = draft.botPlansCatalog ?? {};
    if (selected && !Object.hasOwn(catalog, selected)) {
      selected = "";
      targetDraft = null;
      if (!editorDirty) {
        modelMode.value = "inherit";
        Object.values(modes).forEach((v) => {
          v.value = "inherit";
        });
        [name, model, mcp, skills, instructions].forEach((f) => {
          f.input.value = "";
        });
      }
    }
    choices.replaceChildren();
    const fresh = el("option", t("新建方案"));
    fresh.value = "";
    choices.append(fresh);
    for (const [id, p] of Object.entries(catalog)) {
      const option = el("option", p.name ?? id);
      option.value = id;
      choices.append(option);
    }
    choices.value = selected;

    targets.replaceChildren();
    for (const bot of DucoroResources.bots ?? []) {
      const row = el("label");
      const check = el("input");
      check.type = "checkbox";
      check.value = bot.id;
      check.checked = targetDraft
        ? targetDraft.has(bot.id)
        : Boolean(selected) && draft.botPlans?.[bot.id] === selected;
      check.onchange = () => {
        targetDraft = new Set([...targets.querySelectorAll("input:checked")].map((x) => x.value));
        editorDirty = true;
      };
      row.append(check, el("span", bot.name));
      targets.append(row);
    }
  }

  const discardEditor = () =>
    confirmDialog({
      title: t("切换方案"),
      body: [t("放弃尚未提交的方案编辑？")],
      cancelLabel: t("取消"),
      confirmLabel: t("确认"),
    });

  const loadSelectedPlan = (next) => {
    editorDirty = false;
    selected = next;
    targetDraft = null;
    const plan = DucoroWorkspace.collect().botPlansCatalog?.[selected] ?? {};
    name.input.value = plan.name ?? "";
    model.input.value = plan.model ?? "";
    mcp.input.value = plan.mcp?.join("\n") ?? "";
    skills.input.value = plan.skills?.join("\n") ?? "";
    instructions.input.value = plan.instructions ?? "";
    for (const [k, v] of Object.entries(modes)) {
      v.value = plan[k] === undefined ? "inherit" : plan[k].length ? "custom" : "none";
    }
    modelMode.value = plan.model ? "custom" : "inherit";
    refreshPlans();
    document.dispatchEvent(new Event("ducoro-editor-change"));
  };

  choices.onchange = async () => {
    const next = choices.value;
    choices.value = selected;
    if (editorDirty && !(await discardEditor())) return;
    loadSelectedPlan(next);
  };

  globalThis.DucoroPlanEditor.focusBot = async (id) => {
    const plan = DucoroWorkspace.collect().botPlans?.[id];
    if (!plan) {
      DucoroComponents.reveal($("syncInstructions"));
      return;
    }
    manager.open = true;
    if (selected !== plan) {
      choices.value = plan;
      await choices.onchange();
    }
    DucoroComponents.reveal(instructions.wrap.querySelector("label"));
  };

  const commit = async () => {
    if (!editorDirty) return;
    if (!name.input.value.trim()) {
      DucoroComponents.fieldError(name.input, t("请填写方案名称"));
      throw DucoroI18n.error(t("请填写方案名称"));
    }
    if (modelMode.value === "custom" && !model.input.value.trim()) {
      DucoroComponents.fieldError(model.input, t("请填写指定模型 ID"));
      throw DucoroI18n.error(t("请填写指定模型 ID"));
    }
    const draft = DucoroWorkspace.collect();
    const id = selected || `plan-${crypto.randomUUID().slice(0, 8)}`;
    const split = (input) => [
      ...new Set(
        input.value
          .split("\n")
          .map((s) => s.trim())
          .filter(Boolean),
      ),
    ];
    if (draft.planTrial?.planId === id) {
      throw DucoroI18n.error(t("请先推广或结束此方案的试用，再编辑方案。"));
    }
    draft.botPlansCatalog ??= {};
    draft.botPlansCatalog[id] = {
      name: name.input.value.trim(),
      ...(modelMode.value === "custom" ? { model: model.input.value.trim() } : {}),
      ...Object.fromEntries(
        Object.entries(modes)
          .filter(([, v]) => v.value !== "inherit")
          .map(([k, v]) => [k, v.value === "none" ? [] : split(k === "mcp" ? mcp.input : skills.input)]),
      ),
      instructions: instructions.input.value,
    };
    draft.botPlans ??= {};
    for (const check of targets.querySelectorAll("input")) {
      if (check.checked) draft.botPlans[check.value] = id;
      else if (draft.botPlans[check.value] === id) delete draft.botPlans[check.value];
    }
    if (draft.planTrial && draft.botPlans[draft.planTrial.botId] !== draft.planTrial.planId) {
      throw DucoroI18n.error(t("请先结束试用，再修改试用 Bot 的方案。"));
    }
    if ([...targets.querySelectorAll("input")].some((x) => x.checked)) {
      const changed = ["modelScope", "mcpScope", "skillsScope"].filter((k) => draft[k] !== "agents");
      if (changed.length && !(await confirmScopes(changed))) return false;
      draft.modelScope = "agents";
      draft.mcpScope = "agents";
      draft.skillsScope = "agents";
    }
    editorDirty = false;
    selected = id;
    targetDraft = null;
    DucoroWorkspace.stage(draft);
    refreshPlans();
    return true;
  };

  Object.assign(globalThis.DucoroPlanEditor, {
    commit: async () => {
      if ((await commit()) === false) throw DucoroI18n.error(t("已取消方案应用；编辑已保留"));
    },
    reset() {
      editorDirty = false;
      selected = "";
      targetDraft = null;
      modelMode.value = "inherit";
      Object.values(modes).forEach((v) => {
        v.value = "inherit";
      });
      [name, model, mcp, skills, instructions].forEach((f) => {
        f.input.value = "";
      });
      refreshPlans();
      document.dispatchEvent(new Event("ducoro-editor-change"));
    },
  });

  plans.append(
    actions(
      button(t("更新方案草稿"), commit),
      button(t("删除方案草稿"), () => {
        if (!selected) return;
        const draft = DucoroWorkspace.collect();
        if (Object.values(draft.botPlans ?? {}).includes(selected)) {
          throw DucoroI18n.error(t("请先取消所有 Bot 对此方案的继承"));
        }
        delete draft.botPlansCatalog[selected];
        editorDirty = false;
        selected = "";
        targetDraft = null;
        DucoroWorkspace.stage(draft);
        loadSelectedPlan("");
      }),
    ),
  );
  plans.append(el("p", t("每类资源可继承、指定或不分配；账户权限不会随方案复制。Bot 单项覆盖优先。")));

  function confirmScopes(keys) {
    const scopeLabels = keys.map(
      (k) => ({ modelScope: t("模型"), mcpScope: t("连接器"), skillsScope: t("技能") })[k],
    );
    return confirmDialog({
      title: t("确认全局作用域变化"),
      body: [
        t`将改为按 Bot 分配：${DucoroI18n.joinMessages(scopeLabels)}。会重新计算全部 ${DucoroResources.bots.length} 个 Bot 的有效配置；未选择此方案的 Bot 也可能受影响。`,
      ],
      cancelLabel: t("返回修改"),
      confirmLabel: t("确认范围并加入草稿"),
    });
  }

  const live = card("diagnostics", t("同步进度与耗时"));
  live.dataset.localControls = "true";
  const progressBox = el("div");
  live.append(progressBox);
  const PROGRESS_ERROR_DELAYS = [1500, 3000, 6000, 15000, 30000];
  let polling = false;
  let pollTimer = null;
  let pollFailures = 0;
  let pollDelay = 1500;
  let progressRead = null;
  const stepNames = {
    "revoke-skills": t("撤销旧技能"),
    mcp: t("连接器"),
    skills: t("技能"),
    "instructions-subagents": t("指令与子代理"),
    accounts: t("账户权限"),
    models: t("模型"),
  };

  const progressVisible = () =>
    !document.hidden && !$("diagnostics").hidden && Boolean(live.closest("details")?.open);
  const scheduleProgress = () => {
    clearTimeout(pollTimer);
    pollTimer = null;
    if (!progressVisible()) return;
    pollTimer = setTimeout(() => void progress(), pollDelay);
  };

  async function progress() {
    if (polling || document.hidden) return;
    clearTimeout(pollTimer);
    pollTimer = null;
    polling = true;
    try {
      const report = await ducoroApi("progress");
      live.querySelector(".poll-error")?.remove();
      const historyOpen = progressBox.querySelector("details")?.open;
      progressRead = new Date().toISOString();
      progressBox.replaceChildren();
      const row = report.current;
      pollFailures = 0;
      pollDelay = row?.running ? 1500 : 10000;
      if (!row) {
        progressBox.append(el("p", t("暂无同步记录")));
        return;
      }
      progressBox.append(el("p", row.running ? t("正在同步") : t("本轮已结束")));
      for (const step of row.steps) {
        progressBox.append(
          el("p", t`${stepNames[step.name] ?? step.name} · ${statusLabel(step.status)} · ${step.durationMs ?? 0} ms`),
        );
      }
      if (row.metrics) {
        progressBox.append(
          el(
            "p",
            t`CLI：${row.metrics.calls} · 合并读取：${row.metrics.shared} · 文件读取：${row.metrics.reads ?? 0} · 总耗时：${row.durationMs} ms`,
          ),
        );
      }
      const history = el("details");
      history.open = Boolean(historyOpen);
      history.append(el("summary", t("最近同步记录")));
      for (const item of report.history ?? []) {
        history.append(el("p", t`${DucoroI18n.dateTime(item.startedAt)} · ${item.durationMs} ms`));
      }
      progressBox.append(history);
    } catch (error) {
      const errorDelay =
        PROGRESS_ERROR_DELAYS[Math.min(pollFailures, PROGRESS_ERROR_DELAYS.length - 1)];
      pollFailures++;
      pollDelay = errorDelay;
      let note = live.querySelector(".poll-error");
      if (!note) {
        note = el("p");
        note.className = "poll-error notice error";
        live.prepend(note);
      }
      const readAt = progressRead ? DucoroI18n.dateTime(progressRead) : t("尚无记录");
      setText(
        note,
        t`更新失败，最后读取于 ${readAt}：${t(error.localizedMessage ?? error.message)}；请刷新进度重试。`,
      );
    } finally {
      polling = false;
      scheduleProgress();
    }
  }

  live.append(
    actions(
      button(t("刷新进度"), progress),
      button(t("重试待处理部分"), async () => {
        await ducoroApi("retry-failed", {});
        document.dispatchEvent(new Event("ducoro-operation-queued"));
        await progress();
      }),
    ),
  );
  const progressVisibilityChanged = () =>
    progressVisible() ? void progress() : clearTimeout(pollTimer);
  document.addEventListener("visibilitychange", progressVisibilityChanged);
  document.addEventListener("ducoro-tab", progressVisibilityChanged);
  document.addEventListener("ducoro-saving", () => {
    if (progressVisible()) void progress();
  });

  globalThis.DucoroTaskCenter.mount({ card, el, button, actions });

  const drift = card("diagnostics", t("配置漂移中心"));
  drift.dataset.localControls = "true";
  const driftBox = el("div");
  drift.append(el("p", t("比较期望配置、当前配置和上次应用记录。内容证据不足的资源保留待核实。")));
  drift.append(
    button(t("检查配置漂移"), async () => {
      const result = await ducoroApi("drift");
      driftBox.replaceChildren();
      if (result.unknown) driftBox.append(el("p", t("待核实")));
      for (const row of result.rows) {
        const line = el("div");
        line.className = "drift-row";
        line.append(el("p", t`${row.target} · ${featureLabel(row.feature)} · ${statusLabel(row.status)}`));
        if (row.feature === "models" && row.current) {
          line.append(
            el("p", t`期望：${row.expected ?? "—"} · 当前：${row.current} · 上次应用：${row.applied ?? "—"}`),
          );
          for (const [label, mode] of [
            [t("采用当前模型"), "keep"],
            [t("重新应用期望模型"), "reapply"],
            [t("暂停此 Bot 模型管理"), "pause"],
          ]) {
            line.append(
              button(label, async () => {
                const fresh = await ducoroApi("drift");
                const current = fresh.rows.find(
                  (x) => x.feature === "models" && x.target === row.target,
                );
                if (current?.revision !== row.revision) {
                  throw DucoroI18n.error(t("配置已变化，请重新检查"));
                }
                const draft = DucoroWorkspace.collect();
                draft.pausedModels = (draft.pausedModels ?? []).filter((x) => x !== row.target);
                if (draft.modelGuards) delete draft.modelGuards[row.target];
                if (mode === "keep") {
                  draft.modelScope = "agents";
                  draft.botModels ??= {};
                  draft.botModels[row.target] = row.current;
                }
                if (mode === "pause") draft.pausedModels.push(row.target);
                if (mode === "reapply") {
                  if (!row.expected) throw DucoroI18n.error(t("待核实"));
                  draft.modelGuards ??= {};
                  draft.modelGuards[row.target] = {
                    revision: row.revision,
                    model: row.expected,
                  };
                }
                DucoroWorkspace.stage(draft);
              }),
            );
          }
        }
        driftBox.append(line);
      }
    }),
    driftBox,
  );

  const restore = card("checkpoint-section", t("配置检查点与选择性回退"));
  restore.dataset.localControls = "true";
  const checkpointBox = el("div");
  checkpointBox.dataset.localControls = "true";
  restore.append(el("p", t("手动备份保存已保存的配置，不含草稿；列表显示与当前配置的差异。")));
  restore.append(
    el(
      "p",
      t("检查点记录保存前后的期望配置。选定项目会恢复到草稿，仍需预览保存；资源正文及运行中会话不属于配置检查点。"),
    ),
  );
  const formatValue = (v) =>
    v === null
      ? t("无")
      : typeof v === "boolean"
        ? v
          ? t("开启")
          : t("关闭")
        : Array.isArray(v)
          ? v.length
            ? DucoroI18n.joinMessages(v)
            : t("不分配")
          : typeof v === "object"
            ? Object.keys(v).length
              ? DucoroI18n.joinMessages(Object.keys(v))
              : t("空配置")
            : String(v);

  let checkpointsGeneration = 0;
  async function refreshCheckpoints() {
    const generation = ++checkpointsGeneration;
    const listing = await ducoroApi("checkpoints");
    if (generation !== checkpointsGeneration) return;
    checkpointBox.className = "checkpoint-list";
    checkpointBox.replaceChildren();
    if (!listing.checkpoints.length) {
      checkpointBox.append(el("p", t("暂无配置检查点")));
    }
    for (const c of listing.checkpoints) {
      const details = el("details");
      details.append(
        el("summary", t`${c.name || DucoroI18n.dateTime(c.createdAt)} · ${c.changes.length}`),
        DucoroBackupFiles.details("checkpoints", c, refreshCheckpoints),
      );
      for (const [index, row] of c.changes.entries()) {
        const label = el("label");
        const check = el("input");
        label.className = "choice";
        check.type = "checkbox";
        check.value = index;
        check.dataset.rollback = "true";
        label.append(check, el("span", t`${settingLabel(row.key)} · ${row.target}`));
        details.append(label);
        details.append(el("p", t`变化：${formatValue(row.before)} → ${formatValue(row.after)}`));
        const raw = el("details");
        raw.append(
          el("summary", t("原始差异")),
          el("pre", JSON.stringify({ before: row.before, after: row.after }, null, 2)),
        );
        details.append(raw);
      }
      details.addEventListener("change", (event) => {
        if (!event.target.matches("input[type=checkbox][data-rollback]")) return;
        const checks = [...details.querySelectorAll("input[data-rollback]")];
        let more = true;
        while (more) {
          more = false;
          for (const check of checks.filter((x) => x.checked)) {
            const row = c.changes[Number(check.value)];
            for (const other of checks) {
              const target = c.changes[Number(other.value)];
              const trialDependency = (trial, related) =>
                trial.key === "planTrial" &&
                [trial.before, trial.after].some(
                  (value) =>
                    value &&
                    ((related.key === "botPlansCatalog" && related.target === value.planId) ||
                      (related.key === "botPlans" && related.target === value.botId)),
                );
              const depends =
                trialDependency(row, target) ||
                trialDependency(target, row) ||
                (row.key === "botPlans" &&
                  ((target.key === "botPlansCatalog" &&
                    [row.before, row.after].includes(target.target)) ||
                    ["modelScope", "mcpScope", "skillsScope"].includes(target.key))) ||
                (row.key === "botPlansCatalog" &&
                  target.key === "botPlans" &&
                  [target.before, target.after].includes(row.target));
              if (!other.checked && depends) {
                other.checked = true;
                more = true;
              }
            }
          }
        }
      });
      details.append(
        button(t("将选定项目恢复到草稿"), async () => {
          const selections = [...details.querySelectorAll("input[data-rollback]:checked")].map(
            (x) => Number(x.value),
          );
          if (!selections.length) throw DucoroI18n.error(t("请选择要恢复的项目"));
          if (DucoroWorkspace.dirty()) throw DucoroI18n.error(t("请先保存或处理当前草稿"));
          const result = await ducoroApi("rollback-preview", {
            id: c.id,
            selections,
            revision: listing.revision,
          });
          DucoroWorkspace.stage(result.options);
        }),
      );
      checkpointBox.append(details);
    }
  }

  const checkpointActions = actions(button(t("查看配置检查点"), refreshCheckpoints));
  const checkpointMessage = el("p");
  checkpointMessage.setAttribute("role", "status");
  restore.append(checkpointActions, checkpointMessage, checkpointBox);
  mount({
    kind: "checkpoints",
    toolbar: checkpointActions,
    messageBox: checkpointMessage,
    refresh: refreshCheckpoints,
  });

  const diagnostics = $("diagnostics");
  const group = (title, nodes) => {
    const section = el("details");
    section.className = "card";
    section.append(el("summary", t(title)), ...nodes);
    diagnostics.append(section);
    return section;
  };
  const state = $("retry-state").closest("section");
  const verification = $("verify-results").closest("section");
  const progressGroup = group(t("进度与记录"), [live]);
  progressGroup.addEventListener("toggle", progressVisibilityChanged);
  group(t("配置核验"), [verification, drift]);
  group(t("异常排查"), [state]);

  const lockBox = el("pre");
  state.append(
    button(t("检查同步锁"), async () => {
      const result = await ducoroApi("lock");
      setText(
        lockBox,
        `${JSON.stringify(result, null, 2)}\nnode scripts/recover-lock.mjs STATE_DIR [TOKEN --all-hosts-stopped]`,
      );
    }),
    lockBox,
  );
  state.append(
    button(t("前往备份管理"), () => document.querySelector('[data-tab="backups"]').click()),
  );

  const note = el("p");
  note.id = "control-message";
  note.setAttribute("role", "status");
  $("save-bar").before(note);

  document.addEventListener("ducoro-workspace", refreshPlans);
  document.addEventListener("ducoro-inventory", refreshPlans);
  refreshPlans();
})();
