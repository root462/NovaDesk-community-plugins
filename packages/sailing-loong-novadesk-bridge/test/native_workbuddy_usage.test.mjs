// Regression from the native routing trace and free-window contracts.
import { expect, test } from 'bun:test';
import { appendFile, cp, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

test('WorkBuddy preserves a routed reset when the saved account differs only in case', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'loongpass-workbuddy-usage-'));
  try {
    const runtime = process.env.LOONGPASS_USAGE_RUNTIME ?? resolve('runtime');
    await cp(join(runtime, 'vendor/plugins/workbuddy'), join(directory, 'workbuddy'), { recursive: true });
    const { _internal: { routingRefusalRows, freeWindowOf } } = await import(pathToFileURL(join(directory, 'workbuddy/index.mjs')).href);
    const account = 'mixed-CASE@example.COM';
    const now = Date.parse('2026-11-02T12:30:00+08:00');
    const trace = JSON.stringify({
      time: '2026-11-02T12:00:00+08:00',
      order: [{ id:'wb-me', provider:'workbuddy-ai', who:'Mixed-Case@Example.com' }],
      tries: [{ id:'wb-me', provider:'workbuddy-ai', model:'deepseek-v4.1-flash', status:429,
        start:'2026-11-02T12:00:01+08:00', error:'reset at 2026-11-02 19:17:02 UTC+8',
        rest:{ by:'resets', key:'workbuddy-ai@mixed-case@example.com/deepseek-v4.1-flash', until:'2026-11-02T19:17:02+08:00' } }],
    });
    const refused = await routingRefusalRows('', false, now, account, undefined, trace);
    expect(refused).toHaveLength(1);
    const answered = { provider:'workbuddy-ai', providerAccount:account, model:'deepseek-v4.1-flash',
      t:'2026-11-02T02:00:00+08:00', status:200, in:1, cache_read:0, out:0 };
    const window = freeWindowOf([answered, ...refused], account, now);
    expect(window).toMatchObject({ refused:true, used:100, resetsAt:'2026-11-02T11:17:02.000Z' });
    expect(window.amount).toBeUndefined();
    expect(window.limit).toBeUndefined();
    expect(window.aside).toBeUndefined();
    // A sibling account cannot inherit that reset.
    expect(freeWindowOf(refused, 'another@example.invalid', now)).toBeNull();
  } finally {
    await rm(directory, { recursive:true, force:true });
  }
});

// WorkBuddy 0.2.57 reads novadesk's usage ledger once for every account and, when calls are appended,
// reads on from where it stopped. The free window read that way must count the same absolute tokens
// as the whole ledger, for each account.
test('WorkBuddy counts the same free window from a ledger it reads on as from the whole ledger', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'loongpass-workbuddy-ledger-'));
  try {
    const runtime = process.env.LOONGPASS_USAGE_RUNTIME ?? resolve('runtime');
    await cp(join(runtime, 'vendor/plugins/workbuddy'), join(directory, 'workbuddy'), { recursive: true });
    const { _internal } = await import(pathToFileURL(join(directory, 'workbuddy/index.mjs')).href);
    const ledger = join(directory, 'usage.jsonl');
    const mine = 'ledger@example.invalid', theirs = 'other@example.invalid';
    const t0 = Date.parse('2026-11-02T02:00:00Z'), now = t0 + 30 * 60_000;
    const call = (minutes, tokens, account) => JSON.stringify({ provider: 'workbuddy-ai', providerAccount: account,
      model: 'deepseek-v4.1-flash', t: new Date(t0 + minutes * 60_000).toISOString(), status: 200, in: tokens, cache_read: 0, out: 0 });
    const windowOf = async (account) => {
      const rows = await _internal.freeWindowRows(account, now, directory, {}, join(directory, 'nohome'));
      return _internal.freeWindowOf(rows, account, now);
    };
    const { cap } = _internal.FREE_WINDOW_AI;
    await writeFile(ledger, [call(0, 1000, mine), call(1, 2000, theirs), call(2, 3000, mine)].join('\n') + '\n');
    const reads = { ..._internal.ledgerReads };
    expect(await windowOf(mine)).toMatchObject({ amount: 4000, used: (100 * 4000) / cap, limit: cap, resetsAt: new Date(t0 + _internal.FREE_WINDOW_SPAN).toISOString() });
    // The other account's window comes from the same read of the ledger.
    expect(await windowOf(theirs)).toMatchObject({ amount: 2000, used: (100 * 2000) / cap });
    expect(_internal.ledgerReads.count).toBe(reads.count + 1);
    expect(_internal.ledgerReads.appended).toBe(reads.appended);
    // Calls appended since are read on, and each window counts them exactly.
    await appendFile(ledger, [call(3, 500, mine), call(4, 250, theirs)].join('\n') + '\n');
    expect(await windowOf(mine)).toMatchObject({ amount: 4500, used: (100 * 4500) / cap });
    expect(await windowOf(theirs)).toMatchObject({ amount: 2250, used: (100 * 2250) / cap });
    expect(_internal.ledgerReads.count).toBe(reads.count + 1);
    expect(_internal.ledgerReads.appended).toBe(reads.appended + 1);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('WorkBuddy ignores unrelated NovaDesk ledgers even with a matching account label', async () => {
  const directory = await mkdtemp(join(tmpdir(),'loongpass-workbuddy-external-'));
  try {
    const { mkdir } = await import('node:fs/promises');
    const { _internal } = await import(pathToFileURL(resolve('runtime/vendor/plugins/workbuddy/index.mjs')).href);
    const user = 'fixture@example.invalid';
    const profile = join(directory,'external');
    const paths = [join(profile,'novadesk'),join(profile,'.config','novadesk')];
    const now = Date.now();
    for (const path of paths) {
      await mkdir(path,{recursive:true});
      await writeFile(join(path,'usage.jsonl'), JSON.stringify({provider:'workbuddy-ai',providerAccount:user,
        model:'deepseek-v4.1-flash',status:200,in:500,t:new Date(now-500).toISOString()}) + '\n');
    }
    const before = _internal.ledgerReads.count;
    expect(await _internal.freeWindowRows(user,now,directory,{XDG_CONFIG_HOME:profile},profile)).toBeNull();
    expect(_internal.ledgerReads.count).toBe(before);
  } finally {
    await rm(directory,{recursive:true,force:true});
  }
});
