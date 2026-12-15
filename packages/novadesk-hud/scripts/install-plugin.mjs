// 把插件安装到稳定目录并注册到 NovaDesk（不绑定 worktree，worktree 消失也不影响）。
// 用法: node scripts/install-plugin.mjs [--remove]
//   NOVADESK_HUD_PLUGIN_DIR 可覆盖目标目录，默认 %LOCALAPPDATA%\novadesk-hud\plugin

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { syncPluginLib } from './sync-plugin-lib.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = path.join(root, 'plugin');
const dest = path.resolve(process.env.NOVADESK_HUD_PLUGIN_DIR || path.join(process.env.LOCALAPPDATA ?? os.tmpdir(), 'novadesk-hud', 'plugin'));
const remove = process.argv.includes('--remove');

function runNovaDesk(args) {
  const result = spawnSync('novadesk', args, { stdio: 'inherit', shell: true });
  return result.status ?? 1;
}

if (remove) {
  const code = runNovaDesk(['plugin', 'rm', dest]);
  console.log(code === 0 ? `已从 NovaDesk 移除 ${dest}（文件保留，可手动删除）` : `移除失败，退出码 ${code}`);
  process.exit(code);
}

if (!/^[A-Za-z]:\\/.test(dest)) {
  console.error(`目标目录必须是绝对路径: ${dest}`);
  process.exit(2);
}
if (dest.toLowerCase() === root.toLowerCase() || dest.toLowerCase().startsWith(root.toLowerCase() + path.sep)) {
  console.error(`目标目录不能位于仓库内: ${dest}`);
  process.exit(2);
}

syncPluginLib();
if (fs.existsSync(dest)) {
  // 只覆盖确实是本插件的目录，避免误删同名路径。
  let name = null;
  try {
    name = JSON.parse(fs.readFileSync(path.join(dest, 'package.json'), 'utf8')).name;
  } catch {
    // 不是插件目录
  }
  if (name !== 'novadesk-hud' && name !== 'novadesk-hud-plugin') {
    console.error(`目标目录已存在且不是 novadesk-hud 插件，拒绝覆盖: ${dest}`);
    process.exit(2);
  }
  fs.rmSync(dest, { recursive: true, force: true });
}
fs.cpSync(source, dest, { recursive: true });
console.log(`插件已复制到 ${dest}`);

// 清掉直接指向 worktree 的旧注册（M2 的 launcher），避免两个看护同时运行。
const legacy = path.join(source);
runNovaDesk(['plugin', 'rm', legacy]);

const code = runNovaDesk(['plugin', 'add', dest]);
if (code !== 0) {
  console.error('注册失败。可手动执行: novadesk plugin add ' + dest);
  process.exit(code);
}
console.log('已注册。首次启用后可在 NovaDesk 侧栏 Plugins 分组打开 “NovaDesk HUD” 页面。');
