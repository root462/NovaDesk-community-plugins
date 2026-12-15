import { mkdtemp, mkdir, writeFile, rm, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

export async function fixture(context, files = {}) {
  const prefix = path.join(await realpath(tmpdir()), 'novadesk-rules-');
  const root = await mkdtemp(prefix);
  context.after(async () => {
    if (!path.resolve(root).startsWith(path.resolve(prefix))) throw new Error('Unsafe fixture cleanup');
    await rm(root, { recursive: true, force: true });
  });
  for (const [name, content] of Object.entries(files)) {
    const target = path.resolve(root, name);
    if (path.relative(root, target).startsWith('..')) throw new Error('Unsafe fixture path');
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, content);
  }
  return root;
}
