import test from 'node:test';
import assert from 'node:assert/strict';
import { cp, mkdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from '@playwright/test';
import { fixture } from '../helpers.mjs';

test('installed plugin imports and previews Markdown with hoisted runtime dependencies', { timeout: 30000 }, async context => {
  const root = await fixture(context, { 'project/AGENTS.md': '# Installed **rules**' });
  const installed = path.join(root, 'node_modules', 'novadesk-project-rules');
  await mkdir(installed, { recursive: true });
  for (const name of ['package.json', 'index.mjs', 'src', 'page']) {
    await cp(new URL('../../' + name, import.meta.url), path.join(installed, name), { recursive: true, filter: source => !/runtime-\d+\.js$/.test(source) });
  }
  for (const name of ['marked', 'dompurify']) {
    const source = path.dirname(path.dirname(fileURLToPath(import.meta.resolve(name))));
    await cp(source, path.join(root, 'node_modules', name), { recursive: true });
  }
  await assert.rejects(stat(path.join(installed, 'node_modules')), { code: 'ENOENT' });
  assert.equal(typeof (await import(pathToFileURL(path.join(installed, 'index.mjs')))).default, 'function');
  const { createWorkspace } = await import(pathToFileURL(path.join(installed, 'src/server/workspace.mjs')));
  const { startService } = await import(pathToFileURL(path.join(installed, 'src/server/lifecycle.mjs')));
  const workspace = await createWorkspace({ stateDir: path.join(root, 'state'), sourceLoader: async () => ({ records: [{ path: path.join(root, 'project'), source: 'library', last: '' }], sources: [] }) });
  const service = await startService({ port: 0, workspace });
  let browser;
  context.after(async () => { await browser?.close(); await service.close(); });
  for (const [route, name] of [['vendor/marked.js', 'marked'], ['vendor/purify.js', 'dompurify']]) {
    const response = await fetch(service.url + route, { headers: { Origin: 'null' } });
    assert.equal(response.status, 200, route);
    assert.match(response.headers.get('content-type'), /javascript/);
    assert.equal(response.headers.get('access-control-allow-origin'), 'null');
    assert.equal(await response.text(), await readFile(new URL(import.meta.resolve(name)), 'utf8'));
    assert.equal((await fetch(service.url + route, { headers: { Origin: 'https://evil.example' } })).status, 403);
  }
  assert.equal((await fetch(service.url + 'vendor/unknown.js')).status, 404);
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage();
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(service.url);
  await page.locator('#projects button.project').first().click();
  await page.locator('#source').waitFor({ state: 'visible' });
  await page.getByRole('button', { name: '预览', exact: true }).click();
  assert.equal(await page.locator('#preview strong').textContent(), 'rules');
  await page.getByRole('button', { name: '源码', exact: true }).click();
  await page.locator('#source').fill('<img src="https://invalid.example/a.png" onerror="window.injected=1">\n[bad](javascript:alert(1))');
  await page.getByRole('button', { name: '预览', exact: true }).click();
  assert.equal(await page.locator('#preview img,#preview [href],#preview [onerror]').count(), 0);
  assert.equal(await page.evaluate(() => window.injected), undefined);
  assert.deepEqual(errors, []);
});
