// novadesk 的本地路径插件只认绝对路径：add/rm 传相对路径会报 no plugin，
// 这里统一解析成绝对路径再透传给 novadesk CLI。

import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const action = process.argv[2];
if (action !== 'add' && action !== 'rm') {
  console.error('用法: node scripts/plugin-cli.mjs add|rm');
  process.exit(2);
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const spec = path.join(root, 'plugin');
const result = spawnSync('novadesk', ['plugin', action, spec], { stdio: 'inherit', shell: true });
process.exit(result.status ?? 1);
