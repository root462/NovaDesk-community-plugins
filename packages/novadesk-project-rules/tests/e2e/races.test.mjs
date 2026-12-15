import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { chromium } from '@playwright/test';
import { fixture } from '../helpers.mjs';
import { createWorkspace } from '../../src/server/workspace.mjs';
import { startService } from '../../src/server/lifecycle.mjs';

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

async function openWorkspace(context) {
  const cleanups = [];
  let browser;
  let service;
  context.after(async () => {
    try { await browser?.close(); }
    finally {
      service?.server.closeAllConnections();
      await service?.close();
      for (const cleanup of cleanups.reverse()) await cleanup();
    }
  });
  const directories = { after: cleanup => cleanups.push(cleanup) };
  const first = await fixture(directories, { 'AGENTS.md': '# Original', 'CLAUDE.md': '# Claude' });
  const second = await fixture(directories, { 'GEMINI.md': '# Gemini' });
  const stateDir = await fixture(directories);
  const workspace = await createWorkspace({
    stateDir,
    sourceLoader: async () => ({
      records: [
        { path: first, source: 'library', last: '2026-11-26T00:00:00Z' },
        { path: second, source: 'library', last: '' },
      ],
      sources: [{ name: 'library', status: 'ok' }],
    }),
  });
  service = await startService({ port: 0, workspace });
  browser = await chromium.launch({ channel: 'chrome', headless: true, timeout: 10000 });
  const page = await browser.newPage();
  page.setDefaultTimeout(10000);
  page.setDefaultNavigationTimeout(10000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(service.url);
  await page.locator('#projects button.project').first().click();
  await page.getByRole('button', { name: 'AGENTS.md', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('#source').value === '# Original');
  return { page, service, first, second, errors };
}

test('reload locks input until the disk response is applied without losing later edits', { timeout: 30000 }, async context => {
  const { page, errors } = await openWorkspace(context);
  const entered = deferred();
  const release = deferred();
  await page.route('**/documents/*', async route => {
    const response = await route.fetch();
    entered.resolve();
    await release.promise;
    await route.fulfill({ response });
  });
  await page.locator('#reload-file').click();
  await entered.promise;
  assert.equal(await page.locator('#source').isEditable(), false);
  await page.locator('#source').focus();
  await page.keyboard.type('should not be inserted');
  assert.equal(await page.locator('#source').inputValue(), '# Original');
  release.resolve();
  await page.waitForFunction(() => !document.querySelector('#source').readOnly && document.querySelector('#file-state').textContent === '已保存');
  await page.locator('#source').fill('# New unsaved');
  assert.equal(await page.locator('#source').inputValue(), '# New unsaved');
  assert.equal(await page.locator('#file-state').innerText(), '未保存');
  assert.deepEqual(errors, []);
});

test('POST 500 queries the original operation and a missing record keeps the editor locked', { timeout: 30000 }, async context => {
  const { page, service, first, errors } = await openWorkspace(context);
  const submitted = [];
  const polled = [];
  await page.route('**/operations', async route => {
    submitted.push(route.request().postDataJSON().operationId);
    await route.fulfill({ status: 500, headers: { 'content-type': 'application/json', 'x-rules-epoch': service.epoch }, body: JSON.stringify({ error: 'io-error', message: 'Upstream outcome unavailable' }) });
  });
  await page.route('**/operations/*', async route => {
    polled.push(new URL(route.request().url()).pathname.split('/').at(-1));
    await route.fulfill({ status: 404, headers: { 'content-type': 'application/json', 'x-rules-epoch': service.epoch }, body: JSON.stringify({ error: 'unknown-operation', message: 'Record unavailable, outcome unknown' }) });
  });
  await page.locator('#source').fill('# Keep this buffer');
  await page.locator('#save').click();
  await page.waitForFunction(() => document.querySelector('#file-state').textContent.includes('结果待确认'));
  assert.equal(submitted.length, 1);
  assert.deepEqual(polled, submitted);
  assert.equal(await page.locator('#source').inputValue(), '# Keep this buffer');
  assert.equal(await page.locator('#source').isEditable(), false);
  assert.equal(await page.locator('#save').isDisabled(), true);
  await page.keyboard.press('Control+s');
  await page.getByRole('button', { name: 'CLAUDE.md', exact: true }).click();
  await page.locator('#projects button.project').nth(1).click();
  assert.equal(await page.locator('#file-path').innerText(), 'AGENTS.md');
  assert.equal(await page.locator('#unsaved').evaluate(dialog => dialog.open), false);
  assert.equal(await page.locator('#source').inputValue(), '# Keep this buffer');
  assert.equal(submitted.length, 1);
  assert.equal(await readFile(path.join(first, 'AGENTS.md'), 'utf8'), '# Original');
  assert.deepEqual(errors, []);
});

for (const trigger of ['refresh', 'save']) {
  test(`late ${trigger} graph response cannot replace a newly selected project's rules`, { timeout: 30000 }, async context => {
    const { page, second, errors } = await openWorkspace(context);
    const entered = deferred();
    const release = deferred();
    const fulfilled = deferred();
    let held = false;
    await page.route('**/graph', async route => {
      if (held) return route.continue();
      held = true;
      const response = await route.fetch();
      entered.resolve();
      await release.promise;
      await route.fulfill({ response });
      fulfilled.resolve();
    });
    if (trigger === 'save') {
      await page.locator('#source').fill('# Saved before switching');
      await page.locator('#save').click();
    } else await page.locator('#refresh').click();
    await entered.promise;
    await page.locator('#projects button.project').nth(1).click();
    await page.getByRole('button', { name: 'GEMINI.md', exact: true }).waitFor();
    const lateResponse = page.waitForResponse(response => response.url().endsWith('/graph'));
    release.resolve();
    await fulfilled.promise;
    await (await lateResponse).finished();
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.equal(await page.locator('#project-path').innerText(), second);
    assert.deepEqual(await page.locator('#rules button').evaluateAll(buttons => buttons.map(button => button.getAttribute('aria-label'))), ['GEMINI.md']);
    await page.getByRole('button', { name: 'GEMINI.md', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('#source').value === '# Gemini');
    assert.deepEqual(errors, []);
  });
}
