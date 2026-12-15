// SPDX-FileCopyrightText: 2026 novadesk-doubao-egg contributors
// SPDX-License-Identifier: AGPL-3.0-only
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {decideCardAction, parseCookies} from '../native/checkin-browser.mjs';

// 核心契约：复查（queryOnly）绝不能点按钮，否则同一自然日会重复提交领取。
test('queryOnly 复查看到「立即签到」也不点，返回 pending',()=>{
 const d=decideCardAction('btn:立即签到',true);
 assert.equal(d.status,'pending');
});

test('非复查看到「立即签到」放行点击（返回空判定）',()=>{
 assert.deepEqual(decideCardAction('btn:立即签到',false),{});
});

test('无卡片 → inactive，卡片无按钮 → done',()=>{
 assert.equal(decideCardAction('no_card',false).status,'inactive');
 assert.equal(decideCardAction('card_nobtn',false).status,'done');
});

test('按钮文案不是「立即签到」→ inactive，不误点',()=>{
 const d=decideCardAction('btn:已签到',false);
 assert.equal(d.status,'inactive');
});

test('cookie 解析跳过无等号片段，保留值里的等号',()=>{
 const out=parseCookies('sessionid=abc; ttwid=x=y; bad; =novalue');
 assert.deepEqual(out,[{name:'sessionid',value:'abc'},{name:'ttwid',value:'x=y'}]);
});
