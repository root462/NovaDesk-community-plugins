// SPDX-FileCopyrightText: 2026 novadesk-doubao-egg contributors
// SPDX-License-Identifier: AGPL-3.0-only
// P4：孤儿 chromium 自动清扫。
// 背景【实测 2026-12-11】：宿主被 SIGKILL 时进程来不及走 hookExit，
// detached chromium 主进程被 reparent 到 pid 1，dw-chat-* profile 目录也留下。
// 本函数只清「parent 不是本进程、且 user-data-dir 落在 dw-chat-* 下的 chrome」。
import { readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const PROFILE_PREFIX = 'dw-chat-';

function readCmdline(pid) {
  try {
    return readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0').filter(Boolean).join(' ');
  } catch {
    return '';
  }
}

function readPpid(pid) {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
    // comm 可能含空格与括号，字段要从最后一个 ')' 之后数。
    const tail = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
    return Number(tail[1]);
  } catch {
    return null;
  }
}

function profileOf(cmdline) {
  const m = /--user-data-dir=(\S+)/.exec(cmdline);
  return m ? m[1] : '';
}

// 返回被清理的 { pid, profile } 列表；只读失败一律跳过，不误杀。
export function sweepOrphanChromium({ selfPid = process.pid, tmp = tmpdir(), kill = true } = {}) {
  const base = tmp;
  let entries = [];
  try {
    entries = readdirSync('/proc').filter((n) => /^\d+$/.test(n));
  } catch {
    return [];
  }

  const removed = [];
  const alive = new Set();

  for (const name of entries) {
    const pid = Number(name);
    if (pid === selfPid) continue;
    const cmd = readCmdline(pid);
    if (!cmd || !cmd.includes('--remote-debugging-port=')) continue;
    const profile = profileOf(cmd);
    if (!profile) continue;
    // 只要落盘在 tmp 下且目录名带 dw-chat- 前缀的，就是本插件的目标。
    if (!profile.startsWith(join(base, PROFILE_PREFIX))) continue;

    const ppid = readPpid(pid);
    const orphan = ppid === 1 || ppid === null;
    // 活着的由它自己的 ChatBrowser 管；只碰孤儿与已死父进程的。
    if (!orphan) { alive.add(profile); continue; }

    if (kill) {
      try { process.kill(pid, 'SIGKILL'); } catch { /* 已退出 */ }
    }
    removed.push({ pid, profile });
  }

  // 再扫临时目录：没有活进程引用、且属于本插件的 profile 一并删掉。
  let dirs = [];
  try { dirs = readdirSync(base).filter((n) => n.startsWith(PROFILE_PREFIX)); } catch { /* 忽略 */ }
  for (const d of dirs) {
    const full = join(base, d);
    if (alive.has(full)) continue;
    if (removed.some((r) => r.profile === full)) {
      try { rmSync(full, { recursive: true, force: true }); } catch { /* 忽略 */ }
    }
  }

  return removed;
}
