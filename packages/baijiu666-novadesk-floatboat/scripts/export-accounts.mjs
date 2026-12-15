#!/usr/bin/env node
import { writeFileSync } from "node:fs"
import { importAllFromClient } from "../src/client-import.mjs"

function parseArgs(argv) {
  const out = { dirs: [], out: "accounts.jsonl", stdout: false, help: false }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === "--out" || arg === "-o") out.out = argv[++i]
    else if (arg === "--dir" || arg === "-d") out.dirs.push(argv[++i])
    else if (arg === "--stdout") out.stdout = true
    else if (arg === "--help" || arg === "-h") out.help = true
    else if (!arg.startsWith("-")) out.dirs.push(arg)
  }
  return out
}

const args = parseArgs(process.argv.slice(2))
if (args.help) {
  console.log(`用法: node scripts/export-accounts.mjs [--out accounts.jsonl] [--dir PATH]... [--stdout]

  --out, -o   输出文件（默认 accounts.jsonl）
  --dir, -d   额外的客户端数据目录，可重复（也可用 FLOATBOAT_IMPORT_DIRS）
  --stdout    同时打印到标准输出（含 token，注意场合）
  -h, --help  帮助`)
  process.exit(0)
}

try {
  const accounts = await importAllFromClient({ dirs: args.dirs })
  if (!accounts.length) {
    console.error("没有读到账号：确认 Floatboat 客户端已登录，或用 --dir 指定数据目录。")
    process.exit(1)
  }
  const lines = accounts
    .map((a) => JSON.stringify({ access: a.access, refresh: a.refresh, apiKey: a.apiKey }))
    .join("\n")
  if (!args.stdout) {
    writeFileSync(args.out, lines + "\n", { mode: 0o600 })
    console.log(`已导出 ${accounts.length} 个账号 → ${args.out}`)
    console.log("下一步：novadesk 里打开 Floatboat →「导入账号」→ 选这个文件。")
  } else {
    process.stdout.write(lines + "\n")
  }
} catch (e) {
  console.error(`导出失败：${e?.message || e}`)
  process.exit(1)
}
