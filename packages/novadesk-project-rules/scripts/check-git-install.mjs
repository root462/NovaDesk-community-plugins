import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile as execFileCallback } from 'node:child_process';
import { promisify } from 'node:util';
import { cp, mkdir, readFile, writeFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { fixture } from '../tests/helpers.mjs';

const execFile = promisify(execFileCallback);

test('Bun installs a clean Git snapshot with scripts disabled and serves both browser modules', { timeout: 180000 }, async context => {
  const root = await fixture(context, { 'consumer/package.json': '{"name":"isolated-install-check","private":true}' });
  const source = path.join(root, 'source');
  const consumer = path.join(root, 'consumer');
  const repository = fileURLToPath(new URL('../', import.meta.url));
  const bun = process.env.BUN_BIN || 'bun';
  const run = async (executable, args, cwd) => {
    const result = await execFile(executable, args, { cwd, windowsHide: true, timeout: 120000 });
    return result.stdout;
  };
  const tracked = await run('git', ['ls-files', '-z'], repository);
  for (const name of tracked.split('\0').filter(Boolean)) {
    await mkdir(path.dirname(path.join(source, name)), { recursive: true });
    await cp(path.join(repository, name), path.join(source, name));
  }
  await run('git', ['init', '--quiet', '--template='], source);
  await run('git', ['add', '.'], source);
  await run('git', ['-c', 'user.name=Install fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=' + path.join(root, 'no-hooks'), 'commit', '--quiet', '-m', 'Installation fixture'], source);
  const output = await run(bun, ['add', '--ignore-scripts', 'git+' + pathToFileURL(source).href], consumer);
  context.diagnostic(output.trim());
  const installed = path.join(consumer, 'node_modules', 'novadesk-project-rules');
  for (const name of ['marked', 'dompurify']) {
    const manifest = JSON.parse(await readFile(path.join(consumer, 'node_modules', name, 'package.json'), 'utf8'));
    assert.equal(manifest.name, name);
  }
  await assert.rejects(stat(path.join(installed, 'node_modules')), { code: 'ENOENT' });
  await writeFile(path.join(consumer, 'smoke.mjs'), `
import assert from 'node:assert/strict';
import { readFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import plugin from 'novadesk-project-rules';
import { startService } from './node_modules/novadesk-project-rules/src/server/lifecycle.mjs';
import { createDocument } from './node_modules/novadesk-project-rules/src/files/create-document.mjs';
import { saveDocument } from './node_modules/novadesk-project-rules/src/files/save-document.mjs';
assert.equal(typeof plugin, 'function');
const project = fileURLToPath(new URL('./project', import.meta.url));
await mkdir(project);
const document = await createDocument(project, 'AGENTS.md');
assert.equal(document.readOnly, false);
await saveDocument(project, 'AGENTS.md', document.version, '# Bun write smoke');
assert.equal(await readFile(new URL('./project/AGENTS.md', import.meta.url), 'utf8'), '# Bun write smoke');
const service = await startService({ port: 0 });
try {
  const page = await fetch(service.url);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /rules-token/);
  for (const [route, name] of [['vendor/marked.js', 'marked'], ['vendor/purify.js', 'dompurify']]) {
    const response = await fetch(service.url + route, { headers: { Origin: 'null' } });
    assert.equal(response.status, 200, route);
    assert.equal(response.headers.get('access-control-allow-origin'), 'null');
    const content = await response.text();
    assert.equal(content, await readFile(new URL(import.meta.resolve(name)), 'utf8'));
    const module = await import('data:text/javascript;base64,' + Buffer.from(content).toString('base64'));
    assert.equal(typeof (name === 'marked' ? module.marked.parse : module.default), 'function');
  }
  console.log('Clean Git installation: plugin import, native create/save, bootstrap and both browser ESM modules passed.');
} finally { await service.close(); }
`);
  context.diagnostic((await run(bun, ['smoke.mjs'], consumer)).trim());
});
