// Shared controls for importing and clearing each local backup collection.
(() => {
  const { t, setText } = DucoroI18n;
  const { make: el, openDialog } = globalThis.DucoroComponents;
  const actions = (...nodes) => {
    const row = el("div");
    row.className = "button-group action-row";
    row.append(...nodes);
    return row;
  };

  function mount({ kind, toolbar, messageBox, refresh }) {
    const input = el("input");
    input.type = "file";
    input.accept = ".json,application/json";
    input.hidden = true;
    const upload = el("button", t("导入外部文件"));
    const clear = el("button", t("一键清空本地备份"));
    input.id = `${kind}-backup-file`;
    upload.id = `${kind}-backup-import`;
    clear.id = `${kind}-backup-clear`;
    upload.type = clear.type = "button";
    upload.className = "secondary";
    clear.className = "secondary danger";

    const openDirectory = el("button", t("打开备份目录"));
    openDirectory.type = "button";
    openDirectory.className = "secondary";
    openDirectory.id = `${kind}-backup-open`;

    const create = el("button", t("执行备份"));
    create.type = "button";
    create.className = "primary";
    create.id = `${kind}-backup-create`;

    const createName = el("input");
    DucoroI18n.setAttribute(createName, "placeholder", t("新备份名称（可选）"));
    DucoroI18n.setAttribute(createName, "aria-label", t("新备份名称"));
    toolbar.dataset.localControls = "true";
    toolbar.prepend(createName, create);
    toolbar.append(openDirectory, upload, clear, input);

    const api = (action, body) => ducoroApi(`backup-files/${kind}/${action}`, body);
    const busy = (value) => {
      const globalBusy = document.body.dataset.busy === "true";
      for (const btn of [create, upload, clear]) {
        if (value) btn.dataset.independentBusy = "true";
        else delete btn.dataset.independentBusy;
        btn.disabled = value || globalBusy;
      }
    };
    const notice = (value) => setText(messageBox, value);

    create.onclick = async () => {
      busy(true);
      try {
        const result = await api("create", {});
        const created = result.backup ?? result.checkpoint ?? result;
        if (created?.id && createName.value.trim()) {
          let existing = created;
          if (
            (typeof existing.note !== "string" || typeof existing.retained !== "boolean") &&
            kind === "state"
          ) {
            try {
              const listing = await ducoroApi("state-backups");
              existing = listing?.backups?.find((b) => b.id === created.id) ?? created;
            } catch {
              existing = created;
            }
          }
          await ducoroApi(`backup-files/${kind}/metadata`, {
            id: created.id,
            name: createName.value.trim(),
            note: typeof existing?.note === "string" ? existing.note : "",
            retained: typeof existing?.retained === "boolean" ? existing.retained : false,
          });
        }
        createName.value = "";
        notice(t("手动备份已创建。"));
        try {
          await refresh();
          const selector = kind === "state" ? ".backup-row" : "#checkpoint-section details";
          const rows = [...document.querySelectorAll(selector)];
          if (rows[0]) DucoroComponents.reveal(rows[0]);
        } catch {
          notice(t("操作已完成，请重新读取列表。"));
        }
      } catch (error) {
        notice(t(error.localizedMessage ?? error.message));
      } finally {
        busy(false);
      }
    };

    openDirectory.onclick = async () => {
      openDirectory.disabled = true;
      openDirectory.dataset.independentBusy = "true";
      try {
        await api("open-directory", {});
        notice(t("已请求在文件管理器中打开备份目录。"));
      } catch (error) {
        notice(t(error.localizedMessage ?? error.message));
      } finally {
        delete openDirectory.dataset.independentBusy;
        openDirectory.disabled = document.body.dataset.busy === "true";
      }
    };

    function confirmDialog(title, description, confirmLabel, work, success, { danger = false } = {}) {
      const dialog = el("dialog");
      dialog.className = "preview-dialog";
      const status = el("p");
      status.setAttribute("role", "status");
      const cancel = el("button", t("取消"));
      const confirm = el("button", confirmLabel);
      cancel.type = confirm.type = "button";
      cancel.className = "secondary";
      confirm.className = danger ? "primary danger" : "primary";
      let committing = false;
      cancel.onclick = () => {
        if (!committing) dialog.close();
      };
      dialog.addEventListener("cancel", (event) => {
        if (committing) event.preventDefault();
      });
      confirm.onclick = async () => {
        committing = true;
        confirm.disabled = cancel.disabled = true;
        confirm.dataset.independentBusy = cancel.dataset.independentBusy = "true";
        try {
          const result = await work();
          committing = false;
          dialog.close();
          notice(success(result));
          try {
            await refresh();
          } catch {
            notice(t("操作已完成，请重新读取列表。"));
          }
        } catch (error) {
          setText(status, t(error.localizedMessage ?? error.message));
          committing = false;
          delete confirm.dataset.independentBusy;
          delete cancel.dataset.independentBusy;
          confirm.disabled = cancel.disabled = document.body.dataset.busy === "true";
        }
      };
      dialog.append(el("h2", title), ...description, status, actions(cancel, confirm));
      dialog.addEventListener(
        "close",
        () => {
          dialog.remove();
          busy(false);
        },
        { once: true },
      );
      document.body.append(dialog);
      openDialog(dialog, { focusTarget: cancel });
    }

    upload.onclick = () => {
      input.value = "";
      input.click();
    };

    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      busy(true);
      notice(t("正在校验外部备份…"));
      try {
        if (file.size > 8 * 1024 * 1024) {
          throw DucoroI18n.error(t("备份文件过大，最大支持 8 MiB。"));
        }
        const content = await file.text();
        const preview = await api("import-preview", { content });
        const summary =
          kind === "state"
            ? t`连接器 ${preview.counts.mcp} 项 · 技能 ${preview.counts.skills} 项 · 账户分配 ${preview.counts.accountConnectors} 个 Bot`
            : t`检查点时间：${DucoroI18n.dateTime(preview.createdAt)} · ${preview.changes} 项变更`;
        confirmDialog(
          t("导入备份预览"),
          [
            el("p", t`文件：${file.name}`),
            el("p", summary),
            el("p", t("导入仅加入本地备份列表，不会替换当前管理记录或应用配置。请再从列表预览恢复。")),
          ],
          t("确认导入"),
          () => api("import", { content, token: preview.token }),
          (result) =>
            result.imported
              ? t("备份已导入，请从列表预览恢复。")
              : t("相同备份已存在，未重复导入。"),
        );
        notice(t("外部备份已校验，请确认导入。"));
      } catch (error) {
        notice(t(error.localizedMessage ?? error.message));
        busy(false);
      } finally {
        input.value = "";
      }
    };

    clear.onclick = async () => {
      busy(true);
      notice(t("正在核对本地备份…"));
      try {
        const preview = await api("clear-preview", {});
        if (!preview.count) {
          notice(t("没有可删除的本地备份文件。"));
          busy(false);
          return;
        }
        const title = kind === "state" ? t("清空本地管理记录备份？") : t("清空本地配置检查点？");
        confirmDialog(
          title,
          [
            el("p", t`将删除 ${preview.count} 个本地备份文件（${(preview.bytes / 1024).toFixed(1)} KiB）。`),
            el("p", t("删除后无法恢复这些备份。当前配置、管理记录和另一类备份保持不变。")),
          ],
          t("确认清空"),
          () => api("clear", { token: preview.token }),
          (result) => t`已删除 ${result.deleted} 个本地备份文件。`,
          { danger: true },
        );
        notice(t("已生成删除预览，请确认。"));
      } catch (error) {
        notice(t(error.localizedMessage ?? error.message));
        busy(false);
      }
    };
  }

  function details(kind, backup, refresh) {
    const box = el("details");
    const name = el("input");
    const note = el("textarea");
    const retain = el("input");
    const status = el("p");
    box.className = "backup-details";
    box.dataset.localControls = "true";
    box.append(el("summary", t("名称、备注与导出")));
    retain.type = "checkbox";
    retain.checked = Boolean(backup.retained);
    name.value = backup.name ?? "";
    note.value = backup.note ?? "";
    for (const [title, input] of [
      [t("备份名称"), name],
      [t("备份备注"), note],
      [t("保留此备份"), retain],
    ]) {
      const label = el("label", title);
      if (input === retain) label.className = "choice";
      label.append(input);
      box.append(label);
    }
    const save = el("button", t("保存备份信息"));
    const download = el("button", t("导出备份"));
    save.type = download.type = "button";
    save.className = download.className = "secondary";
    save.onclick = async () => {
      save.disabled = true;
      save.dataset.independentBusy = "true";
      try {
        await ducoroApi(`backup-files/${kind}/metadata`, {
          id: backup.id,
          name: name.value,
          note: note.value,
          retained: retain.checked,
        });
        await refresh();
      } catch (e) {
        setText(status, t(e.localizedMessage ?? e.message));
      } finally {
        delete save.dataset.independentBusy;
        save.disabled = document.body.dataset.busy === "true";
      }
    };
    download.onclick = async () => {
      download.disabled = true;
      download.dataset.independentBusy = "true";
      try {
        const result = await ducoroApi(`backup-files/${kind}/export`, { id: backup.id });
        const url = URL.createObjectURL(new Blob([result.content], { type: "application/json" }));
        const link = el("a");
        link.href = url;
        link.download = result.filename;
        document.body.append(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      } catch (e) {
        setText(status, t(e.localizedMessage ?? e.message));
      } finally {
        delete download.dataset.independentBusy;
        download.disabled = document.body.dataset.busy === "true";
      }
    };
    box.append(actions(save, download), status);
    return box;
  }

  globalThis.DucoroBackupFiles = { actions, mount, details };
})();
