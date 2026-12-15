// 设置读写：默认值合并、原子写入、启动位置校验。

import fs from 'node:fs';
import path from 'node:path';

export const DEFAULT_SETTINGS = {
  defaultsVersion: 2,
  x: null,
  y: null,
  width: 340,
  height: 150,
  opacity: 0.9,
  alwaysOnTop: true,
  clickThrough: false,
  windowHidden: false,
  rateView: '5req',
};

export const DEFAULTS_VERSION = 2;
// v1 默认尺寸；老配置恰好等于它时视为没手动改过，升级到 v2 默认。
const LEGACY_DEFAULT_SIZE = { width: 380, height: 168 };

const MIN_WIDTH = 320;
const MIN_HEIGHT = 120;
const MIN_OPACITY = 0.4;
const MAX_OPACITY = 1;
/** 速率口径枚举：滑动窗口 / 今日平均 / 最近 N 轮。 */
export const RATE_VIEWS = ['5m', '10m', 'today', '5req', '10req'];
export const DEFAULT_RATE_VIEW = '5req';

/** 非法速率口径回退默认值。 */
export function normalizeRateView(value) {
  return RATE_VIEWS.includes(value) ? value : DEFAULT_RATE_VIEW;
}

/** 把不透明度夹到 40%–100%，并保留两位小数。 */
export function clampOpacity(value) {
  if (!Number.isFinite(value)) return DEFAULT_SETTINGS.opacity;
  return Math.min(MAX_OPACITY, Math.max(MIN_OPACITY, Math.round(value * 100) / 100));
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

/** 合并默认值并做类型/范围校验。 */
export function normalizeSettings(raw) {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_SETTINGS };
  let source = raw;
  if (typeof raw.defaultsVersion !== 'number') {
    if (raw.width === LEGACY_DEFAULT_SIZE.width && raw.height === LEGACY_DEFAULT_SIZE.height) {
      source = { ...raw, width: DEFAULT_SETTINGS.width, height: DEFAULT_SETTINGS.height };
    }
  }
  const num = (value, fallback) =>
    typeof value === 'number' && Number.isFinite(value) ? value : fallback;
  return {
    defaultsVersion: DEFAULTS_VERSION,
    x: typeof source.x === 'number' && Number.isFinite(source.x) ? source.x : null,
    y: typeof source.y === 'number' && Number.isFinite(source.y) ? source.y : null,
    width: clamp(num(source.width, DEFAULT_SETTINGS.width), MIN_WIDTH, 4000),
    height: clamp(num(source.height, DEFAULT_SETTINGS.height), MIN_HEIGHT, 4000),
    opacity: clampOpacity(num(source.opacity, DEFAULT_SETTINGS.opacity)),
    alwaysOnTop: source.alwaysOnTop !== false,
    clickThrough: source.clickThrough === true,
    windowHidden: source.windowHidden === true,
    rateView: normalizeRateView(source.rateView),
  };
}

/** 读取设置；文件损坏/不存在时回退默认值，不抛错。 */
export function loadSettings(file) {
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    return normalizeSettings(raw);
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

/** 原子写入：先写临时文件再 rename。 */
export function saveSettings(file, settings) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(settings, null, 2), 'utf8');
  try {
    fs.renameSync(tmp, file);
  } catch {
    // 目标被占用时退化为直接覆盖
    fs.copyFileSync(tmp, file);
    fs.unlinkSync(tmp);
  }
}

/**
 * 判断窗口是否至少部分可见（任一边重叠 >= 40px）。
 * @param {{x:number,y:number,width:number,height:number}} bounds
 * @param {{workArea:{x:number,y:number,width:number,height:number}}[]} displays
 */
export function isVisibleOnAnyDisplay(bounds, displays) {
  const MIN_VISIBLE = 40;
  return (displays ?? []).some((display) => {
    const wa = display?.workArea;
    if (!wa) return false;
    const overlapX = Math.max(
      0,
      Math.min(bounds.x + bounds.width, wa.x + wa.width) - Math.max(bounds.x, wa.x),
    );
    const overlapY = Math.max(
      0,
      Math.min(bounds.y + bounds.height, wa.y + wa.height) - Math.max(bounds.y, wa.y),
    );
    return overlapX >= MIN_VISIBLE && overlapY >= MIN_VISIBLE;
  });
}

/**
 * 计算启动位置：上次位置仍可见则沿用，否则居中到主屏。
 * @param {object} settings
 * @param {{workArea:{x:number,y:number,width:number,height:number}}[]} displays
 * @param {{workArea:{x:number,y:number,width:number,height:number}}} primary
 */
export function resolveStartBounds(settings, displays, primary) {
  const width = clamp(settings.width ?? DEFAULT_SETTINGS.width, MIN_WIDTH, 4000);
  const height = clamp(settings.height ?? DEFAULT_SETTINGS.height, MIN_HEIGHT, 4000);
  if (
    typeof settings.x === 'number' &&
    typeof settings.y === 'number' &&
    isVisibleOnAnyDisplay({ x: settings.x, y: settings.y, width, height }, displays)
  ) {
    return { x: settings.x, y: settings.y, width, height };
  }
  const wa = primary?.workArea ?? { x: 0, y: 0, width: 1920, height: 1080 };
  return {
    x: Math.round(wa.x + (wa.width - width) / 2),
    y: Math.round(wa.y + (wa.height - height) / 2),
    width,
    height,
  };
}
