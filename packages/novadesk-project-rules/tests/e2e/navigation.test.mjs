import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { chromium, expect } from '@playwright/test';
import { fixture } from '../helpers.mjs';
import { createWorkspace } from '../../src/server/workspace.mjs';
import { startService } from '../../src/server/lifecycle.mjs';

async function setup(context, projects, graphPatch) {
  const roots = [];
  for (const files of projects) roots.push(await fixture(context, files));
  const stateDir = await fixture(context);
  const workspace = await createWorkspace({ stateDir, sourceLoader: async () => ({ records: roots.map(root => ({ path: root, source: 'library', last: '' })), sources: [{ name: 'library', status: 'ok' }] }) });
  const service = await startService({ port: 0, workspace });
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  context.after(async () => { await browser.close(); await service.close(); });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  if (graphPatch) {
    await page.route('**/api/v1/projects/*/graph', async route => {
      const response = await route.fetch();
      const graph = await response.json();
      await route.fulfill({ response, json: graphPatch(graph) });
    });
  }
  await page.goto(service.url);
  await expect(page.locator('#projects button.project')).toHaveCount(roots.length);
  await expect(page.locator('#refresh')).toBeEnabled();
  return { page, roots, errors };
}

async function selectProject(page, root) {
  await page.locator('#projects button.project').filter({ hasText: path.basename(root) }).click();
  await expect(page.locator('#project-path')).toHaveText(root);
  await page.locator('#rules button[aria-label]').first().waitFor({ state: 'attached' });
}

function ruleButton(page, relative) {
  return page.locator('#rules button[aria-label=' + JSON.stringify(relative) + ']').first();
}

async function openRule(page, relative) {
  const button = ruleButton(page, relative);
  const folders = await button.locator('xpath=ancestor::details').all();
  for (const folder of folders) {
    if (!await folder.evaluate(element => element.open)) await folder.locator(':scope > summary').click();
  }
  await button.click();
  await expect(page.locator('#file-path')).toHaveText(relative);
  await expect(page.locator('#source')).toBeVisible();
}

async function openRelations(page) {
  const toggle = page.locator('#relations-toggle');
  if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click();
  await expect(page.locator('#relations')).toBeVisible();
}

test('project selection automatically opens the first readable preferred entry', { timeout: 60000 }, async context => {
  const cases = [
    { files: { 'AGENTS.md': '# Agents', 'CLAUDE.md': '# Claude', 'GEMINI.md': '# Gemini', 'src/AGENTS.md': '# Nested' }, expected: 'AGENTS.md', content: '# Agents' },
    { files: { 'CLAUDE.md': '# Claude', 'GEMINI.md': '# Gemini', 'src/AGENTS.md': '# Nested' }, expected: 'CLAUDE.md', content: '# Claude' },
    { files: { 'GEMINI.md': '# Gemini', 'src/AGENTS.md': '# Nested' }, expected: 'GEMINI.md', content: '# Gemini' },
    { files: { 'AGENTS.md': 'x'.repeat(1024 * 1024 + 1), 'CLAUDE.md': '# Readable fallback', 'GEMINI.md': '# Gemini' }, expected: 'CLAUDE.md', content: '# Readable fallback' },
  ];
  const { page, roots, errors } = await setup(context, cases.map(item => item.files));
  for (const [index, item] of cases.entries()) {
    await selectProject(page, roots[index]);
    await expect(page.locator('#file-path')).toHaveText(item.expected);
    await expect(page.locator('#source')).toHaveValue(item.content);
  }
  assert.deepEqual(errors, []);
});

test('directory navigation deduplicates documents, keeps leaf names and folds real folders', { timeout: 40000 }, async context => {
  const { page, roots, errors } = await setup(context, [{
    'AGENTS.md': '# Rules\n@docs/shared.md\n@docs/checks/guide.md\n@docs/missing.md\n@../outside.md\n`docs/*.md`',
    'CLAUDE.md': '@docs/shared.md\n@docs/checks/guide.md',
    'docs/shared.md': '@../AGENTS.md',
    'docs/checks/guide.md': '# Guide',
  }]);
  await selectProject(page, roots[0]);
  await expect(page.locator('#rules button[aria-label="docs/shared.md"]')).toHaveCount(1);
  await expect(page.locator('#rules button[aria-label="AGENTS.md"]')).toHaveCount(1);
  await expect(page.locator('#rules button[aria-label="docs/checks/guide.md"]')).toHaveCount(1);
  await expect(page.locator('#rules button[aria-label="docs/missing.md"]')).toHaveCount(1);
  const shared = ruleButton(page, 'docs/shared.md');
  assert.equal((await shared.textContent()).trim(), 'shared.md');
  assert.equal((await ruleButton(page, 'docs/checks/guide.md').textContent()).trim(), 'guide.md');
  const labels = await page.locator('#rules button[aria-label]').evaluateAll(buttons => buttons.map(button => button.getAttribute('aria-label')));
  assert.equal(new Set(labels).size, labels.length);
  assert.equal(labels.some(label => label.includes('outside.md') || label.includes('*.md')), false);
  const folder = shared.locator('xpath=ancestor::details[1]');
  await expect(folder).toHaveCount(1);
  if (!await folder.evaluate(element => element.open)) await folder.locator(':scope > summary').click();
  await expect(shared).toBeVisible();
  await folder.locator(':scope > summary').click();
  await expect(shared).toBeHidden();
  await folder.locator(':scope > summary').click();
  await expect(shared).toBeVisible();
  assert.deepEqual(errors, []);
});

test('collapsed inline relations navigate incoming references to their exact source line', { timeout: 40000 }, async context => {
  const { page, roots, errors } = await setup(context, [{
    'AGENTS.md': '# Rules\n\n@docs/shared.md\n@../outside.md\n`docs/*.md`',
    'CLAUDE.md': '# Claude\n\n[Shared](docs/shared.md)',
    'docs/shared.md': '# Shared\n\n@nested.md',
    'docs/nested.md': '# Nested',
  }]);
  await selectProject(page, roots[0]);
  await expect(page.locator('#relations-toggle')).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('#relations')).toBeHidden();
  await openRule(page, 'docs/shared.md');
  await openRelations(page);
  const panel = page.locator('#relations');
  assert.equal(await panel.evaluate(element => Boolean(element.closest('dialog'))), false);
  await expect(panel).toContainText('引用');
  await expect(panel).toContainText('被引用');
  await expect(panel).toContainText('docs/nested.md');
  await expect(panel).toContainText('CLAUDE.md');
  const incoming = panel.getByRole('button').filter({ hasText: 'AGENTS.md' }).first();
  await expect(incoming).toContainText(/第\s*3\s*行|:3\b|L3\b/);
  await incoming.click();
  await expect(page.locator('#file-path')).toHaveText('AGENTS.md');
  await expect(page.locator('#source')).toBeFocused();
  await expect.poll(() => page.locator('#source').evaluate(element => element.value.slice(0, element.selectionStart).split('\n').length)).toBe(3);
  await openRelations(page);
  await expect(panel).toContainText('../outside.md');
  await expect(panel).toContainText('*.md');
  await expect(panel.getByRole('button').filter({ hasText: /outside\.md|\*\.md/ })).toHaveCount(0);
  assert.deepEqual(errors, []);
});

test('canceling relation navigation keeps the one dirty document and original disk content', { timeout: 40000 }, async context => {
  const original = '# Shared\n\nMaintain one document.';
  const { page, roots, errors } = await setup(context, [{ 'AGENTS.md': '# Rules\n\n@docs/shared.md', 'docs/shared.md': original }]);
  await selectProject(page, roots[0]);
  await openRule(page, 'docs/shared.md');
  await page.locator('#source').fill('unsaved relation navigation');
  await openRelations(page);
  await page.locator('#relations').getByRole('button').filter({ hasText: 'AGENTS.md' }).first().click();
  await expect(page.locator('#unsaved')).toBeVisible();
  await page.locator('#unsaved button[value="cancel"]').click();
  await expect(page.locator('#unsaved')).toBeHidden();
  await expect(page.locator('#file-path')).toHaveText('docs/shared.md');
  await expect(page.locator('#source')).toHaveValue('unsaved relation navigation');
  await expect(page.locator('#file-state')).toHaveText('未保存');
  assert.equal(await readFile(path.join(roots[0], 'docs/shared.md'), 'utf8'), original);
  assert.deepEqual(errors, []);
});

test('partial scans use footer disclosure and explain issue codes outside the document tree', { timeout: 40000 }, async context => {
  const explanations = {
    'entry-limit': /50[\s,，]?000|五万|目录项|目录条目/,
    'directory-depth': /目录.*(?:深|层)|层级/,
    'directory-access': /目录.*(?:无法|不可|权限|访问|失败)/,
    cancelled: /取消|中断/,
    'document-size': /1\s*(?:MiB|MB)|文档.*(?:大|大小|上限)/,
    'graph-nodes': /512|文档.*(?:数量|节点)|节点/,
    'graph-edges': /2048|引用.*(?:数量|边)|引用边/,
    'reference-depth': /引用.*(?:深|层)|递归.*(?:深|层)/,
    'graph-bytes': /16\s*(?:MiB|MB)|(?:累计|总).*(?:读取|大小)|读取.*总量/,
    'document-access': /文档.*(?:无法|不可|访问|权限|失败|变化)/,
  };
  const { page, roots, errors } = await setup(context, [{ 'AGENTS.md': '# Rules' }], graph => ({ ...graph, partial: true, issues: Object.keys(explanations) }));
  await selectProject(page, roots[0]);
  const status = page.locator('#scan-status');
  await expect(status).toHaveCount(1);
  assert.equal(await status.evaluate(element => element.tagName), 'DETAILS');
  assert.equal(await status.evaluate(element => Boolean(element.closest('footer, .column-foot'))), true);
  await expect(status.locator(':scope > summary')).toContainText('扫描未完成');
  await expect(page.locator('#rules')).not.toContainText('扫描达到限制或部分目录不可访问，以下不是完整结果。');
  if (!await status.evaluate(element => element.open)) await status.locator(':scope > summary').click();
  const description = await status.innerText();
  for (const [code, explanation] of Object.entries(explanations)) {
    assert.equal(description.includes(code), false, code + ' must not be shown as an untranslated code');
    assert.match(description, explanation, code + ' needs a concrete explanation');
  }
  assert.deepEqual(errors, []);
});

test('refresh retains the selected dirty referenced document without auto-opening the root again', { timeout: 40000 }, async context => {
  const original = '# Shared';
  const { page, roots, errors } = await setup(context, [{ 'AGENTS.md': '# Rules\n\n@docs/shared.md', 'docs/shared.md': original }]);
  await selectProject(page, roots[0]);
  await openRule(page, 'docs/shared.md');
  await page.locator('#source').fill('dirty referenced document survives refresh');
  const refreshed = page.waitForResponse(response => /\/projects\/[^/]+\/graph$/.test(response.url()) && response.request().method() === 'GET');
  await page.locator('#refresh').click();
  await refreshed;
  await expect(page.locator('#refresh')).toBeEnabled();
  await expect(page.locator('#file-path')).toHaveText('docs/shared.md');
  await expect(page.locator('#source')).toHaveValue('dirty referenced document survives refresh');
  await expect(page.locator('#file-state')).toHaveText('未保存');
  await expect(page.locator('#unsaved')).toBeHidden();
  assert.equal(await readFile(path.join(roots[0], 'docs/shared.md'), 'utf8'), original);
  assert.deepEqual(errors, []);
});

test('a refresh racing the initial project graph still opens its default document', { timeout: 30000 }, async context => {
  const { page, roots, errors } = await setup(context, [{ 'AGENTS.md': '# Default after refresh' }]);
  let entered; let release; let completed;
  const held = new Promise(resolve => { entered = resolve; });
  const gate = new Promise(resolve => { release = resolve; });
  const finished = new Promise(resolve => { completed = resolve; });
  let intercepted = false;
  await page.route('**/api/v1/projects/*/graph', async route => {
    if (intercepted) return route.continue();
    intercepted = true;
    const response = await route.fetch(); entered();
    await gate;
    await route.fulfill({ response }); completed();
  });
  await page.locator('#projects button.project').first().click();
  await held;
  await expect(page.locator('#project-path')).toHaveText(roots[0]);
  await page.locator('#refresh').click();
  await expect(page.locator('#refresh')).toBeEnabled();
  await expect(ruleButton(page, 'AGENTS.md')).toBeVisible();
  release(); await finished;
  await expect(page.locator('#source')).toBeVisible();
  await expect(page.locator('#source')).toHaveValue('# Default after refresh');
  assert.deepEqual(errors, []);
});

test('incoming source-line navigation scrolls past wrapped logical lines into the viewport', { timeout: 30000 }, async context => {
  const paragraph = 'Long context sentences must wrap without hiding the selected source reference. '.repeat(15);
  const text = Array.from({ length: 20 }, () => paragraph).join('\n') + '\n@docs/shared.md\n';
  const { page, roots, errors } = await setup(context, [{ 'AGENTS.md': text, 'docs/shared.md': '# Shared' }]);
  await selectProject(page, roots[0]);
  await openRule(page, 'docs/shared.md'); await openRelations(page);
  await page.locator('#relations').getByRole('button').filter({ hasText: 'AGENTS.md' }).first().click();
  await expect(page.locator('#file-path')).toHaveText('AGENTS.md');
  await expect.poll(() => page.locator('#source').evaluate(element => element.value.slice(0, element.selectionStart).split('\n').length)).toBe(21);
  const position = await page.locator('#source').evaluate(element => ({ top: element.scrollTop, height: element.clientHeight }));
  assert.ok(position.top > position.height * 2, 'source scrolling must account for the preceding soft-wrapped lines');
  assert.deepEqual(errors, []);
});

test('a project without root entries stays empty instead of guessing nested rules or bare filenames', { timeout: 30000 }, async context => {
  const { page, roots, errors } = await setup(context, [{ 'src/AGENTS.md': '# Unrelated nested entry', 'docs/GEMINI.md': '# Not a root entry' }]);
  await page.locator('#projects button.project').first().click();
  await expect(page.locator('#project-path')).toHaveText(roots[0]);
  await expect(page.locator('#rules')).toContainText('暂无规则');
  await expect(page.locator('#rules button[aria-label]')).toHaveCount(0);
  await expect(page.locator('#source')).toBeHidden();
  await expect(page.locator('#scan-status')).toBeHidden();
  assert.deepEqual(errors, []);
});
