import test from 'node:test';
import assert from 'node:assert/strict';
import { EditorState } from '../../page/editor-state.js';

test('single editor rejects stale loads and never accumulates another buffer', () => {
  const state = new EditorState();
  const old = state.beginLoad();
  const current = state.beginLoad();
  assert.equal(state.loaded(old, { id: 'a', content: 'old' }), false);
  assert.equal(state.loaded(current, { id: 'b', content: 'current', version: 'v1', readOnly: false }), true);
  state.change('edited');
  assert.equal(state.hasUnsaved, true);
  assert.equal(state.document.id, 'b');
  assert.throws(() => state.beginLoad());
  state.discard();
  assert.equal(state.hasUnsaved, false);
});

test('saving and uncertain outcomes freeze input, conflicts preserve the only buffer', () => {
  const state = new EditorState();
  state.loaded(state.beginLoad(), { id: 'a', content: 'base', version: 'v1', readOnly: false });
  state.change('mine');
  state.beginSave();
  assert.throws(() => state.change('new revision'));
  assert.throws(() => state.beginSave());
  state.failed('version-conflict');
  assert.equal(state.content, 'mine');
  assert.equal(state.hasUnsaved, true);
  state.beginSave();
  state.failed('save-result-unknown');
  assert.equal(state.status, 'unknown');
  assert.throws(() => state.discard());
  assert.throws(() => state.beginLoad());
  assert.equal(state.content, 'mine');
});

test('reloading a clean document cannot accept edits that a late read would overwrite', () => {
  const state = new EditorState();
  state.loaded(state.beginLoad(), { id: 'a', content: 'base', version: 'v1' });
  const generation = state.beginLoad();
  assert.throws(() => state.change('lost revision'));
  state.loaded(generation, { id: 'a', content: 'disk', version: 'v2' });
  assert.equal(state.content, 'disk');
});
