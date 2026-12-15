// CLI 入口：--selftest 用内置假网关跑一轮，输出 JSON 快照并退出 0。

import http from 'node:http';
import { Collector } from './collect.mjs';

const args = process.argv.slice(2);

if (args.includes('--selftest')) {
  const code = await selftest();
  process.exit(code);
}

console.error('用法: node src/cli.mjs --selftest');
process.exit(1);

/** 构造一条响应并发送。 */
function sendJson(res, body) {
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

function makeUsage(period, overrides) {
  return {
    period,
    since: 0,
    calls: 10,
    errors: 0,
    retried: 1,
    canceled: 0,
    input: 100000,
    output: 40000,
    cache_read: 60000,
    cache_write: 10000,
    cache_unknown: 0,
    cache_unknown_calls: 0,
    reasoning: 0,
    cost: 1.2345,
    unpriced: 2,
    credits: 0,
    credited: 0,
    timed: 0,
    ttft_ms: 900,
    decode_ms: 2000,
    decode_out: 40000,
    decode_n: 10,
    rates: {},
    up_bytes: 0,
    down_bytes: 0,
    up_calls: 0,
    up_measured: 0,
    up_system: 0,
    up_tools: 0,
    up_images: 0,
    bucket: {},
    series: [],
    providerKeys: [],
    sessions: [],
    sessionCount: 1,
    agents: [],
    models: [],
    accounts: [],
    callerKeys: [],
    path: [],
    providers: [],
    ...overrides,
  };
}

/**
 * 内置假网关：按 trace/usage/requests/concurrency 四个接口返回构造好的响应。
 * trace 每次调用 seq/estTok/contentAt 递增，供实时速率采样。
 */
function createFakeGateway(t0) {
  let traceCalls = 0;
  return http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname === '/v1/novadesk/trace') {
      traceCalls += 1;
      const seq = 100 + traceCalls;
      const contentAt = t0 + (traceCalls - 1) * 500;
      const estTok = 120 + (traceCalls - 1) * 100;
      sendJson(res, {
        pid: 4242,
        seq,
        ids: ['r-active', 'r-done'],
        routes: [
          {
            seq,
            id: 'r-active',
            time: t0,
            agent: 'codex',
            session: 's1',
            usage: [],
            model: 'gpt-5',
            effort: 'high',
            provider: 'openai',
            group: 'default',
            affinity: null,
            order: 0,
            tries: 1,
            masked: false,
            done: false,
            status: 'streaming',
            ms: 500,
            tokens: null,
            out: 0,
            ttft: 200,
            firstReasoning: 0,
            reasoningHidden: false,
            flow: 0,
            sent: 0,
            own: 0,
            masking: 0,
            bytes: 2048,
            contentAt,
            estTok,
            served: false,
            prompt: 0,
            responseId: 'resp-active',
            folder: null,
          },
          {
            seq: seq - 1,
            id: 'r-done',
            time: t0 - 2000,
            agent: 'codex',
            session: 's1',
            usage: [{ in: 2000, out: 1500, cache_read: 500 }],
            model: 'gpt-5',
            effort: 'high',
            provider: 'openai',
            group: 'default',
            affinity: null,
            order: 1,
            tries: 1,
            masked: false,
            done: true,
            status: 200,
            ms: 4000,
            tokens: 3500,
            out: 1500,
            ttft: 1000,
            firstReasoning: 300,
            reasoningHidden: false,
            flow: 0,
            sent: 0,
            own: 0,
            masking: 0,
            bytes: 8192,
            contentAt: t0 - 2000,
            estTok: 1500,
            served: false,
            prompt: 2000,
            responseId: 'resp-done',
            folder: null,
          },
        ],
        totals: { calls: 2 },
      });
      return;
    }
    if (url.pathname === '/v1/novadesk/usage') {
      const period = url.searchParams.get('period') ?? 'today';
      if (period === '7d') {
        sendJson(
          res,
          makeUsage('7d', {
            input: 500000,
            output: 200000,
            cache_read: 250000,
            cache_write: 50000,
            cost: 6.789,
            unpriced: 5,
          }),
        );
      } else {
        sendJson(res, makeUsage('today'));
      }
      return;
    }
    if (url.pathname === '/v1/novadesk/usage/requests') {
      sendJson(res, {
        rows: [
          {
            route_id: 'r-done',
            t: t0 - 2000,
            agent: 'codex',
            provider: 'openai',
            host: 'api.openai.com',
            providerAccount: null,
            model: 'gpt-5',
            req: 1,
            served: false,
            in: 2000,
            out: 1500,
            cache_read: 500,
            cache_write: 0,
            effort: 'high',
            ms: 4000,
            ttft_ms: 1000,
            masking_ms: 0,
            flow_ms: 0,
            status: 200,
            response_id: 'resp-done',
            ep: null,
            stop: null,
            session: 's1',
            native_session: null,
            up_bytes: 0,
            down_bytes: 0,
            up_parts: 0,
            credits: 0,
            session_role: null,
            cost: 0.1,
            priced: true,
            agentName: null,
            icon: null,
            providerName: null,
            access: null,
            model_name: null,
          },
          {
            route_id: 'r-extra',
            t: t0 - 1000,
            agent: 'codex',
            provider: 'openai',
            host: 'api.openai.com',
            providerAccount: null,
            model: 'gpt-5',
            req: 1,
            served: false,
            in: 1000,
            out: 600,
            cache_read: 0,
            cache_write: 0,
            effort: 'high',
            ms: 2000,
            ttft_ms: 500,
            masking_ms: 0,
            flow_ms: 0,
            status: 200,
            response_id: 'resp-extra',
            ep: null,
            stop: null,
            session: 's1',
            native_session: null,
            up_bytes: 0,
            down_bytes: 0,
            up_parts: 0,
            credits: 0,
            session_role: null,
            cost: 0.05,
            priced: true,
            agentName: null,
            icon: null,
            providerName: null,
            access: null,
            model_name: null,
          },
        ],
        total: 2,
        offset: 0,
        speeds: [{ model: 'gpt-5', requests: 2, tps: 320, tps_n: 2, ttft_ms: 900, name: 'gpt-5' }],
        provider_speeds: [],
      });
      return;
    }
    if (url.pathname === '/v1/novadesk/concurrency') {
      sendJson(res, {
        active: [
          {
            id: 'r-active',
            agent: 'codex',
            model: 'gpt-5',
            provider: 'openai',
            session: 's1',
            started: t0,
            ms: 500,
            phase: 'streaming',
            route: 'r-active',
          },
        ],
        data: { openai: { busy: 1, waiting: 1, limit: 4 } },
        keys: ['openai'],
        object: 1,
        requests: 2,
        tools: 0,
        waiting: 1,
      });
      return;
    }
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('not found');
  });
}

async function selftest() {
  const t0 = Date.now();
  const server = createFakeGateway(t0);
  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    const { port } = server.address();
    const collector = new Collector({ base: `http://127.0.0.1:${port}` });
    await collector.tick(t0);
    await collector.tick(t0 + 500);
    console.log(
      JSON.stringify(
        {
          selftest: 'ok',
          snapshot: collector.snapshot,
        },
        null,
        2,
      ),
    );
    return 0;
  } catch (err) {
    console.error('selftest 失败:', err?.stack ?? err);
    return 1;
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}
