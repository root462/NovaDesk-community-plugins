'use strict';

process.title = 'novadesk-gemini-web-cleanup';

const fs = require('node:fs');

const cfg = JSON.parse(process.env.NOVADESK_CLEANUP_CFG || '{}');
const {
  novadeskDir,
  pluginRoot,
  studioDir,
  webDir,
  pidFile,
  mode = 'watch',
  pollMs = 2000
} = cfg;

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function removePidFile() {
  if (!pidFile) return;
  try {
    const recorded = Number(fs.readFileSync(pidFile, 'utf8').trim());
    if (recorded === process.pid) {
      fs.rmSync(pidFile, { force: true });
    }
  } catch {}
}

(async () => {
  try {
    // Load the cleanup module into memory immediately on startup so the watcher still has all
    // code in memory even after `bun remove` deletes node_modules/novadesk-gemini-web from disk.
    const {
      isPluginInNovaDesk,
      hasDownloadedAssets,
      cleanDownloadedAssets
    } = await import('./cleanup.mjs');

    if (mode === 'immediate') {
      await cleanDownloadedAssets({ studioDir, webDir });
      return;
    }

    for (;;) {
      const state = isPluginInNovaDesk(novadeskDir, { pluginRoot });
      if (state === false) {
        await cleanDownloadedAssets({ studioDir, webDir });
        return;
      }
      if (!hasDownloadedAssets({ studioDir, webDir })) {
        return;
      }
      await sleep(pollMs);
    }
  } catch {
    // Best-effort background cleanup
  } finally {
    removePidFile();
  }
})();
