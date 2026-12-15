/* novadesk-dashboard · demo/assemble-preview.mjs
   从 page/index.html 生成两份预览产物，避免页面标记双份维护：
   1) node demo/assemble-preview.mjs demo            → 覆盖 demo/demo.html（双击可开，引用 mock-bridge.js 与 ../page/*）
   2) node demo/assemble-preview.mjs fragment <out>  → 根作用域 HTML 片段（ZCode Gen UI 内联渲染用） */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const page = (f) => readFileSync(join(here, '..', 'page', f), 'utf8');
const ROOT = 'novadesk-dash-preview';
const mode = process.argv[2] || 'fragment';

/* ---------- CSS 作用域化（仅片段模式需要） ---------- */
function scopedCss() {
  let css = page('style.css');
  css = css.replaceAll(':root {', `#${ROOT} {`);
  css = css.replace('* { box-sizing: border-box; }', `#${ROOT}, #${ROOT} * { box-sizing: border-box; }`);
  css = css.replace(/^body \{/m, `#${ROOT} {`);
  return css;
}

/* ---------- 页面标记：来自 index.html；demo 模式追加悬浮按钮与徽标，片段模式注入头部控件 ---------- */
function bodyMarkup(target) {
  const indexHtml = page('index.html');
  let body = indexHtml.match(/<body>([\s\S]*?)\s*<script/i)[1];
  if (target === 'fragment') {
    body = body.replace(
      '<div class="seg" id="period-seg" role="tablist"></div>',
      '<div class="seg" id="period-seg" role="tablist"></div>\n        ' +
        '<button id="demo-theme" class="icon-btn" type="button" title="切换明暗主题">🌓</button>'
    );
    body = body.replace(
      '<span class="page-sub" data-i18n="subtitle">NovaDesk 用量总览</span>',
      '<span class="page-sub" data-i18n="subtitle">NovaDesk 用量总览</span>\n        ' +
        '<span class="pill">MOCK 数据 · 实例预览</span>'
    );
  } else {
    body = body.replace(
      '<footer class="page-foot"',
      '<button id="demo-theme" class="demo-fab" type="button">🌓 切换明暗主题</button>\n' +
        '  <span class="demo-badge">MOCK DATA · 实例预览</span>\n\n  <footer class="page-foot"'
    );
  }
  return body;
}

const DEMO_EXTRA_CSS = `
    /* 仅 demo 使用的装饰 */
    body { padding-bottom: 84px; }
    .demo-fab {
      position: fixed;
      right: 18px;
      bottom: 18px;
      border: 1px solid var(--border);
      background: var(--surface);
      color: var(--fg);
      font: inherit;
      font-size: 12.5px;
      padding: 8px 14px;
      border-radius: 999px;
      cursor: pointer;
      box-shadow: 0 4px 14px rgba(0, 0, 0, .12);
    }
    .demo-badge {
      position: fixed;
      left: 18px;
      bottom: 18px;
      font-size: 11px;
      letter-spacing: .4px;
      color: var(--muted);
      border: 1px dashed var(--border);
      border-radius: 999px;
      padding: 5px 12px;
      background: var(--surface);
      user-select: none;
    }
`;

if (mode === 'demo') {
  const html =
    '<!doctype html>\n<!-- 由 demo/assemble-preview.mjs 生成，勿手改；改 page/index.html 后重新运行生成命令。 -->\n' +
    '<html lang="zh" data-theme="light">\n<head>\n  <meta charset="utf-8">\n' +
    '  <meta name="viewport" content="width=device-width, initial-scale=1">\n' +
    '  <title>novadesk-dashboard · Demo</title>\n  <link rel="stylesheet" href="../page/style.css">\n' +
    '  <style>' + DEMO_EXTRA_CSS + '</style>\n</head>\n<body>\n' +
    bodyMarkup('demo') + '\n\n' +
    '  <script src="mock-bridge.js"></script>\n' +
    '  <script src="../page/charts.js"></script>\n' +
    '  <script src="../page/app.js"></script>\n</body>\n</html>\n';
  writeFileSync(join(here, 'demo.html'), html);
  console.log('written:', join(here, 'demo.html'), html.length, 'bytes');
} else {
  const out = process.argv[3];
  if (!out) throw new Error('fragment 模式需要输出路径');
  const scripts = [
    `window.NOVADESK_THEME_ROOT = document.getElementById('${ROOT}');`,
    readFileSync(join(here, 'mock-bridge.js'), 'utf8'),
    page('charts.js'),
    page('app.js'),
  ];
  const html =
    `<div id="${ROOT}" data-theme="light">\n` + bodyMarkup('fragment') + `\n</div>\n` +
    scripts.map((s) => '<script>\n' + s + '\n</script>').join('\n') + '\n';
  writeFileSync(out, html);
  console.log('written:', out, html.length, 'bytes');
}
