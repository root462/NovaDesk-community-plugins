import assert from 'node:assert/strict';
import test from 'node:test';

import { createService, decodeTheme } from '../plugin/service.mjs';

function themeParam(payload) {
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

async function startService(t) {
  const service = createService({ hud: {}, collector: null, now: () => 1000 });
  const { port } = await service.listen(0);
  t.after(() => service.close());
  return `http://127.0.0.1:${port}`;
}

test('decodeTheme：解析合法 base64url，非法输入返回 null', () => {
  const parsed = decodeTheme(themeParam({ theme: 'dark', lang: 'zh-CN', tokens: { '--novadesk-bg': '#000' } }));
  assert.equal(parsed.theme, 'dark');
  assert.equal(parsed.lang, 'zh-CN');
  assert.deepEqual(parsed.tokens, { '--novadesk-bg': '#000' });
  assert.equal(decodeTheme(''), null);
  assert.equal(decodeTheme('not-base64'), null);
  assert.equal(decodeTheme(themeParam({ theme: 'purple' })).theme, null);
});

test('decodeTheme：接受 bridge 短 token 映射后的长名与 wall 标记', () => {
  const parsed = decodeTheme(
    themeParam({ theme: 'dark', lang: 'zh', wall: true, tokens: { '--novadesk-pane': 'rgba(1,2,3,.5)', '--novadesk-code': 'monospace' } }),
  );
  assert.equal(parsed.wall, true);
  assert.equal(parsed.tokens['--novadesk-pane'], 'rgba(1,2,3,.5)');
});

test('页面按 bridge 主题注入 data-theme 与白名单 token', async (t) => {
  const base = await startService(t);
  const tValue = themeParam({
    theme: 'dark',
    lang: 'en',
    tokens: { '--novadesk-bg': '#000000', '--novadesk-accent': 'rgb(1, 2, 3)' },
  });
  const html = await (await fetch(`${base}/?t=${tValue}`)).text();
  assert.match(html, /<html[^>]*data-theme="dark"/);
  assert.match(html, /<html[^>]*lang="en"/);
  assert.match(html, /data-novadesk-theme/);
  assert.match(html, /color-scheme:dark/);
  assert.match(html, /--novadesk-bg:#000000/);
  assert.match(html, /--novadesk-accent:rgb\(1, 2, 3\)/);
});

test('恶意主题 token 被丢弃，保留权威回退值', async (t) => {
  const base = await startService(t);
  const tValue = themeParam({
    theme: 'light',
    tokens: {
      '--novadesk-bg': '#fff;}</style><script>alert(1)</script>',
      '--novadesk-accent': 'url(javascript:alert(1))',
      '--evil': 'red',
    },
  });
  const html = await (await fetch(`${base}/?t=${tValue}`)).text();
  assert.doesNotMatch(html, /alert\(1\)/);
  assert.doesNotMatch(html, /--evil/);
  assert.match(html, /--novadesk-bg:#f4f4f6/);
  assert.match(html, /--novadesk-accent:#4f46e5/);
});

test('没有 t 或 t 非法时不注入主题，页面走自己的浅/暗回退', async (t) => {
  const base = await startService(t);
  for (const path of ['/', '/?t=not-base64']) {
    const html = await (await fetch(base + path)).text();
    assert.doesNotMatch(html, /data-novadesk-theme/);
    assert.doesNotMatch(html, /<html[^>]*data-theme=/);
    assert.match(html, /prefers-color-scheme: dark/);
  }
});
