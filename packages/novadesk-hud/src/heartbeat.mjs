// 心跳文件：每 10 秒写一次 alive，退出时写 quitByUser:true。

import fs from 'node:fs';
import path from 'node:path';

export const HEARTBEAT_INTERVAL_MS = 10_000;

/**
 * 写一次心跳（原子写入）。
 * @param {string} dir userData 目录
 * @param {{pid:number, ts:number, version:string, quitByUser:boolean}} payload
 */
export function writeHeartbeat(dir, payload) {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'alive');
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(payload), 'utf8');
  try {
    fs.renameSync(tmp, file);
  } catch {
    fs.copyFileSync(tmp, file);
    fs.unlinkSync(tmp);
  }
}

/**
 * 启动周期心跳，返回停止函数。
 * @param {string} dir
 * @param {string} version
 */
export function startHeartbeat(dir, version) {
  const beat = () => {
    try {
      writeHeartbeat(dir, { pid: process.pid, ts: Date.now(), version, quitByUser: false });
    } catch {
      // 心跳失败不影响主流程
    }
  };
  beat();
  const timer = setInterval(beat, HEARTBEAT_INTERVAL_MS);
  return {
    stop() {
      clearInterval(timer);
    },
  };
}
