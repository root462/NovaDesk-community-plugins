import { execFileSync } from "node:child_process";
import fs from "node:fs";

let seenBinary = null;

export const FIX_MARK = "agy-sessions";

export function whichNovaDesk() {
  try {
    return execFileSync("which", ["novadesk"], { encoding: "utf8" }).trim();
  } catch {
    return "";
  }
}

export function fileContains(file, needle) {
  const want = Buffer.from(needle);
  const fd = fs.openSync(file, "r");
  const buf = Buffer.alloc(1024 * 256);
  let prev = Buffer.alloc(0);
  try {
    while (true) {
      const n = fs.readSync(fd, buf, 0, buf.length, null);
      if (n <= 0) return false;
      const chunk = n === buf.length ? buf : buf.subarray(0, n);
      const hay = prev.length ? Buffer.concat([prev, chunk]) : chunk;
      if (hay.includes(want)) return true;
      const keep = Math.min(want.length - 1, hay.length);
      prev = Buffer.from(hay.subarray(hay.length - keep));
    }
  } finally {
    fs.closeSync(fd);
  }
}

// 当前发行包的读取器没有 agy-sessions 这个字符串。二进制里出现它，就当作官方读取路径已经覆盖新目录。
export function detectOfficialFix(env = process.env) {
  const bin = env.NOVADESK_BIN || whichNovaDesk();
  if (!bin || !fs.existsSync(bin)) return { covered: false, bin: bin || "", missing: true };
  let file = bin;
  try {
    file = fs.realpathSync(bin);
  } catch {
    file = bin;
  }
  let st;
  try {
    st = fs.statSync(file);
  } catch {
    return { covered: false, bin: file, missing: true };
  }
  if (seenBinary && seenBinary.file === file && seenBinary.mtimeMs === st.mtimeMs && seenBinary.size === st.size) {
    return seenBinary.result;
  }
  const covered = fileContains(file, FIX_MARK);
  const result = { covered, bin: file, missing: false };
  seenBinary = { file, mtimeMs: st.mtimeMs, size: st.size, result };
  return result;
}

export function officialFixMessage(found) {
  return [
    `停止提交：NovaDesk 可执行文件 ${found.bin} 已包含 ${FIX_MARK}，内置读取路径已经覆盖 Orca 的新目录（例如 #9420）。`,
    "这一轮没有修改 usage.jsonl。",
    "已经写入的 reported 行不会自动删除。官方再从文件读同一批步骤时，会和这些行各计一次。",
    "请先退出 NovaDesk，运行 node --experimental-sqlite index.js --purge 删掉本插件写入的行，再启动 NovaDesk，让它自己从文件计。",
  ].join("");
}
