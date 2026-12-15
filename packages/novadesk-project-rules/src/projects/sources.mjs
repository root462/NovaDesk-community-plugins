import { createExecutor } from './novadesk-cli.mjs';

export async function loadSources(execute = createExecutor(), limit = 1000) {
  const records = [];
  const sources = [];
  for (const name of ['sessions', 'library']) {
    try {
      const result = await execute(name === 'sessions' ? ['sessions', '--json', '--limit', String(limit)] : ['library', 'project', '--json']);
      if (!Array.isArray(result)) throw new Error('shape');
      const selected = result.slice(0, name === 'sessions' ? limit : 2000);
      const metadata = [];
      let skipped = false;
      for (const row of selected) {
        const directory = name === 'sessions' ? row?.cwd : row?.dir;
        if (typeof directory !== 'string' || !directory.trim() || directory.length > 4096) { skipped = true; continue; }
        const time = name === 'sessions' && typeof row.last === 'string' ? Date.parse(row.last) : NaN;
        metadata.push({ path: directory, source: name, last: Number.isFinite(time) ? new Date(time).toISOString() : '' });
      }
      if (selected.length && !metadata.length) throw new Error('shape');
      records.push(...metadata);
      sources.push({ name, status: skipped || result.length >= (name === 'sessions' ? limit : 2000) ? 'limited' : 'ok' });
    } catch { sources.push({ name, status: 'unavailable' }); }
  }
  return { records, sources };
}
