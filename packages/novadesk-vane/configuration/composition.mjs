import { exactFields } from './data.mjs';

export const figures = {
  classic: ['glide', 'fold', 'descend', 'blossom'],
  spirit: ['flame', 'plume', 'glide', 'lotus'],
  paper: ['sheet', 'plane', 'glide', 'boat'],
  frog: ['frog', 'frog-rest', 'frog-laugh', 'frog-guard'],
};
export const finishes = ['glass', 'glow', 'bare', 'wing', 'mist', 'prism'];
export const compositionFields = ['bird', 'nodes', 'poseBindings', 'nodeMotion', 'backgroundTuning'];
const states = ['idle', 'arrival', 'dispatch', 'retry', 'output', 'success', 'failure', 'cancel', 'dropped'];
const within = (n, min, max) => Number.isFinite(n) && n >= min && n <= max;

export function compositionOf(row) {
  return Object.fromEntries(compositionFields.filter(key => Object.hasOwn(row, key)).map(key => [key, row[key]]));
}

export function validateComposition(row) {
  const { bird, nodes, backgroundTuning, poseBindings, nodeMotion } = row;
  if ((bird !== undefined && !(Object.hasOwn(figures, bird) || figures.frog.includes(bird))) ||
      (nodes !== undefined && !finishes.includes(nodes))) throw Error('形象或节点样式无效。');
  if (backgroundTuning !== undefined) {
    exactFields(backgroundTuning, ['speed', 'response'], '背景调节字段无效。');
    for (const [key, n] of Object.entries(backgroundTuning)) {
      if (!(key === 'speed' ? within(n, .05, 2) : within(n, 0, 1))) throw Error('背景调节倍率无效。');
    }
  }
  if (poseBindings !== undefined) {
    exactFields(poseBindings, Object.keys(figures), '未知的中心形象。');
    for (const [kind, rules] of Object.entries(poseBindings)) {
      exactFields(rules, [...states, 'base', 'speed', 'transition', 'autonomy', 'busyActions', 'fullResult', 'switchMode', 'frequency', 'idleActions'], '状态绑定字段无效。');
      if (Object.hasOwn(rules, 'switchMode') && Object.hasOwn(rules, 'fullResult')) throw Error('动作切换方式与旧版结果选项不能同时设置。');
      for (const [key, value] of Object.entries(rules)) {
        const valid = ['autonomy', 'busyActions', 'fullResult'].includes(key) ? typeof value === 'boolean'
          : key === 'switchMode' ? ['instant', 'natural', 'complete'].includes(value)
          : key === 'frequency' ? ['low', 'normal', 'high'].includes(value)
          : key === 'idleActions' ? Array.isArray(value) && new Set(value).size === value.length && value.every(id => figures[kind].includes(id))
          : key === 'speed' || key === 'transition' ? within(value, .25, 3)
          : key === 'base' ? kind !== 'frog' && figures[kind].includes(value)
          : value === 'fixed' || figures[kind].includes(value);
        if (!valid) throw Error('状态绑定的动作或倍率无效。');
      }
    }
  }
  if (nodeMotion !== undefined) {
    exactFields(nodeMotion, finishes.filter(id => id !== 'bare'), '节点动效样式无效。');
    for (const settings of Object.values(nodeMotion)) {
      exactFields(settings, ['speed', 'light', 'rate', 'count'], '节点动效字段无效。');
      for (const [key, value] of Object.entries(settings)) {
        if (!within(value, key === 'speed' || key === 'light' ? .1 : 0, 2)) throw Error('节点动效倍率无效。');
      }
    }
  }
}

export function compactComposition(row) {
  const next = compositionOf(row);
  if (next.bird === 'classic') delete next.bird;
  if (next.nodes === 'glass') delete next.nodes;
  for (const key of ['poseBindings', 'nodeMotion', 'backgroundTuning']) {
    if (next[key] && !Object.keys(next[key]).length) delete next[key];
  }
  return next;
}
