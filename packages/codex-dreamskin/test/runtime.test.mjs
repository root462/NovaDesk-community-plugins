import test from 'node:test';
import assert from 'node:assert/strict';
import { cp, mkdtemp, mkdir, writeFile, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const powerShell = join(process.env.SystemRoot || 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe');
const source = resolve(import.meta.dirname, '..');

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'dreamskin-node-test-'));
  await cp(join(source, 'scripts'), join(root, 'scripts'), { recursive: true });
  await cp(join(source, 'vendor/dreamskin/scripts'), join(root, 'vendor/dreamskin/scripts'), { recursive: true });
  return root;
}
function run(root, archive) {
  return spawnSync(powerShell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'RemoteSigned', '-File', join(root, 'scripts/ensure-node.ps1'), '-ArchivePath', archive], {
    encoding: 'utf8', windowsHide: true, timeout: 15000,
    env: { ...process.env, PATH: join(process.env.SystemRoot || 'C:\\Windows', 'System32') },
  });
}

test('runtime bootstrap rejects a corrupt archive before installing an executable', { skip: process.platform !== 'win32' }, async () => {
  const root = await fixture();
  try {
    const archive = join(root, 'bad.zip');
    await writeFile(archive, 'corrupt download');
    const result = run(root, archive);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /SHA-256 verification failed/);
    await assert.rejects(stat(join(root, 'vendor/dreamskin/runtime/node/node.exe')), { code: 'ENOENT' });
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('runtime bootstrap refuses a changed manifest and an unsigned installed executable', { skip: process.platform !== 'win32' }, async () => {
  const root = await fixture();
  try {
    const manifestPath = join(root, 'scripts/node-runtime.json');
    const original = await readFile(manifestPath, 'utf8');
    await writeFile(manifestPath, original.replace('https://nodejs.org', 'https://example.com'));
    assert.match(run(root, join(root, 'unused.zip')).stderr, /Invalid pinned Node.js runtime manifest/);
    await writeFile(manifestPath, original);
    await mkdir(join(root, 'vendor/dreamskin/runtime/node'), { recursive: true });
    await writeFile(join(root, 'vendor/dreamskin/runtime/node/node.exe'), 'untrusted executable');
    const result = run(root, join(root, 'unused.zip'));
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /not validly signed/);
  } finally { await rm(root, { recursive: true, force: true }); }
});
