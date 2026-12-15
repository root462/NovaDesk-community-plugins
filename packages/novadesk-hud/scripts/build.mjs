// 离线构建：复用已安装的 Electron dist 作为 electronDist，
// 全部缓存与产物固定到 E 盘，关闭代码签名以避免下载 winCodeSign。

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** node_modules/electron/dist 的绝对路径（不写死盘符）。 */
const electronDist = path.dirname(require('electron'));
/** 直接用 node 调 electron-builder 的 JS 入口，避免 Windows 下 spawn .cmd 的 EINVAL。 */
const builderBin = path.join(root, 'node_modules', 'electron-builder', 'cli.js');
const outputDir = process.env.NOVADESK_HUD_OUTPUT ?? path.join(os.tmpdir(), 'novadesk-hud-dist');

const electronCache = process.env.ELECTRON_CACHE ?? path.join(os.tmpdir(), 'novadesk-hud-electron-cache');
const builderCache = process.env.ELECTRON_BUILDER_CACHE ?? path.join(os.tmpdir(), 'novadesk-hud-builder-cache');
for (const dir of [electronCache, builderCache, outputDir]) {
  fs.mkdirSync(dir, { recursive: true });
}

// 清理上一次的产物，避免覆盖时 asar 完整性资源编辑失败导致构建不可复现。
const unpackedDir = path.join(outputDir, 'win-unpacked');
try {
  const resolved = path.resolve(unpackedDir);
  if (resolved.startsWith(path.resolve(outputDir) + path.sep)) {
    fs.rmSync(resolved, { recursive: true, force: true });
  }
} catch (err) {
  console.error(`清理旧产物失败（继续构建）: ${err.message}`);
}

if (!fs.existsSync(path.join(electronDist, 'electron.exe'))) {
  console.error(`找不到 Electron dist: ${electronDist}`);
  process.exit(1);
}

const args = [
  '--win',
  '--dir',
  `--config.electronDist=${electronDist}`,
  `--config.directories.output=${outputDir}`,
  '--config.win.signAndEditExecutable=false',
];

console.log(`build: electronDist=${electronDist}`);
console.log(`build: output=${outputDir}`);

const child = spawn(process.execPath, [builderBin, ...args], {
  cwd: root,
  stdio: 'inherit',
  shell: false,
  env: {
    ...process.env,
    ELECTRON_CACHE: electronCache,
    ELECTRON_BUILDER_CACHE: builderCache,
  },
});

child.on('error', (err) => {
  console.error('构建失败:', err);
  process.exit(1);
});

child.on('exit', (code) => {
  if (code === 0) {
    const exe = path.join(outputDir, 'win-unpacked', 'NovaDesk HUD.exe');
    if (fs.existsSync(exe)) console.log(`build: 产物 ${exe}`);
    else console.error(`build: 未找到产物 ${exe}`);
  }
  process.exit(code ?? 1);
});
