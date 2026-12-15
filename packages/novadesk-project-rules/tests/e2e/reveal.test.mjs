import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium, expect } from '@playwright/test';
import { fixture } from '../helpers.mjs';
import { createWorkspace } from '../../src/server/workspace.mjs';
import { startService } from '../../src/server/lifecycle.mjs';

async function setup(context, launch) {
  const root = await fixture(context, { 'AGENTS.md': '# Rules\n@docs/missing.md' }); const stateDir = await fixture(context);
  const workspace = await createWorkspace({ stateDir, sourceLoader: async () => ({ records: [{ path: root, source: 'library', last: '' }], sources: [] }), revealOptions: { launch } });
  const service = await startService({ port: 0, workspace }); const browser = await chromium.launch({ channel: 'chrome', headless: true });
  context.after(async () => { await browser.close(); await service.close(); });
  const page = await browser.newPage(); page.setDefaultTimeout(5000);
  await page.goto(service.url); await page.locator('#projects button.project').first().click();
  await expect(page.locator('#source')).toHaveValue('# Rules\n@docs/missing.md');
  return { page, root };
}

test('Explorer action preserves the dirty buffer and suppresses repeated dispatch while pending', { timeout: 30000 }, async context => {
  let entered; const launched = new Promise(resolve => { entered = resolve; });
  const child = new EventEmitter(); child.unref = () => {}; let count = 0;
  const { page, root } = await setup(context, () => { count += 1; entered(); return child; });
  const requests = []; page.on('request', request => { if (request.url().endsWith('/reveal')) requests.push(request.postDataJSON()); });
  await page.locator('#source').fill('keep this dirty buffer');
  const button = page.getByRole('button', { name: '在文件夹中显示', exact: true });
  await button.click(); await launched;
  await expect(button).toBeDisabled(); await button.evaluate(element => element.click());
  assert.equal(count, 1); assert.deepEqual(requests, [{}]);
  await expect(page.locator('#source')).toHaveValue('keep this dirty buffer'); await expect(page.locator('#unsaved')).toBeHidden();
  child.emit('spawn'); await expect(button).toBeEnabled();
  await expect(page.locator('#file-state')).toHaveText('未保存'); await expect(page.locator('#source')).toBeEditable();
  assert.equal(await readFile(path.join(root, 'AGENTS.md'), 'utf8'), '# Rules\n@docs/missing.md');
});

test('launch failure retains edits and does not automatically retry or enter a save-unknown state', { timeout: 30000 }, async context => {
  let count = 0;
  const { page } = await setup(context, () => { count += 1; const child = new EventEmitter(); queueMicrotask(() => child.emit('error', new Error('private diagnostics'))); return child; });
  await page.locator('#source').fill('unsaved after Explorer failure');
  const button = page.getByRole('button', { name: '在文件夹中显示', exact: true });
  await button.click(); await expect(page.locator('#editor-message')).toContainText('无法启动文件夹定位');
  await expect(button).toBeEnabled(); await expect(page.locator('#source')).toHaveValue('unsaved after Explorer failure');
  await expect(page.locator('#source')).toBeEditable(); await expect(page.locator('#file-state')).toHaveText('未保存');
  assert.equal(count, 1); assert.equal((await page.locator('#editor-message').innerText()).includes('private'), false);
});

test('missing targets do not provide an executable Explorer action', { timeout: 30000 }, async context => {
  const { page } = await setup(context, () => assert.fail('missing file dispatched'));
  await page.getByRole('button', { name: 'docs/missing.md', exact: true }).click();
  await expect(page.getByRole('button', { name: '在文件夹中显示', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: '创建并编辑', exact: true })).toBeVisible();
});

test('Command+S saves exactly once and confirms the persisted content', { timeout: 30000 }, async context => {
  const { page, root } = await setup(context, () => assert.fail('saving must not reveal'));
  let writes = 0;
  page.on('request', request => { if (request.method() === 'POST' && request.url().endsWith('/operations')) writes++; });
  await page.locator('#source').fill('saved with Command+S');
  await page.locator('#source').press('Meta+s');
  await expect(page.locator('#file-state')).toHaveText('已保存');
  assert.equal(await readFile(path.join(root, 'AGENTS.md'), 'utf8'), 'saved with Command+S');
  assert.equal(writes, 1);
});
