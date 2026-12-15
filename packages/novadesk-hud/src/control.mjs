// 控制文件：插件/工具写 %APPDATA%\novadesk-hud\control.json，HUD 轮询后执行。
// 只做「显式动作」，退出走与托盘退出相同的 quitApp 路径，绝不强杀。

import fs from 'node:fs';

export const CONTROL_ACTIONS = ['quit', 'show', 'hide', 'toggle', 'apply-settings', 'reset-position'];

/**
 * 解析控制文件内容；未知动作或坏内容返回 null。
 * @param {unknown} raw
 * @returns {{seq:number, action:string, patch?:object}|null}
 */
export function parseControl(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const seq = Number(raw.seq);
  const action = typeof raw.action === 'string' ? raw.action : '';
  if (!Number.isInteger(seq) || seq < 1 || !CONTROL_ACTIONS.includes(action)) return null;
  const out = { seq, action };
  if (raw.patch && typeof raw.patch === 'object') out.patch = raw.patch;
  return out;
}

/** 只有 seq 严格大于上次执行过的 seq 才执行。 */
export function shouldApply(lastSeq, control) {
  return !!control && control.seq > lastSeq;
}

/**
 * 读取控制文件；缺失/损坏返回 null。
 * @param {string} file
 * @param {(file:string, encoding:string) => string} [readFile]
 */
export function readControl(file, readFile = fs.readFileSync) {
  try {
    return parseControl(JSON.parse(readFile(file, 'utf8')));
  } catch {
    return null;
  }
}
