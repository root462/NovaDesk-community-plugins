import { readFile, mkdir, open, rename, unlink } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

export class StateStore {
  constructor(file) { this.file = file; this.damaged = false; this.queue = Promise.resolve(); }
  async load() {
    try {
      const data = JSON.parse(await readFile(this.file, 'utf8'));
      if (data.version !== 1 || !Array.isArray(data.projects) || data.projects.length > 2000 || !Array.isArray(data.settings?.scanRoots) || !Array.isArray(data.settings?.ignored)) throw new Error('shape');
      if (data.settings.scanRoots.length > 32 || data.settings.ignored.length > 10000 || data.settings.scanRoots.some(value => typeof value !== 'string' || !path.isAbsolute(value) || value.length > 4096) || data.settings.ignored.some(value => typeof value !== 'string' || value.length > 128)) throw new Error('shape');
      if (data.projects.some(project => !project || typeof project.path !== 'string' || !path.isAbsolute(project.path) || typeof project.id !== 'string' || !/^[a-f0-9]{64}$/.test(project.id) || typeof project.name !== 'string' || typeof project.last !== 'string' || !Array.isArray(project.sources) || project.sources.some(value => !['sessions', 'library', 'scan'].includes(value)) || !['ready', 'pending', 'inaccessible', 'empty'].includes(project.status))) throw new Error('shape');
      return data;
    } catch (error) {
      if (error.code === 'ENOENT') return { version: 1, projects: [], settings: { scanRoots: [], ignored: [] } };
      this.damaged = true;
      throw new Error('插件状态损坏；已保留原文件，请备份后修复或移走。');
    }
  }
  save(data) {
    const next = this.queue.catch(() => {}).then(async () => {
      if (this.damaged) throw new Error('状态损坏，禁止覆盖。');
      await mkdir(path.dirname(this.file), { recursive: true });
      const temporary = this.file + '.' + randomUUID() + '.tmp';
      try {
        const handle = await open(temporary, 'wx', 0o600);
        try { await handle.writeFile(JSON.stringify(data)); await handle.sync(); } finally { await handle.close(); }
        await rename(temporary, this.file);
      } finally { await unlink(temporary).catch(() => {}); }
    });
    this.queue = next;
    return next;
  }
}
