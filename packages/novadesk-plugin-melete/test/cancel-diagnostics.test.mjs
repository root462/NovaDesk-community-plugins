import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { HistoryScope } from '../lib/history.mjs';
import { startServer } from '../lib/server.mjs';
import { listReviews, saveReview } from '../lib/store.mjs';
import { fixtures, rawResult } from './fixtures.mjs';

const waitFor = async (fn, ms = 8000) => {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    const value = await fn();
    if (value) return value;
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  throw new Error('condition timeout');
};

test('NovaDesk cancel handles late replies, save races, restart, and safe failure diagnostics', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'novadesk-cancel-diag-'));
  const dataDir = path.join(root, 'data');
  const histRoot = path.join(root, 'history');
  const range = await fixtures(histRoot);

  let mode = 'late';
  let releaseLate = null;
  let saveGate = null;
  let saveEntered = null;

  const app = await startServer({
    port: 0,
    dataDir,
    writeBootstrap: false,
    jobTimeoutMs: 1000,
    agents: () => [{ id: 'dsh', name: 'DSH', available: true, applied: true }],
    providers: () => ({ providers: [], gateway: null }),
    scopeFactory: opts => new HistoryScope({ ...opts, root: histRoot }),
    saveReviewFn: async (review, md, dir) => {
      await saveReview(review, md, dir);
      if (saveGate) {
        saveEntered?.();
        await saveGate;
      }
    },
    runners: {
      dsh: async ({ scope, signal }) => {
        if (mode === 'late') {
          await new Promise(resolve => { releaseLate = resolve; });
          return { text: JSON.stringify(rawResult(scope)), runtime: 'dsh', sessionId: 'run-1', model: 'smoke-model' };
        }
        if (mode === 'fail-code') {
          throw Object.assign(new Error('synthetic_private_message'), { status: 502, code: 'synthetic_private_code' });
        }
        if (mode === 'fail-secret') {
          throw Object.assign(new Error('token sk-novadesk-secret at /Users/carol/config.json'), { status: 502, code: 'NETWORK_ERROR' });
        }
        if (signal?.aborted) throw new Error('cancelled');
        return { text: JSON.stringify(rawResult(scope)), runtime: 'dsh', sessionId: 'run-2', model: 'smoke-model' };
      },
    },
  });

  const call = async (p, body) => {
    const res = await fetch(`http://127.0.0.1:${app.port}/api/${p}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        'x-melete-token': app.token,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() };
  };

  try {
    // 1. 迟到模型回复：取消后旧 runner 返回不应落盘，空闲时再取消返回 409
    const j1 = (await call('jobs', { sources: ['dsh'], ...range, language: 'zh', highlightsAndMaxims: false })).body;
    await waitFor(() => Boolean(releaseLate));
    const c1 = await call('cancel', { id: j1.id });
    assert.equal(c1.status, 200);
    assert.equal((await call(`job?id=${j1.id}`)).body.state, 'cancelled');
    assert.equal((await call('cancel', { id: j1.id })).status, 409);
    releaseLate();
    await new Promise(resolve => setTimeout(resolve, 60));
    assert.equal((await call(`job?id=${j1.id}`)).body.state, 'cancelled');
    assert.equal((await listReviews(dataDir)).length, 0);

    // 2. 取消与保存并发竞态：saveReview 途中收到 cancel，应删除落盘文件并保持 cancelled
    mode = 'valid';
    let releaseSave = null;
    saveGate = new Promise(resolve => { releaseSave = resolve; });
    let entered = false;
    saveEntered = () => { entered = true; };
    const j2 = (await call('jobs', { sources: ['dsh'], ...range, language: 'zh', highlightsAndMaxims: false })).body;
    await waitFor(async () => {
      if (entered) return true;
      const st = (await call(`job?id=${j2.id}`)).body;
      if (st.state === 'failed') throw new Error('JOB_FAILED: ' + JSON.stringify(st));
      return false;
    });
    assert.equal((await call('cancel', { id: j2.id })).status, 200);
    await new Promise(resolve => setTimeout(resolve, 1050));
    releaseSave();
    await new Promise(resolve => setTimeout(resolve, 80));
    const j2Final = (await call(`job?id=${j2.id}`)).body;
    assert.equal(j2Final.state, 'cancelled');
    assert.equal(j2Final.reviewId, null);
    assert.equal((await listReviews(dataDir)).length, 0);

    // 3. 失败诊断：公开 stage + HTTP 状态码 + 错误码，绝不泄漏敏感路径或密钥
    saveGate = null;
    saveEntered = null;
    mode = 'fail-secret';
    const j3 = (await call('jobs', { sources: ['dsh'], ...range, language: 'zh', highlightsAndMaxims: false })).body;
    await waitFor(async () => (await call(`job?id=${j3.id}`)).body.state === 'failed');
    const j3Final = (await call(`job?id=${j3.id}`)).body;
    assert.equal(j3Final.error, 'agent-run-failed');
    assert.match(j3Final.detail, /stage: source:dsh/);
    assert.match(j3Final.detail, /HTTP 502/);
    assert.match(j3Final.detail, /NETWORK_ERROR/);
    assert.doesNotMatch(j3Final.detail, /sk-novadesk-secret/);
    assert.doesNotMatch(j3Final.detail, /\/Users\/carol/);

    mode = 'fail-code';
    const rejectedCode = (await call('jobs', { sources: ['dsh'], ...range, language: 'zh', highlightsAndMaxims: false })).body;
    await waitFor(async () => (await call(`job?id=${rejectedCode.id}`)).body.state === 'failed');
    assert.equal((await call(`job?id=${rejectedCode.id}`)).body.detail, 'stage: source:dsh · HTTP 502');

    // 4. 中断与失败后重新开始可正常完成并落盘
    mode = 'valid';
    const j4 = (await call('jobs', { sources: ['dsh'], ...range, language: 'zh', highlightsAndMaxims: false })).body;
    await waitFor(async () => (await call(`job?id=${j4.id}`)).body.state === 'completed');
    assert.equal((await listReviews(dataDir)).length, 1);
  } finally {
    await app.close();
    await fs.rm(root, { recursive: true, force: true });
  }
});
