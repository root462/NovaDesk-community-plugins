#!/usr/bin/env node
// Preflight for the Enjoy NovaDesk plugin.
//
// The plugin's agent descriptor runs in NovaDesk's moejs sandbox and cannot
// touch the filesystem or the environment, so everything that needs to look
// at the machine happens here, before the plugin is installed:
//
//   1. is Enjoy installed, and where is its database?
//   2. what does Enjoy's LLM configuration say now?
//   3. is NovaDesk's gateway answering?
//   4. has the plugin already wired Enjoy, and what did it write?
//
// Usage:
//   node tools/doctor.mjs
//   node tools/doctor.mjs --json
//   node tools/doctor.mjs --restore
//
// --restore puts back what the plugin wrote and the user has not changed
// since, for a machine where the plugin was removed while it was still wired.
//
// Exit codes: 0 ready, 1 Enjoy not found, 2 found but not usable.

import {
  bridgePath,
  isRecord,
  readJSON,
  readJSONFile,
  statePath,
  writeJSONIfChanged,
} from '../lib/constants.mjs';
import { discoverEnjoy } from '../lib/discovery.mjs';
import { isConnected, modelIds } from '../lib/bridge.mjs';
import { hasUserSettings, openDatabase, readSettings } from '../lib/settings.mjs';
import { revertSettings } from '../index.mjs';

/** A row with its key hidden: a report may be pasted into an issue. */
function redact(row) {
  if (!isRecord(row) || typeof row.key !== 'string' || !row.key) return row;
  return { ...row, key: '***' };
}

/** The backup with the key of its openai row hidden the same way. */
function redactHad(had) {
  if (!isRecord(had)) return null;
  const out = { ...had };
  if ('openai' in out) out.openai = redact(out.openai);
  return out;
}

function parseArgs(argv) {
  const out = { json: false, restore: false };
  for (const arg of argv) {
    if (arg === '--json') out.json = true;
    else if (arg === '--restore') out.restore = true;
    else if (arg === '-h' || arg === '--help') {
      console.log('usage: node tools/doctor.mjs [--json] [--restore]');
      process.exit(0);
    }
  }
  return out;
}

async function checkGateway() {
  const bridge = readJSON(bridgePath(), null);
  const baseUrl =
    bridge && typeof bridge === 'object' && bridge.provider
      ? bridge.provider.baseUrl
      : null;

  if (!baseUrl) {
    return { ok: false, reason: 'the plugin has not been wired to NovaDesk yet' };
  }

  try {
    const response = await fetch(`${baseUrl.replace(/\/+$/, '')}/models`, {
      signal: AbortSignal.timeout(5000),
    });
    const body = await response.json();
    const models = Array.isArray(body?.data) ? body.data.length : 0;
    return { ok: response.ok, baseUrl, models };
  } catch (error) {
    return { ok: false, baseUrl, reason: error.message };
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const report = { plugin: 'novadesk-agent-enjoy' };

  const found = discoverEnjoy();
  report.enjoy = found;

  if (!found.ok) {
    if (options.json) console.log(JSON.stringify(report, null, 2));
    else console.log(`Enjoy was not found: ${found.reason}`);
    process.exit(1);
  }

  const db = await openDatabase(found.database);
  try {
    report.hasUserSettings = hasUserSettings(db);
    if (!report.hasUserSettings) {
      if (options.json) console.log(JSON.stringify(report, null, 2));
      else console.log(`${found.database} has no user_settings table`);
      process.exit(2);
    }

    const current = readSettings(db);
    report.current = {
      openai: redact(current.openai ?? null),
      gpt_engine: current.gpt_engine ?? null,
    };

    const bridge = readJSON(bridgePath(), null);
    report.bridge = {
      path: bridgePath(),
      exists: Boolean(bridge),
      connected: isConnected(bridge),
      models: modelIds(bridge).length,
    };

    const stateRead = readJSONFile(statePath());
    const state =
      stateRead.exists && !stateRead.error && isRecord(stateRead.value)
        ? stateRead.value
        : null;
    report.state = {
      path: statePath(),
      exists: stateRead.exists,
      error: stateRead.error ?? null,
      had: redactHad(state?.had),
    };

    if (options.restore) {
      if (stateRead.exists && !state) {
        // The state file holds the only copy of the originals; a file that
        // cannot be read is not an empty backup.
        report.restore = { ok: false, reason: 'the plugin state file cannot be read; nothing was touched' };
      } else if (!isRecord(state?.had) || Object.keys(state.had).length === 0) {
        report.restore = { ok: false, reason: 'there is nothing to put back' };
      } else {
        const reverted = revertSettings(db, {
          had: state.had,
          wrote: isRecord(state.wrote) ? state.wrote : {},
        });
        writeJSONIfChanged(statePath(), {
          ...state,
          had: {},
          wrote: {},
          revertedAt: new Date().toISOString(),
        });
        report.restore = { ok: true, reverted };
      }
    }
  } finally {
    try {
      db.close();
    } catch {
      // already closed
    }
  }

  report.gateway = await checkGateway();

  if (options.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log('Enjoy');
    console.log(`  database : ${found.database}`);
    console.log(`  found by : ${found.source}`);
    console.log(`  gateway  : ${report.gateway.ok ? 'answering' : report.gateway.reason}`);
    console.log('NovaDesk');
    console.log(`  bridge   : ${report.bridge.path}`);
    console.log(`  connected: ${report.bridge.connected}`);
    console.log(`  models   : ${report.bridge.models}`);
    console.log('Enjoy now');
    console.log(`  engine   : ${JSON.stringify(report.current.gpt_engine)}`);
    console.log(`  provider : ${JSON.stringify(report.current.openai)}`);
    if (options.restore) {
      console.log(`  restored : ${JSON.stringify(report.restore)}`);
    }
  }

  const usable = report.hasUserSettings && report.gateway.ok !== false;
  process.exit(usable ? 0 : 2);
}

main().catch((error) => {
  console.error(error.message);
  process.exit(2);
});
