import fs from 'node:fs';
import {
  backupPreferences,
  paths,
  readJson,
  syncHomeLink,
  writeJsonAtomic
} from './lib/paths.mjs';
import {
  applySelectionToPreferences,
  parseSelection,
  readBrunoPreferences,
  restorePreferences
} from './lib/bruno-store.mjs';

const STARTED = Symbol.for('novadesk.agent.bruno.started.v1');
const POLL_MS = 2000;

function stateWithoutTimestamp(state) {
  if (!state || typeof state !== 'object') return state;
  const { lastSyncedAt, ...rest } = state;
  return rest;
}

function sameState(a, b) {
  return JSON.stringify(stateWithoutTimestamp(a)) === JSON.stringify(stateWithoutTimestamp(b));
}

function isActiveState(value) {
  return Boolean(value && typeof value === 'object' && value.active === true && value.version === 1);
}

function preferenceFileMode(file) {
  try {
    return fs.statSync(file).mode & 0o777;
  } catch {
    return 0o600;
  }
}

export async function runSyncOnce(env = process.env, platform = process.platform) {
  const home = syncHomeLink(env, platform);
  const p = paths(env, platform);
  if (!p.preferences) {
    return { ok: false, stage: 'detect', home, reason: home.reason || 'Bruno preferences.json not found' };
  }

  const selectionFile = readJson(p.selection);
  if (!selectionFile.ok && !selectionFile.missing) {
    return {
      ok: false,
      stage: 'selection',
      home,
      reason: `unreadable selection file: ${selectionFile.error}`
    };
  }
  const selection = selectionFile.ok ? parseSelection(selectionFile.value) : null;

  const stateFile = readJson(p.state);
  const prevState = stateFile.ok && isActiveState(stateFile.value) ? stateFile.value : null;

  if (!selection) {
    if (!prevState) {
      return { ok: true, stage: 'idle', home, changed: false };
    }

    const current = readBrunoPreferences(p.preferences);
    if (!current.ok) {
      return { ok: false, stage: 'preferences', home, reason: current.reason };
    }

    const restored = restorePreferences(current.store, prevState);
    if (restored.changed) {
      await writeJsonAtomic(p.preferences, restored.store, {
        indent: '\t',
        mode: preferenceFileMode(p.preferences)
      });
    }
    fs.rmSync(p.state, { force: true });
    return {
      ok: true,
      stage: 'restore',
      home,
      changed: restored.changed
    };
  }

  const current = readBrunoPreferences(p.preferences);
  if (!current.ok) {
    return { ok: false, stage: 'preferences', home, reason: current.reason };
  }

  const applied = applySelectionToPreferences(current.store, selection, prevState);
  if (!applied.ok) {
    return { ok: false, stage: 'preferences', home, reason: applied.reason };
  }

  if (applied.changed && !prevState) {
    try {
      await backupPreferences(p.preferences, p.backups);
    } catch (err) {
      return {
        ok: false,
        stage: 'backup',
        home,
        reason: `could not back up preferences before writing: ${err?.message ?? err}`
      };
    }
  }

  const nextState = {
    ...applied.state,
    lastSyncedAt: new Date().toISOString()
  };
  if (!prevState || applied.changed || !sameState(prevState, nextState)) {
    // Persist the restore snapshot first. If the process dies before the
    // preferences write, the next tick can retry without losing the original.
    await writeJsonAtomic(p.state, nextState, { indent: 2, mode: 0o600 });
  }

  if (applied.changed) {
    await writeJsonAtomic(p.preferences, applied.store, {
      indent: '\t',
      mode: preferenceFileMode(p.preferences)
    });
  }

  return {
    ok: true,
    stage: 'sync',
    home,
    changed: applied.changed,
    modelCount: applied.modelCount,
    activeModel: applied.activeModel?.modelId ?? null,
    endpointName: applied.endpoint?.name ?? null
  };
}

function start(input) {
  if (globalThis[STARTED]) return;
  globalThis[STARTED] = true;

  const log = (level, message) => {
    try {
      input?.client?.app?.log?.({ body: { service: 'bruno', level, message } })?.catch?.(() => {});
    } catch {
      /* logging must never crash the plugin host */
    }
  };

  let lastMessage = '';
  const say = (level, message) => {
    if (message === lastMessage) return;
    lastMessage = message;
    log(level, message);
  };

  let busy = false;
  const tick = () => {
    if (busy) return;
    busy = true;
    runSyncOnce()
      .then((result) => {
        if (!result.ok) {
          if (result.stage !== 'detect') say('warn', `bruno: ${result.reason}`);
          return;
        }
        if (result.stage === 'sync' && result.changed) {
          say('info', `bruno: synced ${result.modelCount} model(s) into preferences.json`);
        } else if (result.stage === 'restore' && result.changed) {
          say('info', 'bruno: removed NovaDesk endpoint and restored previous AI settings');
        }
      })
      .catch((err) => {
        say('error', `bruno: ${err?.message ?? err}`);
      })
      .finally(() => {
        busy = false;
      });
  };

  tick();
  setInterval(tick, POLL_MS).unref?.();
}

async function runPlugin(input) {
  start(input);
  return {};
}

export default {
  id: 'bruno-agent',
  server: runPlugin
};

