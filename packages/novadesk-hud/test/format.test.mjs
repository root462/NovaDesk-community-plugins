import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  formatTokens,
  formatUsd,
  formatPercent,
  formatRate,
  formatRate1,
  formatUnpriced,
} from '../src/format.mjs';

test('Token 用 K/M/B 缩写并保留 1 位小数', () => {
  assert.equal(formatTokens(141_700_000), '141.7M');
  assert.equal(formatTokens(2_400_000_000), '2.4B');
  assert.equal(formatTokens(12_345), '12.3K');
  assert.equal(formatTokens(999), '999');
});

test('Token 为 null 时显示破折号', () => {
  assert.equal(formatTokens(null), '—');
  assert.equal(formatTokens(undefined), '—');
  assert.equal(formatTokens(Number.NaN), '—');
});

test('费用保留 2 位小数', () => {
  assert.equal(formatUsd(6.89), '$6.89');
  assert.equal(formatUsd(0), '$0.00');
  assert.equal(formatUsd(null), '—');
});

test('命中率保留 1 位小数百分比', () => {
  assert.equal(formatPercent(0.813), '81.3%');
  assert.equal(formatPercent(1), '100.0%');
  assert.equal(formatPercent(null), '—');
});

test('实时速率取整', () => {
  assert.equal(formatRate(28.9), '29');
  assert.equal(formatRate(0), '0');
  assert.equal(formatRate(null), '—');
});

test('近 5 分钟速率保留 1 位小数', () => {
  assert.equal(formatRate1(36.7), '36.7');
  assert.equal(formatRate1(0), '0.0');
  assert.equal(formatRate1(null), '—');
});

test('unpriced 大于 0 才提示', () => {
  assert.equal(formatUnpriced(3), '3 次未定价');
  assert.equal(formatUnpriced(0), '');
  assert.equal(formatUnpriced(null), '');
});
