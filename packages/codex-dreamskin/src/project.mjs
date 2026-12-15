import { readFile, stat } from 'node:fs/promises';

const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
const pinned = JSON.parse(await readFile(new URL('../scripts/node-runtime.json', import.meta.url), 'utf8'));

export async function projectInfo() {
  let runtimePresent = false;
  try {
    const [binary, license] = await Promise.all([
      stat(new URL('../vendor/dreamskin/runtime/node/node.exe', import.meta.url)),
      stat(new URL('../vendor/dreamskin/runtime/node/LICENSE', import.meta.url)),
    ]);
    runtimePresent = binary.isFile() && license.isFile() && binary.size > 0 && license.size > 0;
  } catch (error) { if (error.code !== 'ENOENT') throw error; }
  return {
    name: 'DreamSkin for NovaDesk', version: manifest.version,
    platform: process.platform, architecture: process.arch,
    supported: process.platform === 'win32' && process.arch === 'x64',
    runtime: { version: pinned.version, present: runtimePresent },
    upstreamCommit: (await readFile(new URL('../vendor/dreamskin/UPSTREAM-COMMIT', import.meta.url), 'utf8')).trim(),
  };
}
