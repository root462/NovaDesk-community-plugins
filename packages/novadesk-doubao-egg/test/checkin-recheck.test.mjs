// SPDX-FileCopyrightText: 2026 novadesk-doubao-egg contributors
// SPDX-License-Identifier: AGPL-3.0-only
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createNativeServices} from '../native/services.mjs';
import {openStore} from '../native/store.mjs';

// 口径：自动复查只给一次机会；复查仍未确认即判 abnormal，此后自动任务停手，只接受手动触发。
// 时间用可变 now 推进，避免真实等待 RECHECK_MS。
async function fixture(t){
 const dir=await mkdtemp(join(tmpdir(),'dw-recheck-'));
 const state={t:Date.parse('2026-11-13T10:00:00+08:00'),queries:0,claims:0};
 const client={identity:async()=>({identity:'fixture',name:'示例'}),models:async()=>['fixture']};
 // 复查（queryOnly）不点按钮、不 reserve；真实领取 reserve 后返回 pending（上游异步确认）。
 const checkinImpl=async(_s,{queryOnly,reserve})=>{
  state.queries++;
  if(queryOnly)return {status:'pending',message:'卡片仍可签到'};
  await reserve();state.claims++;
  return {status:'pending',message:'未捕获回执'};
 };
 let store=await openStore({dir}),svc=await createNativeServices({store,client,now:()=>state.t,checkinImpl});
 t.after(async()=>{await store?.close();await rm(dir,{recursive:true,force:true});});
 const {id}=await svc.importCookies({cookieHeader:'sessionid=FIXTURE_ONLY'});
 await svc.changeAccounts([id],{auto:true});
 await svc.setSchedule({enabled:true,time:'09:30'});
 const account=()=>svc.snapshot().accounts[0];
 return {state,dir,id,account,svc:()=>svc,reopen:async()=>{await store.close();store=await openStore({dir});svc=await createNativeServices({store,client,now:()=>state.t,checkinImpl});}};
}

test('自动复查恰好一次：首次 pending → 一次只读复查 → 仍 pending 则判 abnormal',async t=>{
 const f=await fixture(t);
 await f.svc().tick();
 assert.equal(f.account().attempt,'pending');
 assert.equal(f.state.claims,1);
 assert.equal(f.state.queries,1);

 f.state.t+=4*60_000;
 await f.svc().tick();
 assert.equal(f.account().attempt,'abnormal','复查一次后仍未确认必须收敛为 abnormal');
 assert.equal(f.state.claims,1,'复查绝不能再领一次');
 assert.equal(f.state.queries,2);
});

test('判定异常后调度器停手：多轮 tick 不再复查、不再领取',async t=>{
 const f=await fixture(t);
 await f.svc().tick();
 f.state.t+=4*60_000;
 await f.svc().tick();
 assert.equal(f.account().attempt,'abnormal');
 for(let i=0;i<4;i++){f.state.t+=4*60_000;await f.svc().tick();}
 assert.equal(f.state.queries,2,'abnormal 之后不得再自动复查');
 assert.equal(f.state.claims,1);
});

test('跨重启保留 abnormal 与复查计数，重启后仍不自动复查',async t=>{
 const f=await fixture(t);
 await f.svc().tick();
 f.state.t+=4*60_000;
 await f.svc().tick();
 await f.reopen();
 assert.equal(f.account().attempt,'abnormal');
 f.state.t+=4*60_000;
 await f.svc().tick();
 assert.equal(f.state.queries,2);
});

test('abnormal 后手动触发允许重新领取一次，仍失败则继续 abnormal',async t=>{
 const f=await fixture(t);
 await f.svc().tick();
 f.state.t+=4*60_000;
 await f.svc().tick();
 assert.equal(f.account().attempt,'abnormal');
 const r=await f.svc().checkin(f.id,'manual');
 assert.equal(r.status,'abnormal');
 assert.equal(f.state.claims,2,'手动重试是显式动作，允许真实领取一次');
 assert.equal(f.account().attempt,'abnormal');
 f.state.t+=4*60_000;
 await f.svc().tick();
 assert.equal(f.state.queries,3,'手动重试后再给一次自动复查');
 assert.equal(f.state.claims,2);
});

test('复查落账即转 done：一次只读复查确认后，后续 tick 不再动作',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'dw-recheck-'));
 const state={t:Date.parse('2026-11-13T10:00:00+08:00'),queries:0,claims:0};
 const client={identity:async()=>({identity:'fixture',name:'示例'}),models:async()=>['fixture']};
 // 首次点击 pending；之后的复查（queryOnly）返回 done，模拟豆包侧已落账。
 const checkinImpl=async(_s,{queryOnly,reserve})=>{
  state.queries++;
  if(queryOnly)return {status:'done',message:'详情已确认'};
  await reserve();state.claims++;
  return {status:'pending'};
 };
 let store=await openStore({dir}),svc=await createNativeServices({store,client,now:()=>state.t,checkinImpl});
 t.after(async()=>{await store?.close();await rm(dir,{recursive:true,force:true});});
 const {id}=await svc.importCookies({cookieHeader:'sessionid=FIXTURE_ONLY'});
 await svc.changeAccounts([id],{auto:true});
 await svc.setSchedule({enabled:true,time:'09:30'});
 await svc.tick();
 assert.equal(svc.snapshot().accounts[0].attempt,'pending');
 state.t+=4*60_000;
 await svc.tick();
 assert.equal(svc.snapshot().accounts[0].attempt,'done');
 assert.equal(svc.snapshot().accounts[0].checked,true);
 const before=state.queries;
 for(let i=0;i<3;i++){state.t+=4*60_000;await svc.tick();}
 assert.equal(state.queries,before,'confirmed 之后不再复查');
 assert.equal(state.claims,1,'全程只真实领取一次');
});
