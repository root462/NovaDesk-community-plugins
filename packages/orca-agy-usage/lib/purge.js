import fs from "node:fs";
import path from "node:path";
import { whichNovaDesk } from "./fix.js";
import { stopFilePath, usageLogPath } from "./novadesk-home.js";
import { RID_PREFIX, RID_RE } from "./rid.js";

export function isOurReportedLine(line) {
  const text = Buffer.isBuffer(line) ? line.toString("utf8").trim() : String(line).trim();
  if (!text.startsWith("{")) return false;
  let row;
  try {
    row = JSON.parse(text);
  } catch {
    return false;
  }
  if (!row || typeof row !== "object" || Array.isArray(row)) return false;
  return row.source === "reported" && typeof row.rid === "string" && RID_RE.test(row.rid);
}

// 按行过滤。保留行用原始字节，不重新序列化，避免改动 NovaDesk 自己的行。
export function filterUsageLog(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input);
  const complete = [];
  let start = 0;
  for (let i = 0; i < buf.length; i++) {
    if (buf[i] === 0x0a) {
      complete.push(buf.subarray(start, i));
      start = i + 1;
    }
  }
  const trailing = start < buf.length ? buf.subarray(start) : null;
  const kept = [];
  let removed = 0;
  for (const line of complete) {
    if (isOurReportedLine(line)) removed += 1;
    else kept.push(line);
  }
  let droppedTail = false;
  if (trailing && trailing.length && isOurReportedLine(trailing)) {
    removed += 1;
    droppedTail = true;
  }
  const chunks = [];
  for (const line of kept) chunks.push(line, Buffer.from("\n"));
  if (trailing && !droppedTail) chunks.push(Buffer.from(trailing));
  return { output: chunks.length ? Buffer.concat(chunks) : Buffer.alloc(0), removed };
}

export function isStopped(env = process.env) {
  try {
    return fs.statSync(stopFilePath(env)).isFile();
  } catch {
    return false;
  }
}

export function writeStop(env = process.env, removed = 0) {
  const file = stopFilePath(env);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const body = [
    "stopped-by=purge",
    `removed=${removed}`,
    `prefix=${RID_PREFIX}`,
    `at=${new Date().toISOString()}`,
    "官方修复后不要删掉这个文件，否则插件会再次 POST，和文件扫描各计一次。",
    "",
  ].join("\n");
  fs.writeFileSync(file, body);
  return file;
}

function sameFile(a, b) {
  return a.size === b.size && a.mtimeMs === b.mtimeMs && a.ino === b.ino;
}

// 只改 usage.jsonl 里本插件的 reported 行，然后写下停止标记。文件在读写期间变长就放弃，不覆盖。
export function purgeReported(env = process.env) {
  const bin = env.NOVADESK_BIN || whichNovaDesk();
  const file = usageLogPath(env, bin);
  let removed = 0;
  const existed = fs.existsSync(file);
  if (existed) {
    const before = fs.statSync(file);
    const buf = fs.readFileSync(file);
    const afterRead = fs.statSync(file);
    if (!sameFile(before, afterRead)) {
      throw new Error("usage.jsonl 在读取时变了，没有修改。请先退出 NovaDesk 再跑 --purge。");
    }
    const filtered = filterUsageLog(buf);
    removed = filtered.removed;
    if (removed > 0) {
      const tmp = `${file}.orca-agy-purge.tmp`;
      const fd = fs.openSync(tmp, "w", 0o600);
      try {
        fs.writeSync(fd, filtered.output);
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
      const after = fs.statSync(file);
      if (!sameFile(before, after)) {
        fs.unlinkSync(tmp);
        throw new Error("usage.jsonl 在剔除过程中变了，已中止，没有改原文件。请先退出 NovaDesk 再跑 --purge。");
      }
      fs.renameSync(tmp, file);
    }
  }
  const stop = writeStop(env, removed);
  return { file, removed, stop, missing: !existed };
}
