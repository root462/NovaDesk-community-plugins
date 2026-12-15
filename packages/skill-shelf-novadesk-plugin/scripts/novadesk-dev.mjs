import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, resolve } from 'node:path';

const manifest = JSON.parse(await readFile('package.json', 'utf8'));
manifest.name += '-dev';
const folder = resolve('.novadesk-dev', manifest.name);
manifest.novadesk.page.title += ' Dev';
manifest.novadesk.options.port = 47824;
manifest.main = './plugin.mjs';
manifest.exports = { '.': manifest.main, './server': manifest.main };

await mkdir(folder, { recursive: true });
await cp('dist', `${folder}/dist`, {
  recursive: true,
  filter: (file) => !/^connection\.js(?:\.|$)/.test(basename(file)),
});
for (const file of [manifest.novadesk.page.file, 'dist/web/index.html']) {
  const path = resolve(folder, file);
  const html = await readFile(path, 'utf8');
  await writeFile(path, html.replace('<title>Skill Shelf', `<title>${manifest.novadesk.page.title}`));
}
await writeFile(resolve(folder, manifest.main), `import { fileURLToPath } from 'node:url';
import start from './dist/plugin.mjs';

export default (input, options) => start(input, {
  port: ${manifest.novadesk.options.port},
  dataDir: fileURLToPath(new URL('../data', import.meta.url)),
  ...options,
});
`);
await writeFile(`${folder}/package.json`, `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`Add this folder as a local NovaDesk plugin: ${folder}`);
