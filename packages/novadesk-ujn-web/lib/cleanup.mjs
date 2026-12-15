import fs from 'node:fs';
import path from 'node:path';
import { deleteSession, listSessions, sessionsDir } from './session.mjs';

export const MAX_IDLE_MS = 30 * 24 * 60 * 60 * 1000;

function looksLikePath(spec) {
  return (
    spec.startsWith('.') ||
    spec.startsWith('/') ||
    spec.startsWith('\\') ||
    spec.startsWith('file:') ||
    /^[A-Za-z]:[\\/]/.test(spec)
  );
}

/**
 * True unless NovaDesk's plugins.json is readable, lists plugins, and none of
 * them is this plugin. Ambiguous cases (unreadable file, folder specs) count as
 * installed so a session is never destroyed by a wrong guess.
 */
export function pluginInstalled(directory) {
  let raw;
  try {
    raw = fs.readFileSync(path.join(directory, 'plugins.json'), 'utf8');
  } catch {
    return true;
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return true;
  }
  const plugins = Array.isArray(parsed?.plugins) ? parsed.plugins : null;
  if (!plugins || plugins.length === 0) return true;
  const specs = plugins.map((entry) => (typeof entry?.spec === 'string' ? entry.spec : ''));
  if (specs.some((spec) => looksLikePath(spec))) return true;
  return specs.some((spec) => spec.includes('ujn-web'));
}

/**
 * Remove stored campus sessions: all of them once the plugin is gone from
 * NovaDesk, and the idle ones otherwise.
 */
export function cleanupSessions(dataDir, options = {}) {
  const { installed = true, now = Date.now(), maxIdleMs = MAX_IDLE_MS } = options;
  const removed = [];
  const pruned = [];
  if (!installed) {
    for (const session of listSessions(dataDir)) removed.push(session.id);
    try {
      fs.rmSync(sessionsDir(dataDir), { recursive: true, force: true });
    } catch {
      /* nothing left to remove */
    }
    return { removed, pruned };
  }
  for (const session of listSessions(dataDir)) {
    if (now - session.lastUsedAt > maxIdleMs) {
      deleteSession(dataDir, session.id);
      pruned.push(session.id);
    }
  }
  return { removed, pruned };
}
