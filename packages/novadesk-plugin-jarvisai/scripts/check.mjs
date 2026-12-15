// 语法检查，不加载账号。 / Syntax checks without loading accounts.
import { execFileSync } from 'node:child_process';
import { readdirSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
const root = fileURLToPath(new URL('../', import.meta.url));
const files = ['index.mjs'];
for (const folder of ['lib', 'scripts', 'test']) if (existsSync(join(root, folder))) for (const name of readdirSync(join(root, folder))) if (name.endsWith('.mjs')) files.push(folder + '/' + name);
for (const file of files) execFileSync(process.execPath, ['--check', join(root, file)], { stdio: 'pipe' });
console.log('PASS: syntax checked ' + files.length + ' JavaScript files. / 语法检查通过。');
