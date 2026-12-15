// Quick target config and Markdown copy button inside NovaDesk's Usage overview page.
// Saves non-secret fields to NovaDesk's plugin options (plugins.json).
(async () => {
  const $ = (id) => document.getElementById(id);
  const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
  let lang = "zh";
  let currentOpts = {};
  let msgTimer = null;

  const T = {
    zh: { save: "保存", copy: "复制 MD", saved: "已保存", badRepo: "格式应为 owner/repo", copied: "已复制" },
    en: { save: "Save", copy: "Copy MD", saved: "Saved", badRepo: "Use owner/repo", copied: "Copied" },
  };

  function showMsg(text) {
    const el = $("msg");
    el.textContent = text;
    el.hidden = false;
    clearTimeout(msgTimer);
    msgTimer = setTimeout(() => {
      el.hidden = true;
    }, 2800);
  }

  function applyLang(raw) {
    lang = String(raw || "zh").toLowerCase().startsWith("en") ? "en" : "zh";
    $("btnSave").textContent = T[lang].save;
    $("btnCopy").textContent = T[lang].copy;
  }

  function buildSnippet(repo, branch, dir) {
    const cleanRepo = String(repo || "").trim();
    if (!cleanRepo || !REPO_RE.test(cleanRepo)) return "";
    const cleanBranch = String(branch || "novadesk-heatmap").trim() || "novadesk-heatmap";
    const cleanDir = String(dir || "").trim().replace(/^\/+|\/+$/g, "");
    const prefix = cleanDir ? `${cleanDir.split("/").map(encodeURIComponent).join("/")}/` : "";
    const encBranch = cleanBranch.split("/").map(encodeURIComponent).join("/");
    const base = `https://raw.githubusercontent.com/${cleanRepo}/${encBranch}/${prefix}`;
    return [
      `<p align="center">`,
      `  <picture>`,
      `    <source media="(prefers-color-scheme: dark)" srcset="${base}heatmap-dark.svg">`,
      `    <source media="(prefers-color-scheme: light)" srcset="${base}heatmap-light.svg">`,
      `    <img alt="NovaDesk token usage heatmap" src="${base}heatmap-dark.svg" width="98%">`,
      `  </picture>`,
      `</p>`,
    ].join("\n");
  }

  function syncCopyButton() {
    const snip = buildSnippet($("inRepo").value, $("inBranch").value, currentOpts.dir);
    $("btnCopy").hidden = !snip;
    if (!snip) $("snippet").hidden = true;
  }

  await novadesk.ready;
  applyLang(novadesk.theme?.lang);
  novadesk.onTheme?.((th) => applyLang(th?.lang));

  try {
    currentOpts = (await novadesk.options.get()) || {};
  } catch {
    currentOpts = {};
  }

  $("inRepo").value = currentOpts.repo || "";
  $("inBranch").value = currentOpts.branch || "novadesk-heatmap";
  $("inPreset").value = currentOpts.preset === "novadesk" ? "novadesk" : "bento";
  syncCopyButton();

  $("inRepo").addEventListener("input", syncCopyButton);
  $("inBranch").addEventListener("input", syncCopyButton);

  $("btnSave").onclick = async () => {
    const repo = $("inRepo").value.trim();
    const branch = $("inBranch").value.trim() || "novadesk-heatmap";
    const preset = $("inPreset").value === "novadesk" ? "novadesk" : "bento";
    if (repo && !REPO_RE.test(repo)) {
      showMsg(T[lang].badRepo);
      return;
    }
    $("btnSave").disabled = true;
    try {
      const next = { ...currentOpts, repo, branch, preset };
      currentOpts = (await novadesk.options.set(next)) || next;
      syncCopyButton();
      showMsg(T[lang].saved);
    } catch (err) {
      showMsg(err instanceof Error ? err.message : String(err));
    } finally {
      $("btnSave").disabled = false;
    }
  };

  $("btnCopy").onclick = async () => {
    const text = buildSnippet($("inRepo").value, $("inBranch").value, currentOpts.dir);
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      showMsg(T[lang].copied);
    } catch {
      try {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.append(ta);
        ta.select();
        document.execCommand("copy");
        ta.remove();
        showMsg(T[lang].copied);
      } catch {
        // Fallback: reveal code box only when clipboard APIs are blocked
        $("snippet").textContent = text;
        $("snippet").hidden = false;
      }
    }
  };
})();
