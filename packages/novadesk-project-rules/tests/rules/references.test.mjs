import test from 'node:test';
import assert from 'node:assert/strict';
import { extractReferences } from '../../src/rules/references.mjs';
import { buildGraph } from '../../src/rules/graph.mjs';
import { fixture } from '../helpers.mjs';

test('bare code filenames describe examples, while directory paths and explicit references remain', () => {
  const text = '继续玩法时再读其 `brief.md`、`state.md`、`AGENTS.md`。\n`docs/style.md` 和 `docs\\checks\\review.md`\n[方案模板](docs/templates/brief.md)\n[明确文件](brief.md)\n@state.md\n`*.md`';
  assert.deepEqual(extractReferences(text).map(reference => [reference.kind, reference.target, reference.line]), [
    ['code', 'docs/style.md', 2], ['code', 'docs\\checks\\review.md', 2],
    ['link', 'docs/templates/brief.md', 3], ['link', 'brief.md', 4], ['at', 'state.md', 5],
  ]);
});

test('graph does not offer missing creation for natural-language bare filenames', async context => {
  const root = await fixture(context, { 'AGENTS.md': '更新玩法的 `state.md`，继续时读 `brief.md`。\n[模板](docs/templates/brief.md)', 'docs/templates/brief.md': '# Explicit template' });
  const graph = await buildGraph(root, 'project');
  assert.deepEqual(graph.nodes.map(node => node.path).sort(), ['AGENTS.md', 'docs/templates/brief.md']);
  assert.equal(graph.partial, false);
  assert.equal(graph.nodes.some(node => node.status === 'missing'), false);
});

test('directory-qualified expressions and fenced examples keep their existing interpretation', () => {
  const references = extractReferences('`docs/*.md`\n```md\n@fenced.md\n```\n`文件夹/风格.md`');
  assert.deepEqual(references.map(reference => reference.target), ['docs/*.md', '文件夹/风格.md']);
});
