import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from '../helpers.mjs';
import { extractReferences } from '../../src/rules/references.mjs';
import { buildGraph } from '../../src/rules/graph.mjs';
import { scanEntries } from '../../src/rules/entry-scan.mjs';
import { symlink, link, writeFile, rename } from 'node:fs/promises';
import path from 'node:path';
import filesystem from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';

test('references use Markdown structure, exclude fences and keep source lines', () => {
  const text = '@docs/a.md\n\n[Guide](<docs/has space.md#part>)\n\nRead `docs/c.md`.\n\n```md\n@not-a-reference.md\n```';
  const refs = extractReferences(text);
  assert.deepEqual(refs.map(reference => reference.kind), ['at', 'link', 'code']);
  assert.deepEqual(refs.map(reference => reference.line), [1, 3, 5]);
  assert.equal(refs[1].target, 'docs/has space.md#part');
});

test('root-only entry scan ignores nested rules and recursive directory budgets', async context => {
  const root = await fixture(context, { 'AGENTS.md': '', 'src/CLAUDE.md': '', 'docs/notes.md': '', 'nested/.git': 'gitdir: elsewhere', 'nested/GEMINI.md': '' });
  const result = await scanEntries(root);
  assert.deepEqual(result.entries, ['AGENTS.md']);
  assert.deepEqual(await scanEntries(root, { maxEntries: 0, maxDirectoryDepth: 0 }), { entries: ['AGENTS.md'], partial: false, issues: [] });
});

test('graph follows nested references, identifies cycles/missing/external and shares documents', async context => {
  const root = await fixture(context, {
    'AGENTS.md': '@docs/a.md\n@../outside.md\n@https://example.com/remote.md',
    'CLAUDE.md': '`docs/a.md`',
    'docs/a.md': '[Root](../AGENTS.md)\n@checks/missing.md',
  });
  const graph = await buildGraph(root, 'project');
  assert.equal(graph.roots.length, 2);
  assert.equal(graph.nodes.filter(node => node.path === 'docs/a.md').length, 1);
  assert.ok(graph.edges.some(edge => edge.cycle));
  const missing = graph.nodes.find(node => node.path === 'docs/checks/missing.md');
  assert.equal(missing.status, 'missing');
  assert.equal(missing.createPlan.allowed, true);
  assert.ok(graph.nodes.some(node => node.status === 'external'));
});

test('nested Markdown positions, reference links and escaped or literal examples are deterministic', () => {
  const refs = extractReferences('> @a.md\r\n> `b.md`\r\n\r\n- [see][rule]\r\n\r\n[rule]: docs/c%20d.md#part\r\n\r\n    @indented.md\r\n\r\n\\@escaped.md\n![image](image.md)\nemail@example.md\n`not a file.md`\n`*.md`');
  assert.deepEqual(refs.map(reference => [reference.target, reference.line]), [['a.md', 1], ['docs/c%20d.md#part', 4]]);
});

test('explicit project roots and directory junctions are not scanned as parent entries', async context => {
  const root = await fixture(context, { 'AGENTS.md': '', 'child/CLAUDE.md': '', 'node_modules/GEMINI.md': '' });
  const outside = await fixture(context, { 'GEMINI.md': '' });
  await symlink(outside, path.join(root, 'linked'), 'junction');
  const result = await scanEntries(root, { explicitRoots: [root, path.join(root, 'child')] });
  assert.deepEqual(result.entries, ['AGENTS.md']);
  assert.equal(result.partial, false);
});

test('reference resolution decodes links once, rejects expressions and never expands boundaries', async context => {
  const root = await fixture(context, {
    'AGENTS.md': '[space](docs/a%20b.md#part)\n[encoded](docs/a%2520b.md)\n`docs/*.md`\n`$ROOT/a.md`\n`~/private.md`\n@child/private.md\n@outside/secret.md',
    'docs/a b.md': '', 'docs/a%20b.md': '', 'child/.git': '', 'child/private.md': '@leaked.md',
  });
  const outside = await fixture(context, { 'secret.md': '@leaked.md' });
  await symlink(outside, path.join(root, 'outside'), 'junction');
  const graph = await buildGraph(root, 'project');
  assert.equal(graph.nodes.filter(node => node.status === 'available').length, 3);
  assert.equal(graph.nodes.filter(node => node.status === 'invalid').length, 3);
  assert.equal(graph.nodes.filter(node => node.status === 'external').length, 2);
  assert.equal(graph.nodes.some(node => node.path.includes('leaked')), false);
});

test('aliases and hardlinks share a node, IDs survive content replacement and budget failures are partial', async context => {
  const root = await fixture(context, { 'AGENTS.md': '@docs/a.md\n@docs/alias.md', 'docs/a.md': '@next.md', 'docs/next.md': 'hello' });
  await link(path.join(root, 'docs/a.md'), path.join(root, 'docs/alias.md'));
  const graph = await buildGraph(root, 'project');
  assert.equal(graph.nodes.length, 3);
  assert.equal(graph.edges[0].to, graph.edges.find(edge => edge.raw === '@docs/alias.md').to);
  assert.match(graph.roots[0], /^[a-f0-9]{64}$/);
  await writeFile(path.join(root, 'AGENTS.md'), '@docs/a.md');
  assert.deepEqual((await buildGraph(root, 'project')).roots, graph.roots);
  for (const options of [{ maxNodes: 1 }, { maxEdges: 1 }, { maxTotalBytes: 1 }, { maxReferenceDepth: 0 }]) {
    const limited = await buildGraph(root, 'project', options);
    assert.equal(limited.partial, true, JSON.stringify(options));
    assert.ok(limited.nodes.length <= (options.maxNodes ?? 512));
    assert.ok(limited.edges.length <= (options.maxEdges ?? 2048));
  }
});

test('oversized root documents stay limited while nested entries are not discovered', async context => {
  const root = await fixture(context, { 'AGENTS.md': 'x'.repeat(1024 * 1024 + 1), 'deep/GEMINI.md': '' });
  const graph = await buildGraph(root, 'project');
  assert.equal(graph.partial, true);
  assert.equal(graph.nodes.find(node => node.path === 'AGENTS.md').status, 'limited');
  assert.deepEqual(await scanEntries(root, { maxDirectoryDepth: 0 }), { entries: ['AGENTS.md'], partial: false, issues: [] });
  assert.equal(graph.nodes.some(node => node.path === 'deep/GEMINI.md'), false);
});

test('a shorter shared branch expands a previously depth-limited target without duplicate edges', async context => {
  const root = await fixture(context, {
    'AGENTS.md': '@docs/chain.md', 'CLAUDE.md': '@docs/shared.md',
    'docs/chain.md': '@shared.md', 'docs/shared.md': '@leaf.md', 'docs/leaf.md': '',
  });
  const graph = await buildGraph(root, 'project', { maxReferenceDepth: 2 });
  assert.equal(graph.nodes.find(node => node.path === 'docs/leaf.md').status, 'available');
  assert.equal(graph.edges.filter(edge => edge.raw === '@leaf.md').length, 1);
});

test('node IDs survive atomic replacement and a linked alias cannot duplicate a physical document', async context => {
  const root = await fixture(context, { 'AGENTS.md': '@docs/a.md\n@alias/a.md', 'docs/a.md': '' });
  await symlink(path.join(root, 'docs'), path.join(root, 'alias'), 'junction');
  const before = await buildGraph(root, 'project');
  await writeFile(path.join(root, 'replacement.md'), '@docs/a.md\n@alias/a.md');
  await rename(path.join(root, 'replacement.md'), path.join(root, 'AGENTS.md'));
  const after = await buildGraph(root, 'project');
  assert.deepEqual(after.roots, before.roots);
  assert.equal(after.nodes.length, 2);
  assert.equal(after.edges[0].to, after.edges[1].to);
});

test('resource ceilings cannot be raised and cancellation is never a complete empty result', async context => {
  const root = await fixture(context, { 'AGENTS.md': Array.from({ length: 520 }, (_, index) => `@docs/${index}.md`).join('\n') });
  const graph = await buildGraph(root, 'project', { maxNodes: 1000 });
  assert.equal(graph.nodes.length, 512);
  assert.equal(graph.partial, true);
  const cancelled = await scanEntries(root, { signal: AbortSignal.abort() });
  assert.equal(cancelled.partial, true);
  assert.equal(extractReferences('`docs/first\nsecond.md`').length, 0);
});

test('body references adjacent to Chinese punctuation preserve Unicode nested line positions', () => {
  const refs = extractReferences('> 🙂 使用 @docs/风格.md。\n> 下一行 @docs/测试.md，继续。');
  assert.deepEqual(refs.map(reference => [reference.target, reference.line]), [['docs/风格.md', 1], ['docs/测试.md', 2]]);
});

test('edge and byte budgets preserve valid graph endpoints and shared files consume bytes once', async context => {
  const root = await fixture(context, { 'AGENTS.md': '@docs/a.md\n@docs/a.md', 'docs/a.md': '1234' });
  const exactBytes = Buffer.byteLength('@docs/a.md\n@docs/a.md') + 4;
  const complete = await buildGraph(root, 'project', { maxTotalBytes: exactBytes });
  assert.equal(complete.partial, false);
  const capped = await buildGraph(root, 'project', { maxEdges: 1 });
  assert.equal(capped.edges.length, 1);
  assert.equal(capped.partial, true);
  assert.ok(capped.edges.every(edge => capped.nodes.some(node => node.id === edge.from) && capped.nodes.some(node => node.id === edge.to)));
  const limited = await buildGraph(root, 'project', { maxTotalBytes: exactBytes - 1 });
  assert.equal(limited.nodes.find(node => node.path === 'docs/a.md').status, 'limited');
  assert.equal(limited.partial, true);
});

test('known child projects are excluded from both entry discovery and reference expansion', async context => {
  const root = await fixture(context, { 'AGENTS.md': '@child/rules.md', 'child/GEMINI.md': '', 'child/rules.md': '@leaked.md' });
  const graph = await buildGraph(root, 'project', { projectRoots: [root, path.join(root, 'child')] });
  assert.equal(graph.roots.length, 1);
  assert.equal(graph.nodes.find(node => node.path === 'child/rules.md').status, 'external');
  assert.equal(graph.nodes.some(node => node.path.endsWith('leaked.md')), false);
});

test('remote at references preserve their original notation without fetching targets', () => {
  const refs = extractReferences('@https://example.com/rules.md\n[remote](https://example.com/other.md)');
  assert.deepEqual(refs.map(reference => reference.kind), ['at', 'link']);
  assert.equal(refs[0].raw, '@https://example.com/rules.md');
});

test('non-directory ancestors are inaccessible, never reported as safely creatable missing documents', async context => {
  const root = await fixture(context, { 'AGENTS.md': '@blocked/child.md', blocked: 'not a directory' });
  const graph = await buildGraph(root, 'project');
  const target = graph.nodes.find(node => node.path === 'blocked/child.md');
  assert.equal(target.status, 'inaccessible');
  assert.equal(target.createPlan.allowed, false);
});

test('the default reference-depth ceiling stops expansion at 32 without inventing missing targets', async context => {
  const files = { 'AGENTS.md': '@docs/0.md' };
  for (let index = 0; index < 35; index += 1) files[`docs/${index}.md`] = `@${index + 1}.md`;
  const root = await fixture(context, files);
  const graph = await buildGraph(root, 'project');
  assert.equal(graph.partial, true);
  assert.equal(graph.nodes.find(node => node.path === 'docs/32.md').status, 'limited');
  assert.equal(graph.nodes.some(node => node.path === 'docs/33.md'), false);
});

function mockFilesystem(context, name, implementation) {
  const mock = context.mock.method(filesystem, name, implementation);
  syncBuiltinESMExports();
  context.after(() => { mock.mock.restore(); syncBuiltinESMExports(); });
}

test('root-only scan reports cancellation but not irrelevant recursive budgets', async context => {
  const root = await fixture(context, { 'AGENTS.md': '', 'deep/CLAUDE.md': '' });
  for (const options of [{ signal: AbortSignal.abort() }]) {
    const scanned = await scanEntries(root, options);
    assert.equal(scanned.partial, true);
    assert.deepEqual(scanned.issues, ['cancelled']);
    const graph = await buildGraph(root, 'project', options);
    assert.equal(graph.partial, true);
    assert.deepEqual(graph.issues, ['cancelled']);
  }
  assert.deepEqual((await scanEntries(root)).issues, []);
  const graph = await buildGraph(root, 'project');
  assert.equal(graph.partial, false);
  assert.deepEqual(graph.issues, []);
});

test('graph issues identify individual budgets without duplicate reasons', async context => {
  const root = await fixture(context, { 'AGENTS.md': '@docs/a.md\n@docs/a.md\n@docs/b.md', 'docs/a.md': '1234', 'docs/b.md': '5678' });
  for (const [options, issue] of [
    [{ maxDocumentBytes: 1 }, 'document-size'],
    [{ maxTotalBytes: 1 }, 'graph-bytes'],
    [{ maxNodes: 1 }, 'graph-nodes'],
    [{ maxEdges: 0 }, 'graph-edges'],
    [{ maxReferenceDepth: 0 }, 'reference-depth'],
  ]) {
    const graph = await buildGraph(root, 'project', options);
    assert.equal(graph.partial, true);
    assert.deepEqual(graph.issues, [issue]);
  }
  const combined = await buildGraph(root, 'project', { maxDirectoryDepth: 0, maxNodes: 1 });
  assert.deepEqual(combined.issues, ['graph-nodes']);
  assert.equal(new Set(combined.issues).size, combined.issues.length);
});

test('root-only scan never lists directories and inaccessible roots still reject', async context => {
  const root = await fixture(context, { 'AGENTS.md': '', 'blocked/CLAUDE.md': '' });
  mockFilesystem(context, 'opendir', async () => {
    throw new Error('Root-only entry discovery must not enumerate directories.');
  });
  const scanned = await scanEntries(root);
  assert.deepEqual(scanned.entries, ['AGENTS.md']);
  assert.deepEqual(scanned.issues, []);
  const graph = await buildGraph(root, 'project');
  assert.equal(graph.partial, false);
  assert.deepEqual(graph.issues, []);
  mockFilesystem(context, 'access', async () => { throw Object.assign(new Error('Injected root access failure.'), { code: 'EACCES' }); });
  await assert.rejects(scanEntries(root), { code: 'EACCES' });
});

test('root-only scan treats missing names as complete but entry permission errors as partial', async context => {
  const root = await fixture(context);
  assert.deepEqual(await scanEntries(root), { entries: [], partial: false, issues: [] });
  const original = filesystem.lstat;
  mockFilesystem(context, 'lstat', async (...args) => {
    if (args[0] === path.join(root, 'CLAUDE.md')) throw Object.assign(new Error('Injected entry access failure.'), { code: 'EACCES' });
    return original(...args);
  });
  assert.deepEqual(await scanEntries(root), { entries: [], partial: true, issues: ['document-access'] });
});

test('root-only scan rejects vanished or non-directory roots rather than reporting complete empty', async context => {
  const root = await fixture(context, { 'not-directory': '' });
  await assert.rejects(scanEntries(path.join(root, 'missing')), { code: 'ENOENT' });
  await assert.rejects(scanEntries(path.join(root, 'not-directory')), { code: 'ENOTDIR' });
});

test('root-only entry links remain subject to graph path containment', async context => {
  const root = await fixture(context);
  const outside = await fixture(context, { 'rules.md': '@leaked.md' });
  await symlink(path.join(outside, 'rules.md'), path.join(root, 'AGENTS.md'), 'file');
  assert.deepEqual((await scanEntries(root)).entries, ['AGENTS.md']);
  const graph = await buildGraph(root, 'project');
  assert.equal(graph.nodes.length, 1);
  assert.equal(graph.nodes[0].status, 'external');
  assert.equal(graph.edges.length, 0);
});

test('document read failures and inaccessible references report document-access once', async context => {
  const root = await fixture(context, { 'AGENTS.md': '@docs/a.md\n@docs/b.md\n@blocked/child.md', 'docs/a.md': '', 'docs/b.md': '', blocked: 'not a directory' });
  const original = filesystem.open;
  mockFilesystem(context, 'open', async (...args) => {
    if (args[0] === path.join(root, 'docs/a.md') || args[0] === path.join(root, 'docs/b.md')) throw Object.assign(new Error('Injected document access failure.'), { code: 'EACCES' });
    return original(...args);
  });
  const graph = await buildGraph(root, 'project');
  assert.equal(graph.partial, true);
  assert.deepEqual(graph.issues, ['document-access']);
  assert.equal(graph.nodes.filter(node => node.status === 'inaccessible').length, 3);
});

test('growth after graph preflight reports document-size rather than graph-bytes', async context => {
  const root = await fixture(context, { 'AGENTS.md': 'short' });
  const original = filesystem.open;
  mockFilesystem(context, 'open', async (...args) => {
    if (args[0] === path.join(root, 'AGENTS.md')) await writeFile(args[0], Buffer.alloc(1048577, 65));
    return original(...args);
  });
  const graph = await buildGraph(root, 'project');
  assert.equal(graph.partial, true);
  assert.deepEqual(graph.issues, ['document-size']);
  assert.equal(graph.nodes[0].status, 'limited');
});

test('post-preflight growth rechecks the document and aggregate byte budgets separately', async context => {
  const root = await fixture(context, { 'AGENTS.md': 'old' });
  const original = filesystem.open;
  mockFilesystem(context, 'open', async (...args) => {
    if (args[0] === path.join(root, 'AGENTS.md')) await writeFile(args[0], 'expanded');
    return original(...args);
  });
  for (const [options, issue] of [[{ maxDocumentBytes: 6 }, 'document-size'], [{ maxTotalBytes: 6 }, 'graph-bytes']]) {
    await writeFile(path.join(root, 'AGENTS.md'), 'old');
    const graph = await buildGraph(root, 'project', options);
    assert.equal(graph.partial, true);
    assert.deepEqual(graph.issues, [issue]);
    assert.equal(graph.nodes[0].status, 'limited');
  }
});

test('cancellation during a graph read reports cancelled once without resolving references', async context => {
  const root = await fixture(context, { 'AGENTS.md': '@docs/a.md', 'CLAUDE.md': '', 'docs/a.md': '' });
  const controller = new AbortController();
  const original = filesystem.open;
  mockFilesystem(context, 'open', async (...args) => {
    const handle = await original(...args);
    if (args[0] === path.join(root, 'AGENTS.md')) controller.abort();
    return handle;
  });
  const graph = await buildGraph(root, 'project', { signal: controller.signal });
  assert.equal(graph.partial, true);
  assert.deepEqual(graph.issues, ['cancelled']);
  assert.equal(graph.edges.length, 0);
});

test('late cancellation of the final root probe or document cannot report completion', async context => {
  const empty = await fixture(context);
  const root = await fixture(context, { 'AGENTS.md': '' });
  const scanning = new AbortController();
  const reading = new AbortController();
  const originalMetadata = filesystem.lstat;
  const originalFile = filesystem.open;
  mockFilesystem(context, 'lstat', async (...args) => {
    try { return await originalMetadata(...args); }
    finally { if (args[0] === path.join(empty, 'GEMINI.md')) scanning.abort(); }
  });
  mockFilesystem(context, 'open', async (...args) => {
    const handle = await originalFile(...args);
    if (args[0] === path.join(root, 'AGENTS.md')) reading.abort();
    return handle;
  });
  const scanned = await scanEntries(empty, { signal: scanning.signal });
  assert.equal(scanned.partial, true);
  assert.deepEqual(scanned.issues, ['cancelled']);
  const graph = await buildGraph(root, 'project', { signal: reading.signal });
  assert.equal(graph.partial, true);
  assert.deepEqual(graph.issues, ['cancelled']);
});

test('root-only entry discovery never inspects Unity or ordinary project subdirectories', async context => {
  const root = await fixture(context, {
    'AGENTS.md': '@Library/referenced.md', 'Assets/Library/CLAUDE.md': '',
    'ProjectSettings/.keep': '', 'Packages/.keep': '',
    'Library/GEMINI.md': '', 'Library/referenced.md': 'explicitly referenced',
    'Temp/AGENTS.md': '', 'Obj/CLAUDE.md': '', 'Logs/GEMINI.md': '',
  });
  const scanned = await scanEntries(root);
  assert.deepEqual(scanned.entries, ['AGENTS.md']);
  assert.deepEqual(scanned.issues, []);
  const graph = await buildGraph(root, 'project');
  assert.equal(graph.partial, false);
  assert.deepEqual(graph.issues, []);
  assert.equal(graph.nodes.find(node => node.path === 'Library/referenced.md').status, 'available');
  assert.equal(graph.nodes.some(node => node.path === 'Library/GEMINI.md'), false);
  const ordinary = await fixture(context, { 'Library/AGENTS.md': '', 'Temp/CLAUDE.md': '', 'Obj/GEMINI.md': '', 'Logs/AGENTS.md': '' });
  assert.deepEqual(await scanEntries(ordinary), { entries: [], partial: false, issues: [] });
});

test('root-only discovery does not use missing, file or linked Unity marker heuristics', async context => {
  for (const marker of ['Assets', 'ProjectSettings', 'Packages']) {
    const files = { 'Library/AGENTS.md': '', 'Assets/.keep': '', 'ProjectSettings/.keep': '', 'Packages/.keep': '' };
    const root = await fixture(context, files);
    await rename(path.join(root, marker), path.join(root, marker + '-real'));
    await symlink(path.join(root, marker + '-real'), path.join(root, marker), 'junction');
    assert.deepEqual(await scanEntries(root), { entries: [], partial: false, issues: [] });
  }
  for (const files of [
    { 'Assets': 'not a directory', 'ProjectSettings/.keep': '', 'Packages/.keep': '', 'Library/AGENTS.md': '' },
    { 'Assets/.keep': '', 'ProjectSettings/.keep': '', 'Library/AGENTS.md': '' },
  ]) {
    const root = await fixture(context, files);
    assert.deepEqual(await scanEntries(root), { entries: [], partial: false, issues: [] });
  }
});
