// Launcher. The sandboxed page frame cannot fetch, so it either shows the setup
// screen (first open, or "?setup=1" from the dashboard's Settings link) and saves the
// choice with novadesk.options.set, or navigates to the plugin's own service
// (novadesk.service, proxied by novadesk), which renders the whole page.
(async function () {
  var DEFAULT_PORT = 18795;
  var REPO_RE = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/;
  var TOKEN_RE = /^[\x21-\x7e]{20,255}$/;
  var mg = window.novadesk;
  var ready = null, opts = {};
  try { ready = await (mg && mg.ready); } catch (e) {}
  try { opts = (await (mg && mg.options && mg.options.get && mg.options.get())) || {}; } catch (e) {}
  var $ = function (id) { return document.getElementById(id); };

  // Language: the "language" option if set, else novadesk's.
  function pickLang(raw) {
    var s = String(raw || "").toLowerCase().replace(/_/g, "-");
    if (/^zh-(tw|hk|mo|hant)/.test(s)) return "zh-TW";
    if (/^zh/.test(s)) return "zh";
    if (/^en/.test(s)) return "en";
    return "";
  }
  var novadeskLang = pickLang((ready && ready.lang) || (mg && mg.theme && mg.theme.lang) || navigator.language);
  var STR = {
    zh: {
      opening: "正在打开多机长期用量…", h1: "设置多机长期用量",
      homeH1: "多机长期用量", homeRole: "本机是上传端：把本机用量上传到归档仓库，统计在别的电脑上看。",
      toDetails: "查看详情", toSetup: "⚙ 设置", homeInfo: "仓库 {repo} · 本机名称 {name}", nameAuto: "（novadesk 里的电脑名）",
      intro: "选择本机的用途。之后随时可以从插件页面上的「设置」回到这里。", legend: "本机",
      up: "把本机用量上传到归档仓库", upHint: "保留超过 novadesk 90 天的调用记录，供显示统计的电脑查看。",
      view: "在本机查看全部电脑的用量", viewHint: "读取归档仓库并在本机保存一份副本。首次同步会下载全部历史，可能要几分钟。",
      repo: "归档仓库（owner/name，私有）", name: "本机名称（可选）", namePh: "默认用 novadesk 里的电脑名",
      tz: "统计按哪个时区划分日期", lang: "语言", langAuto: "跟随 novadesk",
      token: "GitHub 令牌", tokenPh: "粘贴令牌；已保存的不显示，留空表示不改", tokenHint: "需要能读写归档仓库的令牌：GitHub → Settings → Developer settings → Fine-grained tokens，仓库选这个归档仓库，Contents 权限设为 Read and write。令牌只保存在本机插件的数据目录（credentials.json），不会留在 novadesk 的选项里。", errToken: "这不像 GitHub 令牌（应是一串 20 位以上、不含空格的字符）。", tokenSaving: "令牌已交给插件，正在保存…", homeToken: "本机还没在这里填过 GitHub 令牌，没有它就没法和仓库同步。点「⚙ 设置」粘贴令牌。", tokenOk: "令牌已用文件配好，不再提示",
      save: "保存", cancel: "取消",
      reporter: "角色：上传端。本机只上传，统计在别的电脑上看。", aggregator: "角色：汇总端。本机显示统计，不上传。",
      both: "角色：两者都是。本机上传并显示统计。", none: "至少选一项。",
      errNone: "两项至少选一项。", errRepo: "仓库格式是 owner/name，例如 my-org/usage-archive。",
      errNeedRepo: "上传需要填归档仓库。", errTz: "不认识的时区：", errSave: "保存失败：",
      saved: "已保存，正在用新设置启动插件…", noAnswer: "novadesk 没有响应保存。请在 novadesk 左侧「扩展 → 插件 → 已安装」里选「Fleet Usage History」，在「选项」里修改。", down: "多机长期用量服务没有响应（127.0.0.1:{port}）。请确认插件已开启，然后刷新。"
    },
    "zh-TW": {
      opening: "正在開啟多機長期用量…", h1: "設定多機長期用量",
      homeH1: "多機長期用量", homeRole: "本機是上傳端：把本機用量上傳到歸檔儲存庫，統計在別的電腦上看。",
      toDetails: "查看詳情", toSetup: "⚙ 設定", homeInfo: "儲存庫 {repo} · 本機名稱 {name}", nameAuto: "（novadesk 裡的電腦名稱）",
      intro: "選擇本機的用途。之後隨時可以從外掛頁面上的「設定」回到這裡。", legend: "本機",
      up: "把本機用量上傳到歸檔儲存庫", upHint: "保留超過 novadesk 90 天的呼叫記錄，供顯示統計的電腦查看。",
      view: "在本機查看全部電腦的用量", viewHint: "讀取歸檔儲存庫並在本機保存一份副本。首次同步會下載全部歷史，可能要幾分鐘。",
      repo: "歸檔儲存庫（owner/name，私有）", name: "本機名稱（選填）", namePh: "預設用 novadesk 裡的電腦名稱",
      tz: "統計按哪個時區劃分日期", lang: "語言", langAuto: "跟隨 novadesk",
      token: "GitHub 權杖", tokenPh: "貼上權杖；已儲存的不顯示，留空表示不改", tokenHint: "需要能讀寫歸檔儲存庫的權杖：GitHub → Settings → Developer settings → Fine-grained tokens，儲存庫選這個歸檔儲存庫，Contents 權限設為 Read and write。權杖只保存在本機外掛的資料目錄（credentials.json），不會留在 novadesk 的選項裡。", errToken: "這不像 GitHub 權杖（應是一串 20 位以上、不含空格的字元）。", tokenSaving: "權杖已交給外掛，正在儲存…", homeToken: "本機還沒在這裡填過 GitHub 權杖，沒有它就無法和儲存庫同步。點「⚙ 設定」貼上權杖。", tokenOk: "權杖已用檔案設定好，不再提示",
      save: "儲存", cancel: "取消",
      reporter: "角色：上傳端。本機只上傳，統計在別的電腦上看。", aggregator: "角色：彙總端。本機顯示統計，不上傳。",
      both: "角色：兩者都是。本機上傳並顯示統計。", none: "至少選一項。",
      errNone: "兩項至少選一項。", errRepo: "儲存庫格式是 owner/name，例如 my-org/usage-archive。",
      errNeedRepo: "上傳需要填歸檔儲存庫。", errTz: "不認識的時區：", errSave: "儲存失敗：",
      saved: "已儲存，正在用新設定啟動外掛…", noAnswer: "novadesk 沒有回應儲存。請在 novadesk 左側「擴充 → 外掛 → 已安裝」裡選「Fleet Usage History」，在「選項」裡修改。", down: "多機長期用量服務沒有回應（127.0.0.1:{port}）。請確認外掛已開啟，然後重新整理。"
    },
    en: {
      opening: "Opening Fleet Usage History…",
      homeInfo: "Repo {repo} · machine name {name}", nameAuto: "(novadesk's computer name)",
      reporter: "Role: reporter. This machine uploads; the dashboard is on another machine.",
      aggregator: "Role: aggregator. This machine shows the dashboard and uploads nothing.",
      both: "Role: both. This machine uploads and shows the dashboard.", none: "Pick at least one.",
      errNone: "Pick at least one of the two.", errRepo: "The repo is owner/name, e.g. my-org/usage-archive.",
      errNeedRepo: "Uploading needs the archive repo.", errTz: "Unknown time zone: ", errSave: "Could not save: ",
      saved: "Saved. Starting the plugin with the new settings…", noAnswer: "novadesk did not answer the save. Change the options in novadesk: Extensions → Plugins → Installed → Fleet Usage History → Options.",
      down: "The Fleet Usage History service is not answering on 127.0.0.1:{port}. Check that the plugin is on, then reload.",
      errToken: "That doesn't look like a GitHub token (one word of 20 or more characters, no spaces).", tokenSaving: "Token handed to the plugin, saving…"
    }
  };
  var lang = "en";
  function applyLang() {
    lang = pickLang(opts.language) || novadeskLang || "en";
    document.documentElement.lang = lang;
    var d = STR[lang];
    if (lang === "en" || !d) return; // the HTML is English
    var els = document.querySelectorAll("[data-t]");
    for (var i = 0; i < els.length; i++) { var v = d[els[i].getAttribute("data-t")]; if (v) els[i].textContent = v; }
    var ph = document.querySelectorAll("[data-tp]");
    for (var j = 0; j < ph.length; j++) { var w = d[ph[j].getAttribute("data-tp")]; if (w) ph[j].placeholder = w; }
  }
  function tr(k) { return (STR[lang] && STR[lang][k]) || STR.en[k] || k; }
  applyLang();
  $("status").setAttribute("aria-label", tr("opening"));
  // The status area shows novadesk's bird hopping over skeleton bars while waiting;
  // a message replaces the bird when something needs reading (bird stays if busy).
  function say(text, busy) {
    $("msg").textContent = text;
    $("status").classList.toggle("quiet", !busy);
  }

  function launch() {
    var theme = ready && typeof ready.dark === "boolean" ? (ready.dark ? "dark" : "light") : "";
    var port = Number(opts && opts.port);
    if (!(port >= 1024 && port <= 65535 && Math.floor(port) === port)) port = DEFAULT_PORT;
    var svc = "";
    try {
      var s = mg && mg.service;
      if (typeof s === "string" && /^https?:\/\//i.test(s)) svc = s;
    } catch (e) {}
    var target = svc || ("http://127.0.0.1:" + port + "/");
    var add = function (k, v) { target += (target.indexOf("?") >= 0 ? "&" : "?") + k + "=" + encodeURIComponent(v); };
    if (theme) add("theme", theme);
    if (novadeskLang) add("lang", novadeskLang);
    // Hand the window's colour tokens over so the page matches novadesk exactly.
    try {
      var tk = [], toks = (ready && ready.tokens) || {};
      for (var k in toks) {
        var v = String(toks[k]).trim().toLowerCase();
        if (/^[a-z-]{1,20}$/.test(k) && /^#[0-9a-f]{3,8}$/.test(v)) tk.push(k + ":" + v.slice(1));
      }
      if (tk.length) add("tk", tk.join(","));
    } catch (e) {}
    // Where this launcher is, for the dashboard's Settings link back to the setup screen.
    try {
      var here = new URL(location.href);
      here.search = ""; here.hash = "";
      // The desktop app serves pages from its own scheme (wails://), so only unsafe schemes are refused.
      if (!/^(?:javascript|data|blob|file|about|vbscript):$/i.test(here.protocol)) add("back", here.href);
    } catch (e) {}
    $("setup").hidden = true;
    $("home").hidden = true;
    $("status").hidden = false;
    setTimeout(function () {
      say(tr("down").replace("{port}", port), false);
    }, 6000);
    location.replace(target);
  }

  var TOKEN_HOLD_MS = 6000;
  // Save options; don't wait forever if novadesk never answers.
  async function setOpts(next) {
    var saved = await Promise.race([mg.options.set(next), new Promise(function (_, no) {
      setTimeout(function () { no(new Error("timeout")); }, 10000);
    })]);
    opts = saved && typeof saved === "object" ? saved : next;
    return opts;
  }
  // Save the options again with the token field emptied (the plugin has it in credentials.json).
  async function dropToken() {
    var next = {};
    for (var k in opts) next[k] = opts[k];
    next.githubToken = "";
    next.tokenSet = true;
    try { await setOpts(next); } catch (e) {}
  }
  function needToken() { return !!opts.repo && !opts.tokenSet; }

  function roleOf(up, view) { return up && view ? "both" : up ? "reporter" : view ? "aggregator" : ""; }

  function showSetup() {
    var f = $("setup");
    var role = opts.role || "reporter";
    $("upload").checked = role === "reporter" || role === "both";
    $("view").checked = role === "aggregator" || role === "both";
    $("repo").value = opts.repo || "";
    $("deviceName").value = opts.deviceName || "";
    var tz = opts.timeZone || "";
    if (!tz) { try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ""; } catch (e) {} }
    $("timeZone").value = tz;
    $("cancel").hidden = !opts.setupDone;
    $("language").value = pickLang(opts.language) || "";
    $("githubToken").value = "";
    var sync = function () { $("role").textContent = tr(roleOf($("upload").checked, $("view").checked) || "none"); };
    $("upload").onchange = sync; $("view").onchange = sync; sync();
    $("cancel").onclick = showHome;
    // No form submission: novadesk sandboxes this page without allow-forms, and Chromium
    // (novadesk for Windows uses WebView2) then drops the submit before any "submit" event
    // fires, so Save did nothing there. Save is a plain button; Enter in a field saves too.
    var save = async function () {
      if ($("save").disabled) return;
      var err = $("err");
      err.textContent = "";
      var newRole = roleOf($("upload").checked, $("view").checked);
      var repo = $("repo").value.trim();
      var name = $("deviceName").value.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 64);
      var tzv = $("timeZone").value.trim();
      if (!newRole) { err.textContent = tr("errNone"); return; }
      if (repo && !REPO_RE.test(repo)) { err.textContent = tr("errRepo"); return; }
      if (!repo && $("upload").checked) { err.textContent = tr("errNeedRepo"); return; }
      if (tzv) { try { new Intl.DateTimeFormat("en-US", { timeZone: tzv }); } catch (e) { err.textContent = tr("errTz") + tzv; return; } }
      var tok = $("githubToken").value.trim();
      if (tok && !TOKEN_RE.test(tok)) { err.textContent = tr("errToken"); return; }
      var next = {};
      for (var k in opts) next[k] = opts[k];
      next.role = newRole; next.repo = repo; next.deviceName = name; next.timeZone = tzv; next.setupDone = true; next.language = $("language").value;
      // The page can reach the plugin only through its options: the token rides in once,
      // the plugin moves it into credentials.json as it starts, and the options are saved
      // again without it (setOpts below), so it doesn't stay in novadesk's options.
      next.githubToken = tok;
      if (tok) next.tokenSet = true;
      $("save").disabled = true;
      try {
        // Don't wait forever if novadesk never answers.
        await setOpts(next);
        if (tok) {
          $("githubToken").value = "";
          say(tr("tokenSaving"), true);
          f.hidden = true;
          $("status").hidden = false;
          // novadesk restarts the plugin with the token; then take it back out of the options.
          await new Promise(function (ok) { setTimeout(ok, TOKEN_HOLD_MS); });
          await dropToken();
        }
      } catch (e) {
        $("save").disabled = false;
        err.textContent = e && e.message === "timeout" ? tr("noAnswer") : tr("errSave") + ((e && e.message) || e);
        return;
      }
      // novadesk restarts the plugin with the new options; give its service a moment.
      say(tr("saved"), true);
      f.hidden = true;
      $("status").hidden = false;
      setTimeout(showHome, opts.role === "reporter" ? 0 : 3000);
    };
    $("save").onclick = save;
    f.onsubmit = function (ev) { ev.preventDefault(); save(); };
    f.onkeydown = function (ev) {
      if (ev.key === "Enter" && ev.target && ev.target.tagName === "INPUT") { ev.preventDefault(); save(); }
    };
    $("status").hidden = true;
    $("home").hidden = true;
    f.hidden = false;
  }

  // A reporter has no dashboard of its own to look at, so its launcher stops on a home
  // screen: "View details" opens the upload page, "Settings" the setup screen. This is
  // also the way into Settings where the dashboard can't link back here (novadesk for Windows).
  function showHome() {
    // Also stop here while no token was ever given on this screen: the dashboard can't link
    // back to Settings in novadesk for Windows, so this is where a new user finds the way.
    if (!(canSet && ((opts.role || "reporter") === "reporter" || needToken()))) { launch(); return; }
    $("setup").hidden = true;
    $("status").hidden = true;
    $("homeInfo").textContent = tr("homeInfo").replace("{repo}", opts.repo || "—").replace("{name}", opts.deviceName || tr("nameAuto"));
    $("toDetails").onclick = launch;
    $("toSetup").onclick = showSetup;
    $("homeToken").hidden = !needToken();
    $("tokenOk").onclick = async function () {
      $("tokenOk").disabled = true;
      var next = {};
      for (var k in opts) next[k] = opts[k];
      next.tokenSet = true;
      try { await setOpts(next); } catch (e) {}
      $("tokenOk").disabled = false;
      showHome();
    };
    $("home").hidden = false;
  }

  var asked = /(?:^|[?&])setup=1(?:&|$)/.test(location.search);
  var canSet = !!(mg && mg.options && mg.options.set);
  // A token typed into novadesk's own Options JSON: the plugin already took it when it started.
  if (canSet && opts.githubToken) { try { await dropToken(); } catch (e) {} }
  if (canSet && (asked || (!opts.setupDone && !opts.repo))) showSetup();
  else showHome();
})();
