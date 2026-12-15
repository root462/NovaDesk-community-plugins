#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import {
  defaultBrunoDataDir,
  paths,
  readJson
} from '../lib/paths.mjs';
import {
  inspectBrunoPreferences,
  parseSelection,
  readBrunoPreferences
} from '../lib/bruno-store.mjs';

const jsonMode = process.argv.includes('--json');

function recentBackup(dir) {
  try {
    const entries = fs.readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort()
      .reverse();
    return entries[0] ? path.join(dir, entries[0], 'preferences.json') : null;
  } catch {
    return null;
  }
}

async function main() {
  const p = paths();
  const expectedDir = defaultBrunoDataDir();

  const linkInfo = { path: p.homeLink, target: null, isLink: false };
  try {
    const stat = fs.lstatSync(p.homeLink);
    linkInfo.isLink = stat.isSymbolicLink();
    linkInfo.target = fs.realpathSync(p.homeLink);
  } catch {
    /* link is created when NovaDesk loads the plugin */
  }

  const prefs = p.preferences
    ? readBrunoPreferences(p.preferences)
    : { ok: false, reason: 'preferences.json not found' };
  const aiInfo = prefs.ok
    ? inspectBrunoPreferences(prefs.store)
    : { ok: false, reason: prefs.reason };

  const selectionFile = readJson(p.selection);
  const selection = selectionFile.ok ? parseSelection(selectionFile.value) : null;
  const stateFile = readJson(p.state);

  const report = {
    ok: Boolean(p.preferences && prefs.ok),
    platform: process.platform,
    dataDir: p.dataDir || null,
    expectedDataDir: expectedDir,
    preferences: p.preferences || null,
    homeLink: linkInfo,
    selection: {
      path: p.selection,
      exists: selectionFile.ok,
      model: selection?.model ?? null,
      modelCount: selection?.models.length ?? 0
    },
    state: {
      path: p.state,
      active: Boolean(stateFile.ok && stateFile.value?.active)
    },
    ai: aiInfo,
    latestBackup: recentBackup(p.backups)
  };

  if (jsonMode) {
    console.log(JSON.stringify(report, null, 2));
    process.exit(report.ok ? 0 : 1);
  }

  console.log('Bruno NovaDesk plugin preflight');
  console.log('  data dir      :', report.dataDir ?? `(not found; expected ${expectedDir})`);
  console.log('  preferences   :', report.preferences ?? '(not found)');
  console.log(
    '  home link     :',
    `${linkInfo.path} -> ${linkInfo.target ?? '(created when NovaDesk loads the plugin)'}`
  );
  console.log(
    '  selection     :',
    selectionFile.ok
      ? `${selection?.model ?? '(invalid)'} (${selection?.models.length ?? 0} model(s))`
      : '(not connected)'
  );

  if (aiInfo.ok) {
    console.log(`  AI features   : ${aiInfo.aiEnabled ? 'enabled' : 'disabled'}`);
    console.log(`  endpoints     : ${aiInfo.endpointCount}`);
    console.log(
      `  NovaDesk row    : ${
        aiInfo.novadeskInstalled
          ? `present (${aiInfo.novadeskModelCount} model(s), active=${aiInfo.novadeskModel ?? 'none'})`
          : 'not written yet'
      }`
    );
    if (aiInfo.novadeskBaseURL) {
      console.log(`  base URL      : ${aiInfo.novadeskBaseURL}`);
    }
    console.log(`  plugin state  : ${report.state.active ? 'connected' : 'disconnected'}`);
    console.log(`  latest backup : ${report.latestBackup ?? '(none yet)'}`);
    console.log('\nREADY - Bruno preferences are readable.');
    process.exit(0);
  }

  console.log(`\nPROBLEM: ${aiInfo.reason}`);
  console.log('Open Bruno once so preferences.json is created, or set BRUNO_DATA_DIR.');
  process.exit(1);
}

main().catch((err) => {
  console.error('doctor failed:', err?.message ?? err);
  process.exit(1);
});

