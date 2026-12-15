import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import http from 'node:http';
import { syncBuiltinESMExports } from 'node:module';
import { join, parse } from 'node:path';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import plugin from '../index.mjs';
import { requireSession, sessionSocket, signIn } from '../transport.mjs';

const profile = '141baa58-2855-4aed-a6ba-3a2a8f34b41b';

test('socket errors preserve the error code without exposing the session identifier', async t => {
  t.mock.method(http, 'request', () => {
    const request = new PassThrough();
    queueMicrotask(() => request.destroy(Object.assign(new Error('connect EACCES ' + profile + '.sock'), { code: 'EACCES' })));
    return request;
  });
  const hooks = await plugin();
  const auth = { type: 'api', key: profile, metadata: { signedInAt: String(Date.now()) } };
  await assert.rejects(hooks.provider.models({}, { auth }), error =>
    error.code === 'EACCES' && !error.message.includes(profile));
});

test('sign-in identifies a companion launch rejected before a child exists', async t => {
  const spawn = t.mock.method(childProcess, 'spawn', () => {
    throw Object.assign(new Error('spawn UNKNOWN'), { code: 'UNKNOWN' });
  });
  syncBuiltinESMExports();
  try {
    const expected = process.platform === 'win32' ? /companion.*UNKNOWN.*Code Integrity/ : /companion.*UNKNOWN/;
    await assert.rejects(signIn(profile, 'modern'), expected);
  } finally {
    spawn.mock.restore();
    syncBuiltinESMExports();
  }
});

test('frontend choices share one provider account', async () => {
  const hooks = await plugin();
  const config = {};
  hooks.config(config);
  assert.deepEqual(Object.keys(config.provider), ['xipu-ai']);
  assert.equal(hooks.auth.provider, hooks.provider.id);
  assert.equal(hooks.auth.single, true);
  assert.deepEqual(hooks.auth.methods.map(method => method.label), [
    'Sign in using /chat (modern, recommended)', 'Sign in using /v3/chat (legacy)'
  ]);
});

test('local session endpoints match the native companion', () => {
  assert.equal(sessionSocket(profile, 'win32'), String.raw`\\.\pipe\novadesk-xipu-dc0b64b746942176c34963919c2dc080`);
  assert.equal(sessionSocket(profile, 'darwin', '/fixture', {}), join('/fixture', 'Library', 'Caches', 'XIPU-NovaDesk', profile + '.sock'));
  const cache = join(parse(process.cwd()).root, 'fixture-cache');
  assert.equal(sessionSocket(profile, 'linux', '/fixture', { XDG_CACHE_HOME: cache }), join(cache, 'XIPU-NovaDesk', profile + '.sock'));
  assert.equal(sessionSocket(profile, 'linux', '/fixture', { XDG_CACHE_HOME: 'relative' }), join('/fixture', '.cache', 'XIPU-NovaDesk', profile + '.sock'));
  for (const malformed of ['../profile', '', profile + '/next']) assert.throws(() => sessionSocket(malformed));
});

test('only a current signed-in API profile can reach the companion', () => {
  const metadata = { signedInAt: String(Date.now()) };
  assert.equal(requireSession({ type: 'api', key: profile, metadata }), profile);
  for (const auth of [{ type: 'oauth', key: profile, metadata }, { type: 'api', key: profile, metadata: { signedInAt: String(Date.now() + 60_000) } }]) {
    assert.throws(() => requireSession(auth), { signIn: 'expired' });
  }
});

test('string and Request inputs normalize GET and POST before routing', async () => {
  const hooks = await plugin();
  let lookups = 0;
  const { fetch } = await hooks.auth.loader(() => { lookups++; });
  for (const [path, method] of [['models', 'gEt'], ['responses', 'post']]) {
    const url = 'https://xipu.invalid/v1/' + path;
    assert.equal((await fetch(url, { method })).status, 401);
    assert.equal((await fetch(new Request(url, { method }))).status, 401);
  }
  assert.equal((await fetch('https://xipu.invalid/v1/responses', { method: 'poſt' })).status, 400);
  assert.equal(lookups, 4);
});
