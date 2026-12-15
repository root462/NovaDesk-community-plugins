import { randomBytes, randomUUID } from 'node:crypto';
import { mkdir, lstat, readFile, writeFile, link, unlink, rename, open } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { homedir } from 'node:os';
export const dataDirectory = () => join(process.env.LOCALAPPDATA || join(homedir(), '.local', 'share'), 'NovaDeskLauncherEnhance');
export async function assertSecureAncestors(directory) {
  for (let p = directory; ; p = dirname(p)) {
    try { if ((await lstat(p)).isSymbolicLink()) throw new Error('启动器数据路径不能包含符号链接。'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    if (dirname(p) === p) break;
  }
}
export async function secureDirectory(directory) {
  await assertSecureAncestors(directory);
  await mkdir(directory, { recursive: true, mode: 0o700 });
}
export async function readJson(file, fallback) {
  try {
    await assertSecureAncestors(dirname(file));
    if ((await lstat(file)).isSymbolicLink()) throw new Error('启动器数据文件不能是符号链接。');
    return JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, ''));
  } catch (e) { if (e.code === 'ENOENT' && fallback !== undefined) return fallback; throw e; }
}
export async function writeJson(file, data) {
  await secureDirectory(dirname(file));
  try { if ((await lstat(file)).isSymbolicLink()) throw new Error('启动器数据文件不能是符号链接。'); } catch(e) { if(e.code !== 'ENOENT') throw e; }
  const temp = `${file}.${randomUUID()}.tmp`;
  try { await writeFile(temp, JSON.stringify(data, null, 2), { flag: 'wx', mode: 0o600 }); await rename(temp, file); }
  finally { await unlink(temp).catch(e => { if (e.code !== 'ENOENT') throw e; }); }
}
export async function connectionFor({ port = 47824, directory = dataDirectory() } = {}) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('端口无效。');
  await secureDirectory(directory);
  const file = join(directory, `connection-${port}.json`);
  let data = await readJson(file, null);
  if (!data) {
    const temp = `${file}.${randomUUID()}.tmp`;
    try {
      await writeFile(temp, JSON.stringify({ schemaVersion: 1, accessKey: randomBytes(32).toString('hex') }), { flag: 'wx', mode: 0o600 });
      try { await link(temp, file); } catch(e) { if(e.code !== 'EEXIST') throw e; }
    } finally { await unlink(temp).catch(e => { if(e.code !== 'ENOENT') throw e; }); }
    data = await readJson(file);
  }
  if (data.schemaVersion !== 1 || !/^[a-f0-9]{64}$/.test(data.accessKey)) throw new Error('启动器连接凭据损坏。');
  return { accessKey: data.accessKey, url: `http://127.0.0.1:${port}/_launcher/${data.accessKey}/` };
}
export async function claimSession(directory, session) {
  if (!session || !/^\d+-[a-f0-9]+$/.test(session.id)) return false;
  await secureDirectory(directory);
  const file = join(directory, `session-${session.id}.json`);
  try {
    const handle = await open(file, 'wx', 0o600);
    try { await handle.writeFile(JSON.stringify({ session, claimedAt: new Date().toISOString() })); } finally { await handle.close(); }
    return true;
  } catch(e) { if(e.code === 'EEXIST') return false; throw e; }
}
export function validateSettings(data) {
  if (!data || Object.keys(data).some(k => k !== 'autostart') || !Array.isArray(data.autostart) || data.autostart.length > 200 || data.autostart.some(x => typeof x !== 'string' || !/^[a-z0-9-]{1,300}$/.test(x))) throw new Error('自动启动设置格式无效。');
  return { schemaVersion: 1, autostart: [...new Set(data.autostart)] };
}
