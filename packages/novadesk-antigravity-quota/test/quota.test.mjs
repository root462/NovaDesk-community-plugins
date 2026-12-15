import assert from 'node:assert/strict';
import test from 'node:test';
import { parseUsage } from '../quota.mjs';
import { startServer } from '../server.mjs';

function usage(groups) {
  return JSON.stringify({
    conversation_id: 'private-session', status: 'SUCCESS', response: 'private-output',
    usage: { total_tokens: 0 }, command: { name: 'usage', data: { groups } },
  });
}

test('parses official quota windows, retaining zero and excluding unrelated CLI data', () => {
  const json = usage([{ name: 'Gemini Models', buckets: [
    { window: 'weekly', name: 'Weekly Limit Remaining', remaining_fraction: 0.42, reset_time: '2026-12-09T03:00:00Z' },
    { window: '5h', name: 'Five Hour Limit Remaining', remaining_fraction: 0 },
    { window: 'special', name: 'Requests', remaining_count: 17 },
  ] }]);
  assert.deepEqual(parseUsage(json), [{ name: 'Gemini Models', windows: [
    { window: 'weekly', name: 'Weekly Limit Remaining', percent: 42, count: null, resetAt: '2026-12-09T03:00:00.000Z' },
    { window: '5h', name: 'Five Hour Limit Remaining', percent: 0, count: null, resetAt: null },
    { window: 'special', name: 'Requests', percent: null, count: 17, resetAt: null },
  ] }]);
});

test('skips unreported quota windows without treating them as zero', () => {
  assert.deepEqual(parseUsage(usage([{ name: 'Gemini Models', buckets: [
    { window: '5h', name: 'Five Hour Limit Remaining', remaining_fraction: -1 },
    { window: 'weekly', name: 'Weekly Limit Remaining', remaining_fraction: null },
  ] }])), []);
  assert.throws(() => parseUsage('{"usage":{"total_tokens":0}}'), { code: 'bad_output' });
});

test('classifies CLI failures without returning raw diagnostics', () => {
  const failures = [
    [{ message: 'Failed to fetch server config: EOF' }, 'network'],
    ['request failed: read tcp: connection reset by peer', 'network'],
    [{ code: 'UNAVAILABLE', message: 'Service temporarily offline' }, 'service_unavailable'],
    [{ code: 429, message: 'Request limit exceeded' }, 'rate_limited'],
    [{ code: 403, message: 'Request denied after an earlier EOF' }, 'access_denied'],
    [{ code: 'UNAUTHENTICATED', message: 'Please sign in first' }, 'sign_in'],
  ];
  for (const [error, code] of failures) {
    assert.throws(() => parseUsage(JSON.stringify({ status: 'ERROR', error })), { code, message: code });
  }
});

test('permits only a local dashboard refresh authenticated by its page token', async (t) => {
  let reads = 0;
  const server = await startServer({ port: 0, readQuota: async () => {
    reads += 1;
    return [{ name: 'Gemini Models', windows: [] }];
  } });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}/antigravity-quota/`;
  const api = new URL('refresh', base);

  const page = await fetch(base);
  assert.equal(page.status, 200);
  const token = /name="quota-token" content="([a-f0-9]{64})"/.exec(await page.text())?.[1];
  assert.ok(token);
  assert.equal((await fetch(api, { method: 'POST', headers: { Origin: 'null' } })).status, 403);
  assert.equal((await fetch(api, { method: 'POST', headers: { Origin: 'https://example.com', 'X-Quota-Token': token } })).status, 403);
  assert.equal(reads, 0);

  const headers = { Origin: 'null', 'X-Quota-Token': token };
  const response = await fetch(api, { method: 'POST', headers });
  assert.equal(response.headers.get('access-control-allow-origin'), 'null');
  assert.equal(response.status, 200);
  assert.equal((await response.json()).groups[0].name, 'Gemini Models');
  assert.equal((await fetch(api, { method: 'POST', headers })).status, 429);
  assert.equal(reads, 1);
});
