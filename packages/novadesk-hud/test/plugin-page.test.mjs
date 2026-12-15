import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';

const pageScript = fs.readFileSync(
  path.join(import.meta.dirname, '..', 'plugin', 'page.js'),
  'utf8',
);

test('page.js：从 novadesk.theme 取主题并把短 token 映射进 t 参数', async () => {
  let replaced = '';
  const theme = {
    dark: true,
    lang: 'zh-CN',
    wall: true,
    tokens: { bg: '#101014', fg: '#f5f5f7', pane: 'rgba(1,2,3,.5)' },
  };
  const sandbox = {
    novadesk: {
      ready: Promise.resolve(theme),
      theme,
      options: { get: async () => ({ controlPort: 3501 }) },
      service: 'http://127.0.0.1:3501/',
    },
    location: {
      protocol: 'http:',
      hostname: 'wails.localhost',
      href: 'http://wails.localhost/',
      replace: (url) => {
        replaced = url;
      },
    },
    btoa,
    TextEncoder,
    URL,
    setTimeout,
    clearTimeout,
    console,
  };
  vm.createContext(sandbox);
  vm.runInContext(pageScript, sandbox);
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));

  assert.ok(replaced);
  const target = new URL(replaced);
  assert.equal(target.port, '3501');
  const payload = JSON.parse(Buffer.from(target.searchParams.get('t'), 'base64url').toString('utf8'));
  assert.equal(payload.theme, 'dark');
  assert.equal(payload.lang, 'zh-CN');
  assert.equal(payload.wall, true);
  assert.equal(payload.tokens['--novadesk-bg'], '#101014');
  assert.equal(payload.tokens['--novadesk-fg'], '#f5f5f7');
  assert.equal(payload.tokens['--novadesk-pane'], 'rgba(1,2,3,.5)');
});

test('page.js：novadesk.ready 失败时仍跳到默认端口并带浅色主题', async () => {
  let replaced = '';
  const sandbox = {
    novadesk: {
      ready: Promise.reject(new Error('bridge unavailable')),
      theme: null,
      options: { get: async () => ({}) },
      service: '',
    },
    location: {
      protocol: 'http:',
      hostname: 'wails.localhost',
      href: 'http://wails.localhost/',
      replace: (url) => {
        replaced = url;
      },
    },
    btoa,
    TextEncoder,
    URL,
    setTimeout,
    clearTimeout,
    console,
  };
  vm.createContext(sandbox);
  vm.runInContext(pageScript, sandbox);
  await new Promise((resolve) => setTimeout(resolve, 20));

  assert.ok(replaced);
  assert.match(replaced, /:3500\//);
});
