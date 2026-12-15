import { createHash, randomUUID } from 'node:crypto';
import { mkdir, open, readFile, rename, rm, stat } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';

export function validDay(day) {
  if (typeof day !== 'string' || !/^[0-9]{8}$/.test(day)) return false;
  const year = Number(day.slice(0, 4));
  const month = Number(day.slice(4, 6));
  const date = Number(day.slice(6));
  const parsed = new Date(Date.UTC(year, month - 1, date));
  return year >= 2020 && parsed.getUTCFullYear() === year && parsed.getUTCMonth() + 1 === month && parsed.getUTCDate() === date;
}

export function nextReset(day) {
  return new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(4, 6)) - 1, Number(day.slice(6)) + 1) - 8 * 3600000).toISOString();
}

export function createStore(directory) {
  const root = typeof directory === 'string' && isAbsolute(directory) ? join(directory, 'jarvisai-plugin') : undefined;
  const hash = uid => createHash('sha256').update(uid).digest('hex');
  const validAttempts = attempts => attempts && typeof attempts === 'object' && !Array.isArray(attempts) && Object.keys(attempts).every(day => validDay(day) && ['pending', 'done', 'uncertain'].includes(attempts[day]?.state));
  async function read(location) {
    try { const value = JSON.parse(await readFile(location, 'utf8')); if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('invalid state'); return value; }
    catch (error) { if (error.code === 'ENOENT') return null; throw new Error('账号记录损坏或不可读，已停止操作。'); }
  }
  async function save(location, state) {
    const temporary = location + '.' + randomUUID() + '.tmp';
    try {
      const file = await open(temporary, 'wx', 0o600);
      try { await file.writeFile(JSON.stringify(state)); await file.sync(); }
      finally { await file.close(); }
      await rename(temporary, location);
      if (process.platform !== 'win32') {
        const folder = await open(join(root, 'accounts'), 'r');
        try { await folder.sync(); } finally { await folder.close(); }
      }
    } finally { await rm(temporary, { force: true }); }
  }
  return {
    async transaction(uid, callback) {
      if (!root) throw new Error('缺少 NovaDesk 持久化目录，已停止签到。');
      if (!/^[1-9][0-9]*$/.test(String(uid))) throw new Error('缺少经服务器验证的账号 ID。');
      const accountHash = hash(String(uid));
      const folder = join(root, 'accounts');
      await mkdir(folder, { recursive: true, mode: 0o700 });
      // 保留旧锁语义；新版本每个账号独立加锁。 / Respect old locks; new accounts lock independently.
      try { await stat(join(root, 'state.lock')); throw new Error('旧版账号锁尚未释放，已停止操作。'); }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
      const location = join(folder, accountHash + '.json');
      const lock = join(folder, accountHash + '.lock');
      try { await mkdir(lock, { mode: 0o700 }); }
      catch (error) {
        if (error.code === 'EEXIST') throw new Error('签到安全锁正在占用或需要人工恢复；未提交签到。');
        throw new Error('无法建立签到安全锁；未提交签到。');
      }
      try {
        let state = await read(location);
        if (!state) {
          const legacy = await read(join(root, 'state.json'));
          if (legacy && (legacy.version !== 1 || !(legacy.accountHash === null || /^[a-f0-9]{64}$/.test(legacy.accountHash ?? '')) || !validAttempts(legacy.attempts))) throw new Error('旧版签到记录损坏，已停止迁移。');
          state = { version: 2, accountHash, attempts: legacy?.accountHash === accountHash ? legacy.attempts : {}, provisions: {} };
          await save(location, state);
        }
        if (state.version !== 2 || state.accountHash !== accountHash || !validAttempts(state.attempts) || !state.provisions || typeof state.provisions !== 'object' || Array.isArray(state.provisions) || Object.entries(state.provisions).some(([group, record]) => !/^[1-9][0-9]*$/.test(group) || !['pending', 'done', 'uncertain'].includes(record?.state))) {
          throw new Error('签到记录格式不正确；未提交签到。');
        }
        return await callback(state, () => save(location, state));
      } finally { await rm(lock, { recursive: true }); }
    },
    hash,
  };
}
