import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLocalService } from '../src/local.mjs';

test('Windows theme editing preserves preferences through background replacement and named copies', { skip: process.platform !== 'win32' }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'dreamskin-local-test-'));
  try {
    const local = await createLocalService({ root });
    const data = (await readFile(new URL('../vendor/dreamskin/assets/dream-reference.jpg', import.meta.url))).toString('base64');
    assert.equal((await local.status()).active, null);
    await local.background({ name: '中文背景', data, extension: '.jpg' });
    const created = await local.status();
    assert.equal(created.active.name, '中文背景');
    const id = created.active.id;
    const preferences = { transparency: 57, followTheme: false, appearanceOverrides: { accentColor: '#123456', composerBlur: 12 } };
    await local.preferences({ themeId: id, preferences });
    assert.equal((await local.status()).active.preferences.transparency, 57);
    assert.equal((await local.image(id)).mime, 'image/jpeg');
    assert.equal((await local.image('active')).mime, 'image/jpeg');
    await local.background({ name: '替换背景', data, extension: '.jpg' });
    assert.equal((await local.status()).active.preferences.appearanceOverrides.accentColor, '#123456');
    const saved = await local.save({ name: '中文保存副本' });
    const library = await local.status();
    assert.ok(library.themes.some(theme => theme.id === saved.id && theme.name === '中文保存副本'));
    assert.equal((await local.image(saved.id)).mime, 'image/jpeg');
    await local.use({ id: saved.id });
    const used = await local.status();
    assert.equal(used.active.name, '中文保存副本');
    assert.equal(used.active.preferences.appearanceOverrides.accentColor, '#123456');
    assert.equal(used.active.preferences.transparency, 57);
    await assert.rejects(local.use({ id: '../../escape' }), /找不到|无效/);
    await assert.rejects(local.background({ name: 'bad', data: 'invalid', extension: '.jpg' }), /编码/);
    await assert.rejects(local.preferences({ themeId: used.active.id, preferences: { transparency: 101 } }));
    assert.equal((await local.status()).active.preferences.transparency, 57);
    await local.preferences({ themeId: used.active.id, preferences: { transparency: 57 } });
    assert.deepEqual((await local.status()).active.preferences, { transparency: 57 });
    await local.preferences({ themeId: used.active.id, preferences: {} });
    assert.deepEqual((await local.status()).active.preferences, {});
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
