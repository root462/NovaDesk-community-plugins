// 把仓库 src/ 中被插件复用的纯模块复制到 plugin/lib/。
// 插件必须自包含（worktree 可能被删），复制是对外发布的副本；
// test/plugin-sync.test.mjs 会校验两边逐字节一致，避免实现漂移。

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const SYNCED_MODULES = [
  'gateway.mjs',
  'trace.mjs',
  'rates.mjs',
  'metrics.mjs',
  'collect.mjs',
  'settings.mjs',
];

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const from = path.join(root, 'src');
const to = path.join(root, 'plugin', 'lib');

export function syncPluginLib({ check = false } = {}) {
  const drifted = [];
  if (!check) fs.mkdirSync(to, { recursive: true });
  for (const name of SYNCED_MODULES) {
    const source = fs.readFileSync(path.join(from, name), 'utf8');
    const target = path.join(to, name);
    if (check) {
      const copy = fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : null;
      if (copy !== source) drifted.push(name);
      continue;
    }
    fs.writeFileSync(target, source, 'utf8');
  }
  return drifted;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const check = process.argv.includes('--check');
  const drifted = syncPluginLib({ check });
  if (check) {
    if (drifted.length) {
      console.error(`plugin/lib 与 src 不一致: ${drifted.join(', ')}`);
      process.exit(1);
    }
    console.log('plugin/lib 与 src 一致');
  } else {
    console.log(`已同步 ${SYNCED_MODULES.length} 个模块到 plugin/lib`);
  }
}
