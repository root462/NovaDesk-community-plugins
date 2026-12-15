import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const os = process.platform;
if (!['darwin', 'linux', 'win32'].includes(os)) throw new Error('Unsupported build platform: ' + os);
const build = join(root, '.build');
mkdirSync(build, { recursive: true });
const staging = mkdtempSync(join(build, 'build-'));
const bundle = join(build, 'XIPU AI.app', 'Contents');
const binaries = os === 'darwin' ? join(bundle, 'MacOS') : join(build, 'bin');
mkdirSync(binaries, { recursive: true });
const exe = os === 'win32' ? 'companion.exe' : 'companion';

try {
  execFileSync('go', ['build', '-trimpath', '-o', join(staging, exe), './companion'], { cwd: root, stdio: 'inherit' });
  if (os === 'darwin') {
    const env = { ...process.env };
    // Match Apple's Swift compiler to its SDK when building inside a Nix shell.
    delete env.SDKROOT;
    delete env.DEVELOPER_DIR;
    const arch = process.arch === 'arm64' ? 'arm64' : 'x86_64';
    execFileSync('/usr/bin/xcrun', ['--sdk', 'macosx', 'swiftc', '-target', arch + '-apple-macosx14.0', 'WebSession.swift', '-o', join(staging, 'Catalog')], { cwd: root, env, stdio: 'inherit' });
    const assets = join(bundle, 'Resources');
    mkdirSync(assets, { recursive: true });
    copyFileSync(join(root, 'Info.plist'), join(bundle, 'Info.plist'));
    for (const file of ['page.js', 'legacy-web.js']) copyFileSync(join(root, 'browser', file), join(assets, file));
    copyFileSync(join(root, 'catalog.js'), join(assets, 'catalog.js'));
    renameSync(join(staging, 'Catalog'), join(binaries, 'Catalog'));
  } else {
    // A desktop-launched NovaDesk may have a different PATH from the build shell.
    writeFileSync(join(staging, 'node-path.txt'), process.execPath + '\n');
    renameSync(join(staging, 'node-path.txt'), join(binaries, 'node-path.txt'));
  }
  renameSync(join(staging, exe), join(binaries, exe));
} finally {
  rmSync(staging, { recursive: true, force: true });
}
