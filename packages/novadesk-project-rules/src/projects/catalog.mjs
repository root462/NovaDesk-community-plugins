import path from 'node:path';
import { realpath } from 'node:fs/promises';
import { digest } from '../files/read-document.mjs';
import { findProjectRoot } from './project-roots.mjs';
import { scanParents } from './parent-scan.mjs';
import { scanEntries } from '../rules/entry-scan.mjs';

export class Catalog {
  constructor({ store, sourceLoader }) { this.store = store; this.sourceLoader = sourceLoader; this.projects = new Map(); this.settings = { scanRoots: [], ignored: [] }; this.sources = []; this.warning = ''; }
  async load() {
    try {
      const data = await this.store.load();
      this.settings = data.settings;
      this.projects = new Map(data.projects.map(project => [project.id, project]));
    } catch (error) { this.warning = error.message; }
    return this.snapshot();
  }
  async persist() {
    try { await this.store.save({ version: 1, projects: [...this.projects.values()], settings: this.settings }); }
    catch { this.warning = '状态无法保存；原状态文件未覆盖。请检查插件数据目录。'; }
  }
  async refresh() {
    if (this.refreshing) return this.refreshing;
    this.refreshing = this.performRefresh();
    try { return await this.refreshing; } finally { this.refreshing = null; }
  }
  async performRefresh() {
    let loaded;
    try { loaded = await this.sourceLoader(); } catch { loaded = { records: [], sources: [{ name: 'novadesk', status: 'unavailable' }] }; }
    const scanned = await scanParents(this.settings.scanRoots);
    this.sources = [...loaded.sources, scanned.source];
    const records = [...loaded.records, ...scanned.records];
    const explicitRoots = [];
    for (const record of records.filter(record => record.source !== 'sessions')) {
      try { explicitRoots.push(await realpath(record.path)); } catch {}
    }
    const resolvedRoots = new Map();
    for (const record of records) {
      const directory = path.resolve(record.path);
      if (!resolvedRoots.has(directory)) {
        try { resolvedRoots.set(directory, await findProjectRoot(directory, explicitRoots)); }
        catch { resolvedRoots.set(directory, directory); }
      }
      const root = resolvedRoots.get(directory);
      const id = digest(root);
      let project = this.projects.get(id);
      if (!project && this.projects.size >= 2000) { this.warning = '项目数量达到 2000 上限，目录覆盖受限。'; continue; }
      project ??= { id, path: root, name: path.basename(root) || root, sources: [], last: '', status: 'pending', ruleCount: 0, partial: false };
      project.sources = [...new Set([...project.sources, record.source])];
      if (record.last > project.last) project.last = record.last;
      this.projects.set(id, project);
    }
    const projectRoots = [...this.projects.values()].map(project => project.path);
    for (const project of this.projects.values()) {
      try {
        const result = await scanEntries(project.path, { explicitRoots: projectRoots });
        project.ruleCount = result.entries.length;
        project.partial = result.partial;
        project.status = result.entries.length ? 'ready' : result.partial ? 'pending' : 'empty';
      } catch { project.status = 'inaccessible'; project.partial = false; }
    }
    await this.persist();
    return this.snapshot();
  }
  async updateSettings(settings) { this.settings = structuredClone(settings); await this.persist(); return this.snapshot(); }
  snapshot(query = '') {
    const ranks = { ready: 0, pending: 1, inaccessible: 1, empty: 2 };
    return { projects: [...this.projects.values()].filter(project => !this.settings.ignored.includes(project.id) && `${project.name} ${project.path}`.toLocaleLowerCase().includes(query.toLocaleLowerCase())).sort((first, second) => ranks[first.status] - ranks[second.status] || second.last.localeCompare(first.last) || first.name.localeCompare(second.name) || first.path.localeCompare(second.path)), sources: this.sources, settings: structuredClone(this.settings), warning: this.warning };
  }
}
