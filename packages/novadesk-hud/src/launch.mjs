// 启动器：以当前目录启动 Electron。
// 如需自定义 Electron 下载缓存或镜像，在外部设置 ELECTRON_CACHE / ELECTRON_MIRROR。

import { spawn } from 'node:child_process';
import electronPath from 'electron';

const child = spawn(electronPath, ['.', ...process.argv.slice(2)], {
  stdio: 'inherit',
  env: process.env,
});

child.on('error', (err) => {
  console.error('启动 Electron 失败:', err);
  process.exit(1);
});

child.on('exit', (code) => {
  process.exit(code ?? 0);
});