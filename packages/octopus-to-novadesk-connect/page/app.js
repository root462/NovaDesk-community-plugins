(function () {
  "use strict";
  const messages = {
    en: {
      statusTitle: "Connection preference",
      statusHelp: "Check actual state on the cloud Octopus Nodes page.",
      badgeOn: "Connect requested", badgeOff: "Not requested",
      settingsTitle: "Connection preferences",
      cloudLabel: "Cloud WSS URL",
      cloudHelp: "Use wss://, with an optional deployment prefix and /node/v1/connect. No credentials, query, fragment, encoded paths or dot segments.",
      modelsLabel: "Allowed models",
      modelPlaceholder: "provider/exact-model-id",
      addModel: "Add",
      modelsEmpty: "No models yet. Add at least one exact model ID below before connecting.",
      modelsHelp: "Exact, case-sensitive IDs, one per chip. Click a chip to remove it. Wildcards have no special meaning; commas are literal.",
      importTitle: "Import model list (optional)",
      importHelp: "This page does not access the network. Copy the command for the port entered below (empty means 3425), run it in PowerShell on this machine, then paste its output. Only use 127.0.0.1; the command contains no credentials. Key-filtered queries: see the documentation.",
      modelCommandLabel: "PowerShell command",
      copyCommand: "Copy command",
      commandCopied: "Command copied. Run it in PowerShell on this machine.",
      commandCopyFailed: "Could not copy automatically. Select the command and copy it manually.",
      commandInvalidPort: "Enter a whole port number from 1 to 65535 below, or leave it empty for 3425.",
      importVisibility: "The directory depends on key, agent and provider visibility. Import only edits removable draft chips; review them and Save or Request connection, then confirm.",
      importLabel: "Model IDs (one per line), or JSON with data: [{id: …}]",
      importHint: "At most 4 MiB UTF-8 and 1024 unique IDs including existing chips. Duplicates are skipped; any invalid item rejects the whole batch. IDs are never trimmed or split on commas.",
      importButton: "Import to draft",
      importedModels: "Added {added} model(s); skipped {skipped} duplicate(s). Draft only, not saved.",
      importFailed: "Nothing imported. {reason}",
      model_json: "Invalid JSON models response; expected an object with a data array of model IDs.",
      model_payload: "Import input must not exceed 4 MiB UTF-8.",
      removeModel: "Remove {id}",
      concurrencyLabel: "Maximum concurrency (1–32)",
      timeoutLabel: "Request timeout in seconds (1–3600)",
      credentialsHelp: "Credentials are saved in plain text in plugins.json on this machine. Leave empty to use the corresponding environment variable.",
      nodeTokenLabel: "Node token",
      novadeskKeyLabel: "NovaDesk API key",
      novadeskURLLabel: "NovaDesk port on this machine",
      novadeskURLHelp: "Enter the NovaDesk port number; leave empty for the default 3425.",
      setupTitle: "Complete setup, then restart NovaDesk",
      setupClose: "Got it",
      setupSteps: ["Fill in the cloud URL, allowed models, node token, NovaDesk API key and local port.", "Click Request connection and confirm the save.", "Fully quit and restart NovaDesk. Refreshing this page is not enough.", "In Octopus → Local nodes, check the node and click Test connection."],
      restartTitle: "Restart NovaDesk to apply this configuration",
      restartHelp: "Fully quit and restart NovaDesk; refreshing the plugin page is not enough. After restarting, check Octopus → Local nodes and click Test connection. If the node remains offline, let NovaDesk load its plugins through a normal plugin-using operation.",
      save: "Save preferences", connect: "Request connection", disconnect: "Request disconnection", retry: "Retry loading",
      confirmTitle: "Confirm this change", confirmButton: "Confirm", cancel: "Cancel",
      troubleTitle: "Not connecting? Check these",
      troubleSteps: [
        "Supply the node token and NovaDesk API key on this page, or set their environment variables before starting NovaDesk.",
        "After saving, fully quit and restart NovaDesk; the Bun host may still wait for a normal plugin-using operation.",
        "Check the actual state and run Test connection on the cloud Local nodes page. Check the local port and model allowlist if that test fails.",
      ],
      loading: "Loading plugin options…", loaded: "Options loaded. No changes have been saved by this page yet.",
      loadError: "Could not load options. Nothing was saved. Retry inside NovaDesk.",
      missingBridge: "The official NovaDesk bridge is unavailable. Open this page as a plugin inside NovaDesk.",
      saving: "Saving the requested preference…",
      savedRestart: "Configuration saved. Please fully quit and restart NovaDesk. Refreshing the plugin page is not enough. After restarting, check Octopus → Local nodes and click Test connection.",
      savedDisconnected: "Disconnection requested. The running connector stops when it observes the change. Check the cloud Local nodes page to confirm; no restart is needed to request disconnection.",
      saveError: "The save could not be confirmed. Saved state may have changed; reload the page before retrying.",
      saveUnverified: "NovaDesk returned unexpected options. The save is unverified; reload the page before retrying.",
      rateLimited: "Wait at least one second between saves, then confirm again.",
      invalidForm: "Please correct the fields below. Disconnection can still use the last valid saved configuration.",
      confirm: "Review the confirmation below. Nothing has been saved yet.", cancelled: "Change cancelled. Nothing was saved.",
      unknown: "Unrecognized option fields were ignored and are not displayed. Saving replaces options using only the nine known fields, credentials included.",
      invalid: "Stored options are invalid. They are not displayed; the form uses safe disconnected defaults. Nothing was automatically saved.",
      desiredOn: "Connect",
      desiredOff: "Do not connect",
      noState: "Saved request: unknown (options are not loaded).",
      invalidState: "Stored request is invalid. Disconnected defaults shown below have not been saved.",
      modelCount: "{count} allowed",
      model_empty: "Enter a model ID.",
      model_space: "No surrounding spaces allowed in a model ID.",
      model_control: "Control characters are not allowed in a model ID.",
      model_toolong: "A model ID is at most 512 UTF-8 bytes.",
      model_duplicate: "That model ID is already in the list.",
      model_toomany: "At most 1024 model IDs.",
      confirmSave: "Save these preferences, credentials included, in plain text in plugins.json? The saved connection request is preserved. NovaDesk may reload its plugin host and fail in-flight requests.",
      confirmConnect: "Save connect=true with the displayed preferences and credentials (plain text in plugins.json)? The in-host connector may expose the allowed models to cloud requests. Host reload may fail in-flight requests; fully quit and restart NovaDesk after saving, then test the node in Octopus.",
      confirmDisconnect: "Save connect=false using the last valid saved configuration, ignoring current form edits? A watching Connector is asked to disconnect. Verify the actual state on the cloud Nodes page.",
      error_cloud_url: "Cloud URL must be a safe wss:// URL ending in /node/v1/connect. Empty URL and models are allowed only with connect=false, concurrency 4 and timeout 300.",
      error_models: "Enter 1–1024 unique exact model IDs as chips, each at most 512 UTF-8 bytes, without control characters or surrounding spaces.",
      error_max_concurrency: "Maximum concurrency must be an integer from 1 to 32.",
      error_request_timeout_seconds: "Request timeout must be an integer from 1 to 3600 seconds.",
      error_node_token: "Node token must be empty or a single-line Latin-1 string of at most 4096 bytes.",
      error_novadesk_key: "NovaDesk API key must be empty or a single-line Latin-1 string of at most 4096 bytes.",
      error_novadesk_url: "The stored local address is invalid. Enter only the NovaDesk port, such as 3425.",
      error_novadesk_port: "Enter a whole port number from 1 to 65535, or leave empty for private configuration/default 3425.",
      error_generic: "The configuration has an unsupported shape or version.",
    },
    zh: {
      statusTitle: "连接期望",
      statusHelp: "实际状态请到云端 Octopus 节点页查看。",
      badgeOn: "已请求连接", badgeOff: "未请求连接",
      settingsTitle: "连接偏好",
      cloudLabel: "云端 WSS 地址",
      cloudHelp: "使用 wss://，可带部署前缀，路径以 /node/v1/connect 结尾。禁止凭据、查询参数、片段、编码路径和点路径段。",
      modelsLabel: "允许的模型",
      modelPlaceholder: "provider/exact-model-id",
      addModel: "添加",
      modelsEmpty: "还没有模型。连接前请在下方至少添加一个精确的模型 ID。",
      modelsHelp: "精确且区分大小写的 ID，每个一个标签。点击标签即可移除。通配符没有特殊含义，逗号按字面处理。",
      importTitle: "批量导入模型（可选）",
      importHelp: "此页面不访问网络。指令使用下方填写的端口（留空为 3425）；复制后在本机 PowerShell 运行，再粘贴输出。地址固定为 127.0.0.1，指令不含凭据。按密钥筛选的查询方式见文档。",
      modelCommandLabel: "PowerShell 指令",
      copyCommand: "复制指令",
      commandCopied: "指令已复制，请在本机 PowerShell 运行。",
      commandCopyFailed: "无法自动复制，请选中指令后手动复制。",
      commandInvalidPort: "请在下方填写 1–65535 的整数端口；留空则使用 3425。",
      importVisibility: "目录受密钥、代理及提供方可见性限制。导入只编辑可移除的模型标签草稿；请检查后点击保存偏好或请求连接，并确认。",
      importLabel: "模型 ID（每行一个），或含 data: [{id: …}] 的 JSON",
      importHint: "输入最多 4 MiB UTF-8，含现有标签最多 1024 个不同 ID。跳过重复项；任何非法项都会拒绝整批。不修剪 ID，不按逗号拆分。",
      importButton: "导入草稿",
      importedModels: "已添加 {added} 个模型，跳过 {skipped} 个重复项。仅为草稿，尚未保存。",
      importFailed: "未导入任何模型。{reason}",
      model_json: "JSON 模型响应无效；需要含模型 ID 的 data 数组对象。",
      model_payload: "导入输入不能超过 4 MiB UTF-8。",
      removeModel: "移除 {id}",
      concurrencyLabel: "最大并发数（1–32）",
      timeoutLabel: "请求超时秒数（1–3600）",
      credentialsHelp: "凭据以明文保存在本机 plugins.json 中。留空则使用对应环境变量。",
      nodeTokenLabel: "节点令牌",
      novadeskKeyLabel: "NovaDesk API 密钥",
      novadeskURLLabel: "本机 NovaDesk 端口",
      novadeskURLHelp: "填写 NovaDesk 端口号，不填写默认 3425。",
      setupTitle: "填写完毕后，请重启 NovaDesk",
      setupClose: "知道了",
      setupSteps: ["填写云端地址、允许的模型、节点令牌、NovaDesk API 密钥与本机端口。", "点击“请求连接”并确认保存。", "完全退出并重新启动 NovaDesk；仅刷新插件页面不够。", "到 Octopus → 本地节点查看状态，并点击“测试连接”。"],
      restartTitle: "请重启 NovaDesk，使配置生效",
      restartHelp: "请完全退出并重新启动 NovaDesk，仅刷新插件页面不够。重启后，请到 Octopus 的“本地节点”页面查看状态并点击“测试连接”。若仍离线，请执行一次正常的、会加载插件的 NovaDesk 操作。",
      save: "保存偏好", connect: "请求连接", disconnect: "请求断开", retry: "重新加载",
      confirmTitle: "确认此项变更", confirmButton: "确认", cancel: "取消",
      troubleTitle: "连不上？请逐项检查",
      troubleSteps: [
        "在页面填写节点令牌与 NovaDesk API 密钥，或在启动 NovaDesk 前设置对应环境变量。",
        "保存后完全退出并重启 NovaDesk；Bun 宿主仍可能需要一次正常的插件调用才会启动。",
        "在云端本地节点页查看真实状态并点击“测试连接”；失败时检查本机端口、密钥和模型允许列表。",
      ],
      loading: "正在加载插件选项…", loaded: "选项已加载；此页面尚未保存任何变更。",
      loadError: "无法加载选项，未保存任何内容。请在 NovaDesk 中重试。",
      missingBridge: "NovaDesk 官方桥接不可用，请在 NovaDesk 中以插件方式打开此页面。",
      saving: "正在保存期望设置…",
      savedRestart: "配置已保存，请完全退出并重新启动 NovaDesk。仅刷新插件页面不够。重启后，请到 Octopus 的“本地节点”页面查看状态并点击“测试连接”。",
      savedDisconnected: "断开请求已保存；运行中的连接器观察到变更后会停止。请到云端本地节点页确认，无需先重启才能请求断开。",
      saveError: "无法确认保存结果，实际选项可能已变更；请重新加载页面后再试。",
      saveUnverified: "NovaDesk 返回了非预期选项，无法核实保存结果；请重新加载页面后再试。",
      rateLimited: "两次保存至少间隔一秒，请稍候再次确认。",
      invalidForm: "请修正以下字段。断开操作仍可使用上次合法的已保存配置。",
      confirm: "请查看下方确认说明，目前尚未保存。", cancelled: "已取消变更，未保存任何内容。",
      unknown: "已忽略且不显示未知选项字段。保存时仅写入九个已知字段（含凭据）。",
      invalid: "已存选项无效，不予回显；表单采用安全的未连接默认值，未自动保存。",
      desiredOn: "连接",
      desiredOff: "不连接",
      noState: "已存期望：未知（尚未加载选项）。",
      invalidState: "已存期望无效。下方仅显示未连接默认值，尚未保存。",
      modelCount: "已允许 {count} 个",
      model_empty: "请输入模型 ID。",
      model_space: "模型 ID 不允许首尾空格。",
      model_control: "模型 ID 不允许控制字符。",
      model_toolong: "模型 ID 最长 512 个 UTF-8 字节。",
      model_duplicate: "该模型 ID 已在列表中。",
      model_toomany: "最多 1024 个模型 ID。",
      confirmSave: "确认保存这些偏好（含凭据，明文写入 plugins.json）？将保留已存连接期望；NovaDesk 可能重载插件宿主并导致在途请求失败。",
      confirmConnect: "确认以当前偏好与凭据（明文写入 plugins.json）保存 connect=true？宿主内连接器可能连接云端并允许云端请求列出的模型。重载可能导致在途请求失败。保存后请完全退出并重启 NovaDesk，再到 Octopus 测试节点连接。",
      confirmDisconnect: "确认忽略当前表单编辑，使用上次合法的已保存配置写入 connect=false？这会请求正在监听的 Connector 断开，请到云端节点页确认实际状态。",
      error_cloud_url: "云端地址必须是以 /node/v1/connect 结尾的安全 wss:// 地址。仅在 connect=false、并发数 4、超时 300 时允许地址和模型列表同时为空。",
      error_models: "请以标签形式输入 1–1024 个不重复的精确模型 ID，每项不超过 512 个 UTF-8 字节，不得有控制字符或首尾空格。",
      error_max_concurrency: "最大并发数必须是 1–32 的整数。",
      error_request_timeout_seconds: "请求超时必须是 1–3600 秒的整数。",
      error_node_token: "节点令牌必须为空，或不超过 4096 字节的单行 Latin-1 字符串。",
      error_novadesk_key: "NovaDesk API 密钥必须为空，或不超过 4096 字节的单行 Latin-1 字符串。",
      error_novadesk_url: "已存本地地址无效，请只填写 NovaDesk 的端口号，例如 3425。",
      error_novadesk_port: "端口必须是 1–65535 的整数；也可留空，使用私有配置或默认端口 3425。",
      error_generic: "配置结构或版本不受支持。",
    },
  };
  const byId = (id) => document.getElementById(id);
  let language = "en";
  let current = null;
  let paintedSaved = "";
  let copyingCommand = false;
  let commandFeedback = "";
  const fieldIDs = { cloud_url: "cloud-url", models: "model-input", max_concurrency: "concurrency", request_timeout_seconds: "timeout", node_token: "node-token", novadesk_key: "novadesk-key", novadesk_url: "novadesk-port", novadesk_port: "novadesk-port" };
  const text = (key) => messages[language][key] || messages[language].error_generic;
  const fill = (key, params) => Object.entries(params || {}).reduce((s, [k, v]) => s.split("{" + k + "}").join(String(v)), text(key));

  function modelCommand() {
    const input = byId("novadesk-port");
    const port = input.value;
    if (input.validity && input.validity.badInput || !window.OctopusOptions.validPort(port)) return "";
    return "(Invoke-WebRequest -UseBasicParsing 'http://127.0.0.1:" + (port || "3425") + "/v1/models?format=text').Content";
  }

  function paintCommand() {
    const command = modelCommand();
    const input = byId("model-command");
    if (input.value !== command) commandFeedback = "";
    input.value = command;
    input.disabled = !current || current.busy || !current.loaded || Boolean(current.pending);
    byId("model-command-copy").disabled = copyingCommand || input.disabled;
    const status = byId("model-command-status");
    const message = command ? commandFeedback : "commandInvalidPort";
    status.hidden = !message;
    status.className = message === "commandInvalidPort" || message === "commandCopyFailed" ? "hint field-error" : "hint";
    status.textContent = message ? text(message) : "";
  }

  function copySelectedCommand() {
    const input = byId("model-command");
    input.focus();
    input.select();
    try { return typeof document.execCommand === "function" && document.execCommand("copy") === true; }
    catch { return false; }
  }

  async function copyModelCommand() {
    if (copyingCommand || !current || current.busy || !current.loaded || current.pending) return;
    const command = modelCommand();
    if (!command) { paintCommand(); byId("novadesk-port").focus(); return; }
    // Opaque plugin frames may not expose Clipboard API. Try the user-gesture
    // copy fallback synchronously when that API is unavailable.
    const clipboard = window.navigator && window.navigator.clipboard;
    let copied = false;
    if (!clipboard || typeof clipboard.writeText !== "function") copied = copySelectedCommand();
    else {
      copyingCommand = true;
      paintCommand();
      try { await clipboard.writeText(command); copied = true; }
      catch { if (modelCommand() === command) copied = copySelectedCommand(); }
      finally { copyingCommand = false; }
    }
    if (modelCommand() === command) commandFeedback = copied ? "commandCopied" : "commandCopyFailed";
    paintCommand();
  }

  function paintChips(state) {
    const wrap = byId("chips");
    wrap.replaceChildren();
    for (const id of state.draft) {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "chip";
      chip.setAttribute("role", "listitem");
      chip.title = fill("removeModel", { id });
      chip.setAttribute("aria-label", fill("removeModel", { id }));
      const label = document.createElement("span");
      label.textContent = id; // textContent only: model IDs are never HTML.
      const cross = document.createElement("span");
      cross.className = "chip-x";
      cross.textContent = "×";
      cross.setAttribute("aria-hidden", "true");
      chip.append(label, cross);
      chip.addEventListener("click", function () { controller.removeModel(id); });
      chip.disabled = state.busy || !state.loaded || Boolean(state.pending);
      wrap.append(chip);
    }
    byId("chips-empty").hidden = state.draft.length !== 0;
    byId("models-label").textContent = state.draft.length
      ? text("modelsLabel") + " · " + fill("modelCount", { count: state.draft.length })
      : text("modelsLabel");
    const err = byId("model-error");
    err.hidden = !state.draftError;
    err.textContent = state.draftError ? text("model_" + state.draftError) : "";
  }

  function paint(state) {
    current = state;
    const locked = state.busy || !state.loaded || Boolean(state.pending);
    byId("fields").disabled = locked;
    byId("models-fieldset").disabled = locked;
    byId("model-import-input").disabled = locked;
    byId("model-import").disabled = locked;
    const imported = state.importResult;
    const importStatus = byId("model-import-status");
    importStatus.hidden = !imported;
    importStatus.className = imported && !imported.ok ? "hint field-error" : "hint";
    importStatus.textContent = !imported ? "" : imported.ok
      ? fill("importedModels", imported)
      : fill("importFailed", { reason: text("model_" + imported.reason) });
    byId("model-import-input").setAttribute("aria-invalid", String(Boolean(imported && !imported.ok)));
    for (const id of ["save", "connect", "disconnect"]) byId(id).disabled = locked;
    byId("retry").hidden = state.loaded || state.busy;
    byId("confirm").disabled = state.busy;
    byId("cancel").disabled = state.busy;
    byId("message").textContent = text(state.message);

    const key = !state.saved ? "noState" : state.warnings.includes("invalid") ? "invalidState" : state.saved.connect ? "desiredOn" : "desiredOff";
    byId("saved-state").textContent = text(key);
    const on = Boolean(state.saved && state.saved.connect && !state.warnings.includes("invalid"));
    byId("state-badge").dataset.state = on ? "on" : "off";
    byId("state-badge").textContent = text(on ? "badgeOn" : "badgeOff");
    byId("state-dot").dataset.state = on ? "on" : "off";
    const when = byId("saved-when");
    when.hidden = state.savedAt === null;
    when.textContent = state.savedAt === null ? "" : new Date(state.savedAt).toLocaleString();
    byId("restart-result").hidden = !state.needsRestart;
    byId("setup-card").hidden = !state.setupVisible;
    for (const id of new Set(Object.values(fieldIDs))) byId(id).setAttribute("aria-invalid", "false");
    for (const field of state.errors) if (fieldIDs[field]) byId(fieldIDs[field]).setAttribute("aria-invalid", "true");

    byId("warning").hidden = state.warnings.length === 0;
    byId("warning").textContent = state.warnings.map(text).join(" ");
    byId("errors").replaceChildren();
    byId("errors").hidden = state.errors.length === 0;
    for (const error of state.errors) {
      const item = document.createElement("li");
      item.textContent = text("error_" + error);
      byId("errors").append(item);
    }
    byId("confirmation").hidden = !state.pending;
    if (state.pending) byId("confirm-detail").textContent = text({ save: "confirmSave", connect: "confirmConnect", disconnect: "confirmDisconnect" }[state.pending.action]);

    const serialized = JSON.stringify(state.saved);
    if (!state.saved) paintedSaved = "";
    if (state.saved && paintedSaved !== serialized) {
      const masked = window.OctopusOptions.maskSecrets(state.saved);
      byId("cloud-url").value = masked.cloud_url;
      byId("concurrency").value = String(masked.max_concurrency);
      byId("timeout").value = String(masked.request_timeout_seconds);
      byId("node-token").value = masked.node_token;
      byId("novadesk-key").value = masked.novadesk_key;
      byId("novadesk-port").value = window.OctopusOptions.novadeskPort(masked.novadesk_url);
      paintedSaved = serialized;
    }
    paintChips(state);
    paintCommand();
  }

  function applyTheme(theme) {
    language = /^zh(?:[-_]|$)/i.test(theme && theme.lang || "") ? "zh" : "en";
    document.documentElement.lang = language === "zh" ? "zh-Hans" : "en";
    for (const element of document.querySelectorAll("[data-i18n]")) element.textContent = text(element.dataset.i18n);
    for (const element of document.querySelectorAll("[data-i18n-ph]")) element.placeholder = text(element.dataset.i18nPh);
    for (const element of document.querySelectorAll("[data-i18n-title]")) element.title = text(element.dataset.i18nTitle);
    for (const element of document.querySelectorAll("[data-i18n-list]")) {
      const items = text(element.dataset.i18nList);
      if (Array.isArray(items)) {
        element.replaceChildren();
        for (const line of items) {
          const li = document.createElement("li");
          li.textContent = line;
          element.append(li);
        }
      }
    }
    if (current) paint(current);
  }

  const bridge = window.novadesk;
  applyTheme(bridge && bridge.theme);
  if (!bridge) {
    byId("message").textContent = text("missingBridge");
    byId("saved-state").textContent = text("noState");
    return;
  }
  let themeChanged = false;
  bridge.onTheme(function (theme) { themeChanged = true; applyTheme(theme); });
  // The initial hello resolves ready without an onTheme event. A later event
  // wins if it arrives before this promise continuation runs.
  void Promise.resolve(bridge.ready).then(function (theme) {
    if (!themeChanged) applyTheme(bridge.theme || theme);
  }).catch(function () { /* load() reports handshake failures without raw errors. */ });
  const controller = window.OctopusController.createController({ bridge, onChange: paint });

  const fields = () => ({
    cloud_url: byId("cloud-url").value,
    models: controller.getState().draft,
    max_concurrency: byId("concurrency").value,
    request_timeout_seconds: byId("timeout").value,
    node_token: byId("node-token").value,
    novadesk_key: byId("novadesk-key").value,
    novadesk_port: byId("novadesk-port").value,
  });

  function submitModel() {
    const input = byId("model-input");
    const line = input.value;
    if (controller.addModel(line)) { input.value = ""; input.focus(); }
  }
  byId("model-add").addEventListener("click", submitModel);
  byId("model-input").addEventListener("keydown", function (event) {
    if (event.key === "Enter") { event.preventDefault(); submitModel(); }
  });
  byId("model-input").addEventListener("input", function () { controller.clearDraftError(); });
  byId("model-import").addEventListener("click", function () {
    controller.importModels(byId("model-import-input").value);
  });
  byId("model-command-copy").addEventListener("click", function () { void copyModelCommand(); });
  byId("novadesk-port").addEventListener("input", function () { commandFeedback = ""; paintCommand(); });

  for (const action of ["save", "connect", "disconnect"]) {
    byId(action).addEventListener("click", function () {
      if (controller.request(action, fields())) {
        byId("confirm").focus();
      } else {
        const field = controller.getState().errors.find((error) => fieldIDs[error]);
        if (field) byId(fieldIDs[field]).focus();
      }
    });
  }
  byId("confirm").addEventListener("click", function () { void controller.confirm(); });
  byId("cancel").addEventListener("click", controller.cancel);
  byId("retry").addEventListener("click", function () { void controller.load(); });
  byId("setup-close").addEventListener("click", function () { controller.dismissSetup(); });
  void controller.load();
})();
