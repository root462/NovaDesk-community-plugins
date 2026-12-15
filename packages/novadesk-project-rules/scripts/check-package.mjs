import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execute = promisify(execFile);
const args = ['pack', '--dry-run', '--json', '--logs-max=0'];
const result = process.platform === 'win32'
  ? await execute(process.execPath, [process.env.npm_execpath, ...args], { shell: false })
  : await execute('npm', args, { shell: false });
const [packed] = JSON.parse(result.stdout);
const blocked = /(^|\/)(tests|scripts|openspec|release|plugin-data|\.test-artifacts|\.worktrees|\.github)(\/|$)|runtime-.*\.js$|(^|\/)(\.env.*|\.npmrc|state\.json|.*\.(log|tmp))$/;
assert.ok(packed.files.every(file => !blocked.test(file.path)), 'Private or development files entered the package');
for (const name of ['index.mjs', 'page/index.html', 'page/workspace.html', 'THIRD_PARTY_NOTICES.md', 'LICENSE', 'package.json']) {
  assert.ok(packed.files.some(file => file.path === name), 'Required package file missing: ' + name);
}
console.log(`Checked ${packed.files.length} package files. No publication performed.`);
