import fs from "node:fs";
import path from "node:path";
import { createQuotaSources, newestReading } from "./sources.mjs";
import { DEFAULT_CHECK_MINUTES, quotaForSync, syncWebDav } from "./webdav.mjs";

const RETRY_INTERVAL_MS = 90_000;
const WRITE_SETTLE_MS = 400;

function fileStat(file) {
  try {
    return fs.lstatSync(file);
  } catch {
    return null;
  }
}

export function watchQuotaSync(config, options = {}) {
  const { verify, cacheFile, includeCli = true } = options;
  const sources = options.sources ?? createQuotaSources(options);
  const files = sources.desktopFiles;
  const directories = new Map();
  for (const file of files) {
    const dir = path.dirname(file);
    const names = directories.get(dir) ?? new Set();
    names.add(path.basename(file).toLowerCase());
    directories.set(dir, names);
  }
  const watchers = new Map();
  const controller = new AbortController();
  let fingerprint;
  let settledAt;
  let desktop;
  let cli;
  let retryAfter = 0;
  let retryTimer;
  let timer;
  let dirty = true;
  let busy = false;

  function schedule() {
    dirty = true;
    if (timer || busy || controller.signal.aborted) return;
    timer = setTimeout(() => {
      timer = undefined;
      void scan();
    }, WRITE_SETTLE_MS);
    timer.unref?.();
  }

  function retry() {
    if (controller.signal.aborted || retryTimer) return;
    retryAfter = Date.now() + RETRY_INTERVAL_MS;
    retryTimer = setTimeout(() => {
      retryTimer = undefined;
      if (busy) schedule();
      else void scan(true);
    }, RETRY_INTERVAL_MS);
    retryTimer.unref?.();
  }

  function refreshWatchers() {
    for (const [dir, names] of directories) {
      const stat = fileStat(dir);
      const identity = stat?.isDirectory() ? `${stat.dev}:${stat.ino}` : null;
      const previous = watchers.get(dir);
      if (previous?.identity === identity) continue;
      previous?.watcher.close();
      watchers.delete(dir);
      if (!identity) continue;
      try {
        const watcher = fs.watch(dir, { persistent: false }, (_event, name) => {
          if (!name || names.has(name.toString().toLowerCase())) schedule();
        });
        watcher.on("error", () => {
          watcher.close();
          if (watchers.get(dir)?.watcher === watcher) watchers.delete(dir);
        });
        watchers.set(dir, { identity, watcher });
      } catch {
        // The metadata check also covers missing or unwatchable directories.
      }
    }
  }

  async function scan(periodic = false) {
    if (busy || controller.signal.aborted) return;
    busy = true;
    const changed = dirty;
    dirty = false;
    try {
      refreshWatchers();
      const next = files.map(file => {
        const stat = fileStat(file);
        return stat?.isFile() ? `${stat.ino}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}` : "";
      }).join("|");
      if (config && includeCli && (periodic || fingerprint === undefined)) cli = sources.cli(config, cacheFile);
      if (changed || next !== fingerprint) {
        fingerprint = next;
        desktop = sources.desktop(config, cacheFile).reading;
      }
      // The CLI hook uploads immediately. Include the cache here for retries while NovaDesk is running.
      const candidate = () => newestReading([desktop?.cached ? null : desktop, cli?.syncable ? cli : null]);
      if (!periodic && candidate()?.kind === "cli") cli = sources.cli(config, cacheFile);
      const snapshot = quotaForSync(candidate()?.snapshot);
      const ready = config && snapshot && (!settledAt || snapshot.updatedAt > settledAt) && Date.now() >= retryAfter;
      if ((periodic || ready) && verify && !(await verify())) {
        stop();
        return;
      }
      if (!ready || controller.signal.aborted) return;
      const result = await syncWebDav(config, snapshot, { signal: controller.signal });
      if (controller.signal.aborted) return;
      sources.rememberRemote(config, result.snapshot);
      if (!result.uploadFailed) {
        settledAt = result.snapshot.updatedAt;
      } else retry();
    } catch {
      retry();
    } finally {
      busy = false;
      if (dirty) schedule();
    }
  }

  const interval = setInterval(() => void scan(true), Math.round((config?.checkMinutes ?? DEFAULT_CHECK_MINUTES) * 60_000));
  interval.unref?.();
  function stop() {
    controller.abort();
    clearInterval(interval);
    clearTimeout(timer);
    clearTimeout(retryTimer);
    for (const { watcher } of watchers.values()) watcher.close();
    watchers.clear();
  }
  schedule();
  return stop;
}
