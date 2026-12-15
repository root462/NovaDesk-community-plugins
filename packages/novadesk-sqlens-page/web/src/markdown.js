/**
 * Markdown 渲染与代码块增强。
 *
 * marked 负责解析，DOMPurify 负责消毒；渲染完成后再把 pre/code 包装成
 * 带「插入编辑器」「运行」按钮的代码卡片，避免把交互写入原始 HTML。
 */

import { marked } from "marked";
import DOMPurify from "dompurify";
import { t } from "./locale.js";

marked.setOptions({
  gfm: true,
  breaks: false,
});

const SQL_LANGUAGES = new Set(["sql", "mysql", "postgresql", "postgres", "sqlite", "mssql", "tsql", "plsql", "clickhouse"]);

/** 判断代码块是否应提供直接运行入口。 */
function isSql(language, code) {
  if (SQL_LANGUAGES.has(String(language || "").toLowerCase())) { return true; }
  return /^\s*(select|with|insert|update|delete|create|alter|drop|show|describe|explain)\b/i.test(code);
}

/** 渲染 Markdown 为已消毒的 HTML。 */
export function renderMarkdown(text) {
  const html = marked.parse(String(text || ""));
  return DOMPurify.sanitize(html, {
    ADD_ATTR: ["target", "rel"],
  });
}

/** 把外部链接限制为新窗口打开，并补上安全属性。 */
function hardenLinks(root) {
  for (const link of root.querySelectorAll("a[href]")) {
    link.target = "_blank";
    link.rel = "noreferrer noopener";
  }
}

/**
 * 增强渲染后的 Markdown 容器。
 *
 * 每个代码块变成代码卡片；SQL 代码块额外提供运行按钮。按钮通过
 * data-code 携带原文，点击事件由主应用统一委托处理。
 *
 * @param {HTMLElement} root
 */
export function enhanceMarkdown(root) {
  if (!root) { return; }
  hardenLinks(root);
  for (const pre of root.querySelectorAll("pre")) {
    if (pre.closest(".code-card")) { continue; }
    const code = pre.querySelector("code");
    if (!code) { continue; }
    const className = code.className || "";
    const match = /language-([\w+-]+)/.exec(className);
    const language = match ? match[1] : "";
    const text = code.textContent || "";
    const card = document.createElement("div");
    card.className = "code-card";

    const head = document.createElement("div");
    head.className = "code-card-head";
    const label = document.createElement("span");
    label.textContent = language || "code";
    head.appendChild(label);
    const spacer = document.createElement("span");
    spacer.className = "pane-spacer";
    head.appendChild(spacer);

    const insert = document.createElement("button");
    insert.type = "button";
    insert.className = "code-act";
    insert.dataset.action = "insert-code";
    insert.dataset.code = text;
    insert.innerHTML = `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M7 5.5L3.5 9 7 12.5M13 5.5L16.5 9 13 12.5"/></svg>${t("插入编辑器")}`;
    head.appendChild(insert);

    if (isSql(language, text)) {
      const run = document.createElement("button");
      run.type = "button";
      run.className = "code-act";
      run.dataset.action = "run-code";
      run.dataset.code = text;
      run.innerHTML = `<svg viewBox="0 0 20 20" fill="currentColor"><path d="M6.4 4.6a1 1 0 0 1 1.5-.87l7 5.4a1 1 0 0 1 0 1.74l-7 5.4a1 1 0 0 1-1.5-.87V4.6z"/></svg>${t("运行")}`;
      head.appendChild(run);
    }

    pre.parentNode.insertBefore(card, pre);
    card.appendChild(head);
    card.appendChild(pre);
  }
}

/**
 * 渲染并增强 Markdown，返回 HTML 字符串。
 *
 * 先挂到临时容器里做代码卡片增强，再把结果序列化，便于一次性插入页面。
 */
export function renderMarkdownHtml(text) {
  const holder = document.createElement("div");
  holder.innerHTML = renderMarkdown(text);
  enhanceMarkdown(holder);
  return holder.innerHTML;
}
