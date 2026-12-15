#!/usr/bin/env node
import { parseArgs } from "node:util";
import { runBatch } from "../lib/importer.mjs";

const showHelp = () => {
  console.log(`GPT 生图号池 (novadesk-gpt-pool) 命令行批量导入工具

用法：
  npx novadesk-gpt-pool --file accounts.txt --dry-run
  npx novadesk-gpt-pool --file accounts.txt --i-own-these-accounts --mode pool
  node bin/import.mjs --dry-run accounts.txt
  node bin/import.mjs --file accounts.txt --i-own-these-accounts

可选：
  --file <path>                        指定账号 TXT 文件路径（也可作为位置参数传入）
  --proxy http://127.0.0.1:7890        指定可信的 HTTP(S) 代理
  --dry-run                            只检查 TXT 格式（不登录）
  --skip-invalid                       跳过格式错误行，仅导入有效账号
  --mode pool                          仅支持独立 HTTP Token 号池（默认）
  --i-own-these-accounts               确认账号归属/管理权
  --help, -h                           查看帮助

TXT 格式：邮箱----密码----Base32 TOTP密钥[----邮箱链接/Token][----RefreshToken]；没有 2FA 可仅填邮箱----密码。
注：本工具采用独立后台 HTTP 密码 + TOTP 协议授权，不打开登录浏览器；如遇额外风控验证建议在插件内使用「网页一键登录」。
`);
};

let parsedArgs;
try {
  parsedArgs = parseArgs({
    args: process.argv.slice(2),
    strict: false,
    allowPositionals: true,
    options: {
      file: { type: "string", short: "f" },
      proxy: { type: "string" },
      mode: { type: "string" },
      "dry-run": { type: "boolean", default: false },
      "skip-invalid": { type: "boolean", default: false },
      "i-own-these-accounts": { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
  });
} catch (err) {
  console.error(String(err?.message || "命令行参数无效"));
  showHelp();
  process.exit(2);
}

const { values, positionals } = parsedArgs;
if (values.help) { showHelp(); process.exit(0); }
const file = (typeof values.file === "string" && values.file.trim()) || positionals[0] || "";
if (!file) { showHelp(); process.exitCode = 2; }
else {
  try {
    const dryRun = Boolean(values["dry-run"]);
    const result = await runBatch({
      file,
      mode: typeof values.mode === "string" && values.mode ? values.mode : "pool",
      proxy: typeof values.proxy === "string" ? values.proxy : "",
      skipInvalid: Boolean(values["skip-invalid"]),
      dryRun,
      consent: Boolean(values["i-own-these-accounts"]),
      onProgress: ({ state, email, line, reason }) => {
        console.log(`第 ${line} 行 ${email}: ${state}${reason ? " (" + reason + ")" : ""}`);
      },
    });
    if (dryRun) {
      for (const item of result.ready) console.log(`第 ${item.line} 行 ${item.email} · ${item.has2FA ? "TOTP" : "无 TOTP"}`);
      for (const err of result.invalid) console.log(`第 ${err.line} 行：${err.reason}`);
      console.log(`有效 ${result.total}，重复 ${result.duplicates}，错误 ${result.invalid.length}`);
      if (result.invalid.length) process.exitCode = 2;
    } else {
      console.log(`模式: ${result.mode}; 成功: ${result.added}/${result.total}; 复用有效 Token: ${result.reused}; 失败: ${result.failed.length}，重复: ${result.duplicates}`);
      if (result.failed.length) process.exitCode = 1;
    }
  } catch (err) {
    console.error(String(err?.message || "导入失败"));
    process.exitCode = 2;
  }
}
