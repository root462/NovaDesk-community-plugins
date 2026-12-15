import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const pkg = JSON.parse(read('package.json'));

function dataUrlBase64(value) {
  const match = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(String(value ?? ''));
  assert.ok(match, 'expected a PNG data URL');
  return match[1];
}

test('package metadata exposes the NovaDesk agent entry', () => {
  assert.equal(pkg.type, 'module');
  assert.equal(pkg.novadesk.agent, './bruno.agent.mjs');
  assert.equal(pkg.novadesk.format, 'json');
  assert.equal(pkg.novadesk.model, 'model');
  assert.ok(pkg.files.includes('bruno.agent.mjs'));
  assert.equal(fs.existsSync(path.join(root, pkg.novadesk.agent)), true);
});

test('package and agent use the packaged Bruno icon', () => {
  const expected = dataUrlBase64(pkg.novadesk.icon);
  assert.equal(expected, fs.readFileSync(path.join(root, 'assets', 'bruno-24.png')).toString('base64'));

  const agent = read('bruno.agent.mjs');
  const match = /icon: '(data:image\/png;base64,[^']+)'/.exec(agent);
  assert.ok(match, 'agent icon not found');
  assert.equal(dataUrlBase64(match[1]), expected);
});
