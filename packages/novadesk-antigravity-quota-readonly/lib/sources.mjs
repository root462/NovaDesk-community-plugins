import path from "node:path";
import { readCache, rememberSnapshot, saveSnapshot } from "./cache.mjs";
import { createDesktopReader, desktopSnapshotFiles } from "./desktop.mjs";
import { getCacheDir } from "./paths.mjs";
import {
  readHookWebDav, sameWebDavConfig, webDavCacheFile, WEBDAV_HOOK_FILE,
} from "./webdav.mjs";

export function newestReading(readings) {
  return readings.reduce((latest, reading) => {
    const time = Date.parse(reading?.snapshot?.updatedAt);
    if (!Number.isFinite(time)) return latest;
    return !latest || time > Date.parse(latest.snapshot.updatedAt) ? reading : latest;
  }, null);
}

export function createQuotaSources({ desktopOptions, cacheDir } = {}) {
  const readDesktop = createDesktopReader(desktopOptions);
  const root = cacheDir ?? getCacheDir();
  const cliFile = path.join(root, "quota-cache.json");
  const desktopFile = path.join(root, "desktop-quota-cache.json");
  const cliHookFile = cacheDir && path.join(cacheDir, "hook", WEBDAV_HOOK_FILE);
  const cachedReading = (file, kind) => {
    const { lastGood } = readCache(file);
    return lastGood && Object.keys(lastGood.buckets ?? {}).length ? { kind, snapshot: lastGood } : null;
  };

  return {
    desktopFiles: desktopSnapshotFiles(desktopOptions),
    cli(config, destination) {
      const reading = cachedReading(destination ?? cliFile, "cli");
      if (reading?.snapshot.desktopSource) return { ...reading, kind: "desktop", cached: true };
      if (reading && config && reading.snapshot.source === "statusline") {
        const hook = readHookWebDav(cliHookFile);
        reading.syncable = sameWebDavConfig(config, hook) &&
          (!hook.linkedAt || Date.parse(reading.snapshot.updatedAt) >= Date.parse(hook.linkedAt));
      }
      return reading;
    },
    desktop(config, destination) {
      const { lastGood, status } = readDesktop();
      const file = config ? webDavCacheFile(config, root, true) : desktopFile;
      if (lastGood) {
        rememberSnapshot(file, lastGood);
        let saveFailed = false;
        if (destination && !(readCache(destination).lastGood?.updatedAt >= lastGood.updatedAt)) {
          try {
            const saved = saveSnapshot(lastGood, { cacheFile: destination, shared: true, silentOnBusy: true });
            saveFailed = !(saved.lastGood?.updatedAt >= lastGood.updatedAt);
          } catch {
            saveFailed = true;
          }
        }
        return { reading: { kind: "desktop", snapshot: lastGood }, saveFailed };
      }
      const previous = status !== "desktopAmbiguous" ? cachedReading(file, "desktop") : null;
      return { status, reading: previous && { ...previous, cached: true } };
    },
    mirror(config) {
      return cachedReading(webDavCacheFile(config, root), "mirror");
    },
    rememberRemote(config, snapshot) {
      rememberSnapshot(webDavCacheFile(config, root), snapshot);
    },
  };
}
