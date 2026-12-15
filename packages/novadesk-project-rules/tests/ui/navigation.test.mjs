import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDirectoryTree, defaultEntry, associations } from '../../page/navigation.js';

const node = (id, path, status = 'available', entry = false) => ({ id, path, status, entry });

test('default opening only chooses readable supported root entries', () => {
  const nodes = [node('nested', 'src/AGENTS.md', 'available', true), node('gemini', 'GEMINI.md', 'available', true), node('claude', 'CLAUDE.md', 'available', true), node('agents', 'AGENTS.md', 'available', true), node('guide', 'docs/guide.md')];
  assert.equal(defaultEntry({ nodes }).id, 'agents');
  nodes.find(item => item.id === 'agents').status = 'inaccessible';
  assert.equal(defaultEntry({ nodes }).id, 'claude');
  assert.equal(defaultEntry({ nodes: nodes.filter(item => item.path.includes('/')) }), undefined);
  assert.equal(defaultEntry({ nodes: [node('missing', 'AGENTS.md', 'missing', true)] }), undefined);
});

test('directory navigation has one row per managed node and no external or expression directories', () => {
  const shared = node('guide', 'docs/guide.md');
  const graph = { nodes: [shared, node('agents', 'AGENTS.md', 'available', true), node('missing', 'docs/checks/missing.md', 'missing'), node('external', '../private.md', 'external'), node('url', 'https://example.com/a.md', 'external'), node('expression', 'docs/<name>/rule.md', 'invalid'), shared, node('blocked', 'docs/blocked.md', 'inaccessible')] };
  const tree = buildDirectoryTree(graph);
  assert.deepEqual(tree.files.map(item => item.path), ['AGENTS.md']);
  assert.deepEqual(tree.directories.map(item => item.name), ['docs']);
  assert.deepEqual(tree.directories[0].files.map(item => item.path), ['docs/blocked.md', 'docs/guide.md']);
  assert.equal(tree.directories[0].directories[0].files[0].status, 'missing');
});

test('directory names cannot mutate object prototypes and invalid relative paths are rejected', () => {
  const tree = buildDirectoryTree({ nodes: [node('safe', '__proto__/constructor.md'), node('escape', 'docs/../../outside.md'), node('absolute', 'C:/private.md'), node('posix', '/outside.md')] });
  assert.equal(tree.directories[0].name, '__proto__');
  assert.equal(tree.directories[0].files[0].id, 'safe');
  assert.equal(tree.files.length, 0);
  assert.equal(tree.directories.length, 1);
});

test('associations preserve incoming source lines and outgoing unavailable targets without tree duplication', () => {
  const graph = { nodes: [node('agents', 'AGENTS.md', 'available', true), node('guide', 'docs/guide.md'), node('external', '../private.md', 'external')], edges: [{ from: 'agents', to: 'guide', line: 3, raw: '@docs/guide.md', cycle: false }, { from: 'guide', to: 'external', line: 5, raw: '@../private.md', cycle: false }, { from: 'guide', to: 'agents', line: 8, raw: '@../AGENTS.md', cycle: true }] };
  const result = associations(graph, 'guide');
  assert.equal(result.incoming[0].node.id, 'agents');
  assert.equal(result.incoming[0].edge.line, 3);
  assert.deepEqual(result.outgoing.map(item => item.node.status), ['external', 'available']);
  assert.equal(result.outgoing[1].edge.cycle, true);
  assert.deepEqual(associations({ nodes: [], edges: [] }, 'missing'), { incoming: [], outgoing: [] });
});
