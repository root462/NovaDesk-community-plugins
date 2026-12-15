import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';

// Expose only the two NovaDesk preferences that determine its ledger windows.
export function hostCalendar(directory) {
  const fallback = { dayStart: 0 };
  if (!directory) return () => fallback;
  const file = join(directory, 'settings.json');
  let version, calendar = fallback, pending;

  async function read() {
    try {
      const { ino, mtimeMs, size } = await stat(file);
      const next = `${ino}:${mtimeMs}:${size}`;
      if (version === next) return calendar;
      const settings = JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, ''));
      const hour = settings?.dayStart, name = settings?.timeZone;
      const value = { dayStart: Number.isInteger(hour) && hour >= 0 && hour <= 6 ? hour : 0 };
      if (typeof name === 'string' && /^[A-Za-z]/.test(name)) {
        try { value.timeZone = new Intl.DateTimeFormat('en', { timeZone: name }).resolvedOptions().timeZone; }
        catch { /* NovaDesk uses the system zone when the configured name is invalid. */ }
      }
      version = next;
      calendar = value;
      return value;
    } catch {
      version = undefined;
      return fallback;
    }
  }
  return () => pending ??= read().finally(() => { pending = undefined; });
}
