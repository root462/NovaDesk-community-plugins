// SPDX-FileCopyrightText: 2026 novadesk-doubao-egg contributors
// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import {createChatBrowser, ChatBrowser} from '../native/chat-browser.mjs';

test('chat-browser 无 chromium 时明确报错', async () => {
 const cb=createChatBrowser({});
 await assert.rejects(() => cb.chat({cookieHeader:'sessionid=x'},{},{}), /未找到 chromium/);
});

test('chat-browser 缺少 Cookie 时拒绝', async () => {
 const cb=createChatBrowser({chromium:'/bin/true'});
 await assert.rejects(() => cb.chat({},{},{}), /缺少登录 Cookie/);
});

test('createChatBrowser 返回可复用实例', () => {
 const cb=createChatBrowser({chromium:'/bin/true'});
 assert.ok(cb instanceof ChatBrowser);
 assert.equal(typeof cb.chat,'function');
 assert.equal(typeof cb.close,'function');
});
