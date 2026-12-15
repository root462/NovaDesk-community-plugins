import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium, expect } from '@playwright/test';
import { fixture } from '../helpers.mjs';
import { createWorkspace } from '../../src/server/workspace.mjs';
import { startService } from '../../src/server/lifecycle.mjs';

async function setup(context) {
  const first = await fixture(context, { 'AGENTS.md': '# First' });
  const second = await fixture(context, { 'CLAUDE.md': '# Second' });
  const stateDir = await fixture(context);
  const sourceLoader = async () => ({ records: [first, second].map(root => ({ path: root, source: 'library', last: '' })), sources: [] });
  let service = await startService({ port: 0, workspace: await createWorkspace({ stateDir, sourceLoader }) });
  const port = service.port;
  const parent = createServer((request, response) => {
    response.setHeader('content-type', 'text/html');
    response.end(`<iframe sandbox="allow-scripts" width="1400" height="900" src="${service.url}"></iframe>`);
  });
  await new Promise(resolve => parent.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  context.after(async () => { await browser.close(); await service.close(); await new Promise(resolve => parent.close(resolve)); });
  const page = await browser.newPage(); page.setDefaultTimeout(5000);
  const failures = [];
  page.on('requestfailed', request => failures.push(request.failure()?.errorText));
  await page.goto(`http://127.0.0.1:${parent.address().port}/`);
  const frame = page.frameLocator('iframe');
  await expect(frame.locator('#projects button.project')).toHaveCount(2);
  await expect(frame.locator('#refresh')).toBeEnabled();
  const choose = async (root, content) => {
    await frame.locator('#projects button.project').filter({ hasText: path.basename(root) }).click();
    await expect(frame.locator('#source')).toHaveValue(content);
  };
  const restart = async () => {
    const closing = service.close();
    service.server.closeAllConnections();
    await closing;
    service = await startService({ port, workspace: await createWorkspace({ stateDir, sourceLoader }) });
  };
  return { page, frame, first, second, failures, choose, restart };
}

test('repeated project switching survives a host restart through an explicit clean reconnect', { timeout: 40000 }, async context => {
  const { frame, first, second, failures, choose, restart } = await setup(context);
  for (let round = 0; round < 6; round += 1) {
    await choose(first, '# First');
    await choose(second, '# Second');
  }
  await restart();
  await frame.locator('#projects button.project').filter({ hasText: path.basename(first) }).click();
  await expect(frame.locator('#notice')).toContainText('服务已变更');
  await expect(frame.locator('#reconnect')).toBeVisible();
  assert.equal(failures.length, 0, 'expired-token errors must not be hidden by CORS');
  await frame.locator('#reconnect').click();
  await expect(frame.locator('#projects button.project')).toHaveCount(2);
  await expect(frame.locator('#reconnect')).toBeHidden();
  await choose(first, '# First');
  assert.equal(await readFile(path.join(first, 'AGENTS.md'), 'utf8'), '# First');
});

test('reconnect preserves a dirty buffer until explicit discard and does not offer stale-session saves', { timeout: 30000 }, async context => {
  const { frame, first, choose, restart } = await setup(context);
  await choose(first, '# First');
  await frame.locator('#source').fill('# Unsaved retained');
  await restart();
  await frame.locator('[data-view="changes"]').click();
  await expect(frame.locator('#reconnect')).toBeVisible();
  await expect(frame.locator('#save')).toBeDisabled();
  await frame.locator('#reconnect').click();
  await expect(frame.locator('#reconnect-confirm')).toBeVisible();
  await frame.locator('#reconnect-confirm button[value="cancel"]').click();
  assert.equal(await frame.locator('#source').inputValue(), '# Unsaved retained');
  assert.equal(await readFile(path.join(first, 'AGENTS.md'), 'utf8'), '# First');
  await frame.locator('#reconnect').click();
  await frame.locator('#reconnect-confirm button[value="discard"]').click();
  await expect(frame.locator('#reconnect')).toBeHidden();
  await expect(frame.locator('#refresh')).toBeEnabled();
  await choose(first, '# First');
});

test('an uncertain save cannot reconnect, release the buffer or submit a second write', { timeout: 30000 }, async context => {
  const { page, frame, first, choose } = await setup(context);
  await choose(first, '# First');
  await frame.locator('#source').fill('# Uncertain retained');
  let submissions = 0;
  await page.route('**/api/v1/projects/*/operations', route => { submissions += 1; return route.abort('failed'); });
  await frame.locator('#save').click();
  await expect(frame.locator('#file-state')).toContainText('结果待确认');
  await expect(frame.locator('#reconnect')).toBeVisible();
  await expect(frame.locator('#reconnect')).toBeDisabled();
  assert.equal(await frame.locator('#source').inputValue(), '# Uncertain retained');
  assert.equal(await readFile(path.join(first, 'AGENTS.md'), 'utf8'), '# First');
  assert.equal(submissions, 1);
});

test('a creation confirmation opened before disconnection cannot submit into the expired session', { timeout: 30000 }, async context => {
  const { page, frame, first, choose, restart } = await setup(context);
  await choose(first, '# First');
  let submissions = 0;
  await page.route('**/api/v1/projects/*/operations', route => { submissions += 1; return route.continue(); });
  await frame.locator('#new-entry').click();
  await frame.locator('#entry-name').selectOption('GEMINI.md');
  await frame.locator('#entry-picker button[value="choose"]').click();
  await expect(frame.locator('#confirm-create')).toBeVisible();
  await restart();
  await frame.locator('body').evaluate(async () => {
    const { api } = await import(new URL('assets/api.js', location.href).href);
    try { await api('/catalog'); } catch {}
  });
  await frame.locator('#confirm-create button[value="create"]').click();
  await expect(frame.locator('#reconnect')).toBeEnabled();
  await expect(frame.locator('#source')).toBeVisible();
  assert.equal(await frame.locator('#source').inputValue(), '# First');
  assert.equal(submissions, 0);
  await assert.rejects(readFile(path.join(first, 'GEMINI.md')), { code: 'ENOENT' });
});

test('an unreadable response body also offers reconnect without replaying the request', { timeout: 30000 }, async context => {
  const { page, frame, first } = await setup(context);
  const epoch = await frame.locator('meta[name="rules-epoch"]').getAttribute('content');
  let requests = 0;
  await page.route('**/api/v1/projects/*/graph', route => {
    requests += 1;
    return route.fulfill({ status: 200, headers: { 'content-type': 'application/json', 'access-control-allow-origin': 'null', 'access-control-expose-headers': 'x-rules-epoch', 'x-rules-epoch': epoch }, body: '{"partial":' });
  });
  await frame.locator('#projects button.project').filter({ hasText: path.basename(first) }).click();
  await expect(frame.locator('#reconnect')).toBeVisible();
  await expect(frame.locator('#notice')).toContainText('响应');
  assert.equal(requests, 1);
  assert.equal(await readFile(path.join(first, 'AGENTS.md'), 'utf8'), '# First');
});

test('a confirmed creation remains successful and reconnect becomes enabled if only its graph refresh disconnects', { timeout: 30000 }, async context => {
  const { page, frame, first, choose } = await setup(context);
  await choose(first, '# First');
  let submissions = 0;
  await page.route('**/api/v1/projects/*/operations', route => { submissions += 1; return route.continue(); });
  await page.route('**/api/v1/projects/*/graph', route => route.abort('failed'));
  await frame.locator('#new-entry').click();
  await frame.locator('#entry-name').selectOption('GEMINI.md');
  await frame.locator('#entry-picker button[value="choose"]').click();
  await frame.locator('#confirm-create button[value="create"]').click();
  await expect(frame.locator('#file-state')).toContainText('已保存');
  await expect(frame.locator('#reconnect')).toBeVisible();
  await expect(frame.locator('#reconnect')).toBeEnabled();
  assert.equal(await readFile(path.join(first, 'GEMINI.md'), 'utf8'), '');
  assert.equal(submissions, 1);
});
