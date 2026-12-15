// SPDX-FileCopyrightText: 2026 novadesk-doubao-egg contributors
// SPDX-License-Identifier: AGPL-3.0-only
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {startNative} from '../native/gateway.mjs';

// AGPL-3.0 §13：远程交互者必须能免费取得 Corresponding Source。
// /source 在面板鉴权之前返回，未持有 Key 的网络使用者也能读到。
test('/source 不以面板鉴权为前提，返回 AGPL-3.0 与著作权源地址', async t => {
 const root = await mkdtemp(join(tmpdir(), 'dw-src-'));
 const client = {identity: async () => ({identity: 'x', name: 't'}), models: async () => ['m'], async * chat() {}};
 let app;
 t.after(async () => {await app?.stop(); await rm(root, {recursive: true, force: true});});
 app = await startNative({dir: root, modelPort: 0, panelPort: 0, client, timer: false});

 const res = await fetch(app.panelOrigin + '/source');
 assert.equal(res.status, 200, '/source 必须可匿名读取');
 assert.match(res.headers.get('content-type') || '', /text\/html/);
 const loc = res.headers.get('x-corresponding-source') || '';
 assert.ok(loc.includes('github.com/ksmord/novadesk-doubao-egg'), 'X-Corresponding-Source 须指向仓库：' + loc);

 const text = await res.text();
 assert.ok(text.includes('AGPL-3.0-only'), '页面须标明 AGPL-3.0-only');
 assert.ok(text.includes('Corresponding Source'), '页面须说明 Corresponding Source');
 assert.ok(text.includes(loc), '正文须含源码地址');
});

test('/source 优先采信 DW_SOURCE_URL', async t => {
 const root = await mkdtemp(join(tmpdir(), 'dw-src2-'));
 const client = {identity: async () => ({identity: 'x', name: 't'}), models: async () => ['m'], async * chat() {}};
 const prev = process.env.DW_SOURCE_URL;
 process.env.DW_SOURCE_URL = 'https://example.test/novadesk-doubao-egg/tree/v0.0.3';
 let app;
 t.after(async () => {
  await app?.stop();
  await rm(root, {recursive: true, force: true});
  if (prev === undefined) delete process.env.DW_SOURCE_URL; else process.env.DW_SOURCE_URL = prev;
 });
 app = await startNative({dir: root, modelPort: 0, panelPort: 0, client, timer: false});
 const res = await fetch(app.panelOrigin + '/source');
 assert.equal(res.status, 200);
 assert.equal(res.headers.get('x-corresponding-source'), 'https://example.test/novadesk-doubao-egg/tree/v0.0.3');
 const text = await res.text();
 assert.ok(text.includes('https://example.test/novadesk-doubao-egg/tree/v0.0.3'));
});
