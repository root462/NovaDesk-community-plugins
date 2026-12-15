import { createSettingsPage } from "./app.mjs";

if (typeof globalThis.novadesk === "object") {
  createSettingsPage(document, globalThis.novadesk).catch(() => {
    document.getElementById("app").textContent = "配置页面加载失败，请在 NovaDesk 中重新打开此页。";
  });
} else {
  document.getElementById("app").textContent = "请在 NovaDesk 的插件页面中打开自动压缩设置。";
}
