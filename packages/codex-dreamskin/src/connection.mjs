import { link, lstat, mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { randomBytes, randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

export function sessionDirectory() {
  return join(process.env.LOCALAPPDATA || join(homedir(), '.local', 'share'), 'NovaDeskDreamSkin');
}

export async function connectionFor({ port, directory = sessionDirectory(), legacyFile }) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('本地服务端口无效。');
  for (let current = directory; ; current = dirname(current)) {
    try {
      if ((await lstat(current)).isSymbolicLink()) throw new Error('编辑器连接目录不能包含符号链接。');
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (dirname(current) === current) break;
  }
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const file = join(directory, `connection-${port}.json`);
  const urlFor = key => `http://127.0.0.1:${port}/_dreamskin/${key}/`;
  async function read() {
    if ((await lstat(file)).isSymbolicLink()) throw new Error('编辑器连接文件不能是符号链接。');
    const data = JSON.parse(await readFile(file, 'utf8'));
    if (data.schemaVersion !== 1 || !/^[a-f0-9]{64}$/.test(data.accessKey)) throw new Error('编辑器连接凭据损坏。');
    return { accessKey: data.accessKey, url: urlFor(data.accessKey) };
  }
  try { return await read(); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  let accessKey;
  if (legacyFile) {
    try {
      const source = await readFile(legacyFile, 'utf8');
      const match = /^window\.dreamSkinConnection = ("[^"\r\n]*");\n$/.exec(source);
      if (match) {
        const url = new URL(JSON.parse(match[1]));
        if (url.origin === `http://127.0.0.1:${port}`) accessKey = /^\/_dreamskin\/([a-f0-9]{64})\/$/.exec(url.pathname)?.[1];
      }
    } catch (error) { if (error.code !== 'ENOENT' && !(error instanceof SyntaxError) && !(error instanceof TypeError)) throw error; }
  }
  accessKey ||= randomBytes(32).toString('hex');
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, JSON.stringify({ schemaVersion: 1, accessKey }), { flag: 'wx', mode: 0o600 });
    try { await link(temporary, file); }
    catch (error) { if (error.code !== 'EEXIST') throw error; }
  } finally { await unlink(temporary).catch(error => { if (error.code !== 'ENOENT') throw error; }); }
  return read();
}
