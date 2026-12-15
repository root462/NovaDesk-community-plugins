import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createMarket, versionId } from '../src/market.mjs';

const id = 'ver_12345678';

test('version identifiers reject URLs, traversal and malformed IDs', () => {
  assert.equal(versionId(id), id);
  for (const value of ['', null, '../themes', 'ver_ABCDEF12', 'ver_1234567', `ver_${'a'.repeat(65)}`, `${id}&url=https://example.com`]) {
    assert.throws(() => versionId(value), /ID/);
  }
});

test('market search preserves encoding, pagination and official sort names', async () => {
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async (url, options) => {
      const parsed = new URL(url);
      assert.equal(parsed.origin, 'https://api.dreamskin.cc');
      assert.equal(parsed.searchParams.get('q'), '晨雾 & 夜景');
      assert.equal(parsed.searchParams.get('offset'), '18');
      assert.equal(parsed.searchParams.get('sort'), 'popular');
      assert.equal(options.redirect, 'error');
      return Response.json({ items: [], total: 0, offset: 18, limit: 18 });
    };
    const market = createMarket({});
    const result = await market.list(new URLSearchParams({ q: '晨雾 & 夜景', offset: '18', sort: 'popular' }));
    assert.deepEqual(result.items, []);
    await assert.rejects(market.list(new URLSearchParams({ sort: 'latest' })), /无效/);
    await assert.rejects(market.list(new URLSearchParams({ offset: '-1' })), /无效/);
  } finally { globalThis.fetch = original; }
});

test('download verifies bytes and SHA before import, deduplicates concurrent work, removes temporary archives', async () => {
  const original = globalThis.fetch;
  const data = Buffer.from('verified archive payload');
  let importedPath;
  let imports = 0;
  let requests = 0;
  try {
    globalThis.fetch = async (url) => {
      requests++;
      if (url.endsWith('/download')) return new Response(data, { headers: { 'content-length': String(data.length) } });
      return Response.json({ id, name: '示例', packageBytes: data.length, packageSha256: createHash('sha256').update(data).digest('hex') });
    };
    const market = createMarket({
      async importArchive(path, metadata) {
        imports++;
        importedPath = path;
        assert.deepEqual(await readFile(path), data);
        assert.equal(metadata.packageBytes, data.length);
        return { id: 'theme-id' };
      },
    });
    const [first, second] = await Promise.all([market.download(id), market.download(id)]);
    assert.equal(first.id, 'theme-id');
    assert.deepEqual(second, first);
    assert.equal(imports, 1);
    assert.equal(requests, 2);
    await assert.rejects(readFile(importedPath), { code: 'ENOENT' });
  } finally { globalThis.fetch = original; }
});

test('corrupt and truncated archives cannot reach the importer', async () => {
  const original = globalThis.fetch;
  try {
    let imports = 0;
    const market = createMarket({ importArchive: async () => { imports++; } });
    for (const payload of ['bad', 'x']) {
      globalThis.fetch = async url => url.endsWith('/download')
        ? new Response(payload)
        : Response.json({ id, packageBytes: 3, packageSha256: '0'.repeat(64) });
      await assert.rejects(market.download(id), /完整性/);
    }
    assert.equal(imports, 0);
  } finally { globalThis.fetch = original; }
});

test('invalid metadata and non-image thumbnail responses fail closed', async () => {
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async () => Response.json({ id, packageBytes: 33 * 1024 * 1024, packageSha256: '0'.repeat(64) });
    await assert.rejects(createMarket({}).download(id), /大小/);
    globalThis.fetch = async () => new Response('<script>', { headers: { 'content-type': 'text/html' } });
    await assert.rejects(createMarket({}).thumbnail(id), /缩略图/);
  } finally { globalThis.fetch = original; }
});
