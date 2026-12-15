import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { resolveExe } from '../plugin/exe.mjs';

const LOCAL_APP_DATA = 'C:\\Users\\tester\\AppData\\Local';
const LOCAL_EXE = path.join(LOCAL_APP_DATA, 'Programs', 'novadesk-hud', 'NovaDesk HUD.exe');
const FALLBACK_EXE = 'D:\\build\\win-unpacked\\NovaDesk HUD.exe';

function existsOnly(...files) {
  const set = new Set(files);
  return (file) => set.has(file);
}

test('插件选项 exePath 优先级最高', () => {
  const envExe = 'D:\\custom\\HUD.exe';
  const result = resolveExe({
    env: { NOVADESK_HUD_EXE: envExe },
    optionExe: 'E:\\option\\HUD.exe',
    localAppData: LOCAL_APP_DATA,
    fallback: FALLBACK_EXE,
    exists: existsOnly(envExe, 'E:\\option\\HUD.exe', LOCAL_EXE, FALLBACK_EXE),
  });
  assert.deepEqual(result, { exe: 'E:\\option\\HUD.exe', source: 'exePath' });
});

test('exePath 不存在时回落到 NOVADESK_HUD_EXE', () => {
  const result = resolveExe({
    env: { NOVADESK_HUD_EXE: 'D:\\custom\\HUD.exe' },
    optionExe: 'E:\\option\\HUD.exe',
    localAppData: LOCAL_APP_DATA,
    exists: existsOnly('D:\\custom\\HUD.exe'),
  });
  assert.deepEqual(result, { exe: 'D:\\custom\\HUD.exe', source: 'NOVADESK_HUD_EXE' });
});

test('环境变量优先于 %LOCALAPPDATA% 安装路径', () => {
  const envExe = 'D:\\custom\\HUD.exe';
  const result = resolveExe({
    env: { NOVADESK_HUD_EXE: envExe },
    localAppData: LOCAL_APP_DATA,
    exists: existsOnly(envExe, LOCAL_EXE),
  });
  assert.deepEqual(result, { exe: envExe, source: 'NOVADESK_HUD_EXE' });
});

test('没有环境变量与选项时用 %LOCALAPPDATA% 安装路径', () => {
  const result = resolveExe({ env: {}, localAppData: LOCAL_APP_DATA, exists: existsOnly(LOCAL_EXE) });
  assert.deepEqual(result, { exe: LOCAL_EXE, source: 'localAppData' });
});

test('都没装时回落到显式传入的构建产物', () => {
  const result = resolveExe({
    env: {},
    localAppData: LOCAL_APP_DATA,
    fallback: FALLBACK_EXE,
    exists: existsOnly(FALLBACK_EXE),
  });
  assert.deepEqual(result, { exe: FALLBACK_EXE, source: 'fallback' });
});

test('全都不存在时返回 null 且不抛错', () => {
  const result = resolveExe({ env: {}, localAppData: LOCAL_APP_DATA, exists: () => false });
  assert.deepEqual(result, { exe: null, source: 'none' });
});

test('空白路径被忽略', () => {
  const result = resolveExe({
    env: { NOVADESK_HUD_EXE: '   ' },
    optionExe: '',
    localAppData: '',
    fallback: FALLBACK_EXE,
    exists: existsOnly(FALLBACK_EXE),
  });
  assert.deepEqual(result, { exe: FALLBACK_EXE, source: 'fallback' });
});
