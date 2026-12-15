// page-worker.js - the build step, off novadesk's plugin thread.
//
// Building page/models-data.js is a catalog scan (loadCatalog + getNovaDeskModels
// + a match per model, ~0.3-0.4 s here) and the first fold of usage.jsonl is
// the whole call log (~0.5 s on 72 MB). Both used to run inside the plugin
// function novadesk awaits at load, and on its one shared plugin thread, so every
// other plugin's request waited behind them (PR #1576 fourth review).
//
// This worker owns both builds. The host posts { id, force } and gets back what
// was written; page-data.js keeps its byte offset and row count in this thread's
// module state, which is exactly where they belong: the host never parses.
const { parentPort, workerData } = require('node:worker_threads');

const pageData = require('./page-data');

const packageDir = workerData.packageDir;
const pageDir = workerData.pageDir;

parentPort.on('message', (msg) => {
  const started = Date.now();
  const out = { id: msg && msg.id, ok: true, error: '', models: null, usage: null, ms: 0 };
  try {
    // Usage first: the fold reads the log once and collects the model names it
    // mentions (observedModels), so the build below does not parse usage.jsonl
    // again. Only the bytes appended since the last tick are read; the first
    // call folds the whole log, and this thread is the one that may spend that
    // time (yetone, merge note on novadesk-community/plugins#1576).
    const usage = pageData.writeUsageData(packageDir, { pageDir: pageDir });
    out.usage = {
      ok: !!usage.ok,
      requests: usage.requests || 0,
      generated: !!usage.generated,
      error: usage.error || ''
    };
    const models = pageData.writePageData(packageDir, { pageDir: pageDir, force: !!(msg && msg.force) });
    out.models = {
      ok: !!models.ok,
      count: models.models || 0,
      generated: !!models.generated,
      error: models.error || ''
    };
    out.ok = !!models.ok && !!usage.ok;
    if (!out.ok) out.error = models.error || usage.error || 'build failed';
  } catch (error) {
    out.ok = false;
    out.error = error.message;
  }
  out.ms = Date.now() - started;
  parentPort.postMessage(out);
});
