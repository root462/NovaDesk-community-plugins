// 由 index.src.html + style.css 生成 index.html：把样式内嵌进页面。
// 插件页资源偶发取不到时，外链样式会让整页失去样式；内嵌后至少版式还在。
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const page = join(here, "..", "page");
const css = readFileSync(join(page, "style.css"), "utf8").trimEnd();
const tpl = readFileSync(join(page, "index.src.html"), "utf8");

const MARK = "/*INLINE_CSS*/";
const count = tpl.split(MARK).length - 1;
if (count === 0) throw new Error("index.src.html 缺少 /*INLINE_CSS*/ 标记");
if (count > 1) {
  throw new Error(`index.src.html 里有 ${count} 个 /*INLINE_CSS*/ 标记，只能有一个`);
}

const out = tpl.split(MARK).join(css);
if (out.includes(MARK)) throw new Error("替换后仍残留 /*INLINE_CSS*/ 标记");
writeFileSync(join(page, "index.html"), out, "utf8");
console.log(`page/index.html 已生成：内嵌样式 ${css.length} 字节`);
