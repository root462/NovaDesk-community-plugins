#!/usr/bin/env node
// SPDX-FileCopyrightText: 2026 novadesk-doubao-egg contributors
// SPDX-License-Identifier: AGPL-3.0-only
// scripts/migrate-keys.mjs —— 旧 sk-dw- Key 前缀迁移到 sk-de-
//
// 用法：
//   node scripts/migrate-keys.mjs --data-dir "/path/to/data" --dry-run
//   node scripts/migrate-keys.mjs --data-dir "/path/to/data"
//
// 幂等：已迁移的 Key 不会重复处理。
// 只改 Key 明文与 hash 的前缀标识，不动加密库的 FORMAT 常量（AAD 绑定值）。

import { readFile, writeFile, rename } from "node:fs/promises";
import { createHash } from "node:crypto";
import { join, resolve } from "node:path";
import { existsSync } from "node:fs";

const OLD_PREFIX = "sk-dw-";
const NEW_PREFIX = "sk-de-";

function parseArgs(argv) {
  const out = { dataDir: "", dryRun: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--dry-run") out.dryRun = true;
    else if (a === "--data-dir") out.dataDir = argv[++i] ?? "";
    else if (a.startsWith("--data-dir=")) out.dataDir = a.slice("--data-dir=".length);
  }
  return out;
}

const digest = (v) => createHash("sha256").update(v).digest("hex");

async function main() {
  const { dataDir, dryRun } = parseArgs(process.argv.slice(2));
  if (!dataDir) {
    console.error("用法：node scripts/migrate-keys.mjs --data-dir \"/path/to/data\" [--dry-run]");
    process.exit(2);
  }
  const dir = resolve(dataDir);
  const vault = join(dir, "vault.json");
  if (!existsSync(vault)) {
    console.error(`找不到加密库：${vault}`);
    process.exit(1);
  }

  const raw = JSON.parse(await readFile(vault, "utf8"));
  const keys = raw?.payload?.keys ?? raw?.keys ?? null;
  if (!Array.isArray(keys)) {
    console.error("加密库结构异常：找不到 keys 数组。本脚本只处理明文库；加密库请用插件面板导出后迁移。");
    process.exit(1);
  }

  const changes = [];
  for (const k of keys) {
    if (typeof k?.key === "string" && k.key.startsWith(OLD_PREFIX)) {
      const next = NEW_PREFIX + k.key.slice(OLD_PREFIX.length);
      changes.push({ id: k.id, name: k.name, from: k.key.slice(0, 8) + "…", to: next.slice(0, 8) + "…" });
      if (!dryRun) {
        k.key = next;
        k.hash = digest(next);
      }
    }
  }

  if (!changes.length) {
    console.log("没有需要迁移的 Key（已是 sk-de- 或库内无明文 Key）。");
    return;
  }

  console.log(`${dryRun ? "[dry-run] " : ""}待迁移 ${changes.length} 把 Key：`);
  for (const c of changes) console.log(`  ${c.id}  ${c.name}  ${c.from} -> ${c.to}`);

  if (dryRun) {
    console.log("\n[dry-run] 未写入。去掉 --dry-run 执行实际迁移。");
    return;
  }

  const tmp = vault + ".tmp";
  await writeFile(tmp, JSON.stringify(raw, null, 2), "utf8");
  await rename(tmp, vault);
  console.log(`\n已写入：${vault}`);
  console.log("提示：若库是 AES-GCM 加密的，请改用插件面板导出/导入完成迁移。");
}

main().catch((e) => {
  console.error(e?.stack ?? e);
  process.exit(1);
});