import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('plugin has a local page, service declaration and side-effect-free import', async () => {
  const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url)));
  assert.equal(manifest.type, 'module');
  assert.equal(manifest.novadesk.page.file, 'page/index.html');
  assert.equal(manifest.novadesk.page.service.option, 'servicePort');
  const plugin = await import('../index.mjs');
  assert.equal(typeof plugin.default, 'function');
});

test('the root manifest can be classified as a GitHub-discovered page with a runtime', async () => {
  const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url)));
  assert.ok(manifest.keywords.includes('novadesk-plugin'));
  assert.ok(manifest.keywords.includes('novadesk-page'));
  assert.match(manifest.name, /^[a-z0-9][a-z0-9-]*$/);
  assert.match(manifest.repository.url, /^https:\/\/github\.com\/[^/]+\/[^/]+\.git$/);
  assert.ok(manifest.license);
  await readFile(new URL('../' + manifest.main, import.meta.url));
  await readFile(new URL('../' + manifest.novadesk.page.file, import.meta.url));
});

test('the public GitHub release includes the approved MIT grant without enabling npm publication', async () => {
  const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url)));
  assert.equal(manifest.license, 'MIT');
  assert.equal(manifest.private, true);
  const license = await readFile(new URL('../LICENSE', import.meta.url), 'utf8');
  assert.ok(license.includes('MIT License'));
  assert.ok(license.includes('Copyright (c) 2026 liangddyy'));
  assert.ok(license.includes('Permission is hereby granted, free of charge'));
});

test('Git installation downloads runtime dependencies without lifecycle scripts or missing bundles', async () => {
  const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url)));
  assert.equal(manifest.bundledDependencies, undefined);
  assert.equal(manifest.bundleDependencies, undefined);
  assert.equal(manifest.dependencies.marked, '18.3.0');
  assert.equal(manifest.dependencies.dompurify, '3.5.0');
  for (const name of ['preinstall', 'install', 'postinstall', 'prepare']) assert.equal(manifest.scripts[name], undefined);
});
