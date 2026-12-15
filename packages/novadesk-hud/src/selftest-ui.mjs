// UI 自检入口：以 NOVADESK_HUD_SELFTEST=1 启动 Electron，读取主进程断言结果。

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import electronPath from 'electron';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const resultFile = path.join(os.tmpdir(), 'novadesk-hud-selftest.json');

try {
  fs.unlinkSync(resultFile);
} catch {
  // 无旧结果文件
}

const child = spawn(electronPath, ['.'], {
  cwd: root,
  env: {
    ...process.env,
    NOVADESK_HUD_SELFTEST: '1',
    ELECTRON_CACHE: process.env.ELECTRON_CACHE,
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});

child.stdout.on('data', (chunk) => process.stdout.write(chunk));
child.stderr.on('data', (chunk) => process.stderr.write(chunk));

const timeout = setTimeout(() => {
  console.error('verify: 超时（30s），终止 Electron');
  child.kill();
}, 30_000);

child.on('exit', (code) => {
  clearTimeout(timeout);
  let report = null;
  try {
    report = JSON.parse(fs.readFileSync(resultFile, 'utf8'));
  } catch {
    // 没有结果文件时只看退出码
  }
  if (report) {
    console.log('verify report:', JSON.stringify({ pass: report.pass, checks: report.checks }, null, 2));
    try {
      fs.unlinkSync(resultFile);
    } catch {
      // 清理失败不影响结果
    }
  }
  const ok = code === 0 && report?.pass === true;
  console.log(ok ? 'verify: PASS' : `verify: FAIL (exit ${code})`);
  process.exit(ok ? 0 : 1);
});

child.on('error', (err) => {
  clearTimeout(timeout);
  console.error('verify: 无法启动 Electron:', err);
  process.exit(1);
});
