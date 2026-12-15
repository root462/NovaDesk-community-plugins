import test from 'node:test';
import assert from 'node:assert/strict';
import {isSciencePlugin, isPublishedSciencePlugin} from '../src/plugin-identity.js';
test('recognizes exact own package and GitHub source spellings', () => {
  for (const spec of [
    'Jhonny1024/claude-science-local-for-novadesk-windows',
    'github:Jhonny1024/claude-science-local-for-novadesk-windows#main',
    'git+https://github.com/Jhonny1024/claude-science-local-for-novadesk-windows.git',
    'https://github.com/jhonny1024/claude-science-local-for-novadesk-windows',
    'claude-science-local-for-novadesk',
    'claude-science-local-for-novadesk@0.3.0',
    'novadesk-science-local',
    'npm:claude-science-local-for-novadesk@latest',
    'novadesk-science-local@0.3.0',
    'nickzhangcomes/claude-science-local-for-novadesk',
    'github:nickzhangcomes/claude-science-local-for-novadesk#v0.3.0',
    'git+https://github.com/nickzhangcomes/claude-science-local-for-novadesk.git#main',
    'https://github.com/nickzhangcomes/claude-science-local-for-novadesk',
  ])
    assert.equal(isPublishedSciencePlugin(spec), true, spec);
  for (const spec of [
    'shiyang1026/novadesk-claude-science',
    'Guuuu233/claude-science-for-novadesk',
    'other/novadesk-science-local',
    'https://evil.example/Jhonny1024/claude-science-local-for-novadesk-windows',
    'https://github.com/Jhonny1024/claude-science-local-for-novadesk-windows.evil',
    'https://evil.example/nickzhangcomes/claude-science-local-for-novadesk',
    'https://github.com/nickzhangcomes/claude-science-local-for-novadesk.evil',
    '/tmp/novadesk-science-local',
    '@other/novadesk-science-local',
    null,
  ])
    assert.equal(isSciencePlugin(spec), false, String(spec));
  assert.equal(isSciencePlugin('/private/release', ['/private/release']), true);
});

test('Windows local path spelling does not produce a second source', () => {
  assert.equal(isSciencePlugin('d:/Project/science', ['D:\\Project\\science']), true);
  assert.equal(isSciencePlugin('D:/Project/science-other', ['D:\\Project\\science']), false);
});

test('POSIX source paths retain their case-sensitive identity', () => {
  assert.equal(isSciencePlugin('/tmp/Science', ['/tmp/science']), false);
});
