import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeNovaDeskSummary } from '../src/native/summary-envelope.mjs';

test('NovaDesk summary transport preserves exact UTF-8 including BOM, newlines and non-ASCII', () => {
  for (const text of ['Completed command; only reply remains.', '\ufeff已完成\r\n测试 ✅\n', '  spaces  ', '']) {
    assert.equal(decodeNovaDeskSummary('novadesk1:' + Buffer.from(text).toString('base64')), text);
  }
});

test('unrelated, malformed, noncanonical and non-UTF8 envelopes remain opaque', () => {
  for (const value of [null, {}, 'ocx1:dGVzdA==', 'encrypted-opaque', 'NOVADESK1:dGVzdA==',
    'novadesk1:%%%', 'novadesk1:dGVzdA', 'novadesk1:dGVzdA===', 'novadesk1:dGVzdA==\n',
    'novadesk1:dGVzdB==', 'novadesk1:/w==']) assert.equal(decodeNovaDeskSummary(value), null);
});
