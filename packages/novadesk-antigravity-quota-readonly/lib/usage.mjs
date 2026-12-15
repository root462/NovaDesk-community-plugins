import os from "node:os";
import path from "node:path";
import { getCacheFile } from "./paths.mjs";
import { readCache, formatNovaDeskUsage, prettyBucketName } from "./cache.mjs";
import { messages } from "./i18n.mjs";
import { DESKTOP_KEY } from "./desktop.mjs";
import { savedCacheLocation } from "./cache-location.mjs";
import { collectionMode } from "./collection-mode.mjs";
import { createQuotaSources, newestReading } from "./sources.mjs";
import { isWebDavAuth, syncWebDav, webDavConfigFromAuth, WEBDAV_KEY } from "./webdav.mjs";

export const PROVIDER_ID = "novadesk-antigravity-quota-readonly";
export const PROVIDER_NAME = "antigravity-quota-readonly";

export function expandTilde(p) {
  if (typeof p !== "string") return "";
  if (p === "~") return os.homedir();
  if (p.startsWith("~/") || p.startsWith("~\\")) {
    return path.join(os.homedir(), p.slice(2));
  }
  return p;
}

export function resolveCacheFileFromAuth(auth) {
  return savedCacheLocation(auth) ?? customCacheFile(auth) ?? getCacheFile();
}

export function customCacheFile(auth) {
  const key = typeof auth?.key === "string" ? auth.key.trim() : "";
  if (
    key &&
    (key.toLowerCase().endsWith(".json") ||
      key.includes("/") ||
      key.includes("\\") ||
      key.startsWith("~"))
  ) {
    return path.resolve(expandTilde(key));
  }
  return null;
}

async function resolveSyncedReading(config, sources, cli, desktop, retryLocal) {
  const local = newestReading([desktop, cli]);
  try {
    let { snapshot } = await syncWebDav(config);
    const pending = retryLocal && newestReading([cli?.syncable ? cli : null, desktop?.cached ? null : desktop]);
    let uploadFailed = false;
    if (pending && (!snapshot || pending.snapshot.updatedAt > snapshot.updatedAt)) {
      // Retry a pending upload so the card can distinguish a write failure from a read failure.
      try {
        ({ snapshot, uploadFailed } = await syncWebDav(config, pending.snapshot));
      } catch {
        uploadFailed = true;
      }
    }
    if (snapshot) sources.rememberRemote(config, snapshot);
    const remote = snapshot ? { kind: "remote", snapshot } : null;
    const reading = newestReading([remote, local]);
    const status = uploadFailed ? "webDavUploadFailed"
      : !remote ? (reading ? "webDavFirstLocal" : "webDavWaiting")
      : reading === remote ? "webDavRemote"
        : reading.kind === "cli" && !reading.syncable ? "webDavUnlinkedCli" : "webDavLocalNewer";
    return { reading, status };
  } catch {
    const reading = newestReading([local, sources.mirror(config)]);
    return { reading, status: reading ? "webDavFallback" : "webDavFailed" };
  }
}

function renderReading(reading, accountLabel, locale) {
  if (!reading) return formatNovaDeskUsage(null, { accountLabel, locale });
  const text = messages(locale);
  const names = { cli: text.cliSnapshot, desktop: text.desktopSnapshot, remote: "WebDAV", mirror: text.webDavCached };
  const { kind, snapshot, cached } = reading;
  const remote = kind === "remote" || kind === "mirror";
  const buckets = remote ? Object.fromEntries(Object.entries(snapshot.buckets).map(([id, bucket]) => [
    id, { ...bucket, label: prettyBucketName(id) },
  ])) : snapshot.buckets;
  const usage = formatNovaDeskUsage({ lastGood: { ...snapshot, buckets } }, { accountLabel, locale });
  const source = usage.windows.find(window => window.aside && window.name === text.snapshot);
  if (source) source.name = cached ? text.cachedDesktop : names[kind];
  return usage;
}

export async function readUsageForNovaDesk(getAuth, options = {}) {
  const { locale } = options;
  const text = messages(locale);
  let auth = null;
  try {
    auth = typeof getAuth === "function" ? await getAuth() : null;
  } catch {
    auth = null;
  }
  const config = webDavConfigFromAuth(auth);
  const mode = collectionMode(auth);
  if (isWebDavAuth(auth) && !config) {
    return { plan: PROVIDER_NAME, user: WEBDAV_KEY, error: text.webDavInvalid, windows: [] };
  }
  const destination = savedCacheLocation(auth);
  const custom = !destination && !config && customCacheFile(auth);
  if (custom) {
    if (/^[\\/]{2}/.test(custom)) return { plan: PROVIDER_NAME, error: text.chooseLocal, windows: [] };
    return formatNovaDeskUsage(readCache(custom), { accountLabel: auth?.key, locale });
  }

  const sources = options.sources ?? createQuotaSources(options);
  const saved = mode.cli ? sources.cli(config, destination) : null;
  const { reading: desktop, status: desktopStatus, saveFailed } = mode.desktop
    ? sources.desktop(config, destination) : {};
  // A previously saved desktop reading cannot stand in for an ambiguous live account.
  const cli = saved?.kind === "desktop" && (!mode.desktop || desktopStatus === "desktopAmbiguous") ? null : saved;
  const primary = config ? await resolveSyncedReading(config, sources, cli, desktop, !mode.legacy) : null;
  const reading = primary ? primary.reading : newestReading([desktop, cli]);
  const usage = renderReading(reading, config ? WEBDAV_KEY : auth?.key === DESKTOP_KEY ? DESKTOP_KEY : "local", locale);
  if (!reading) {
    usage.windows[0].display = !config && desktopStatus &&
      (desktopStatus === "desktopAmbiguous" || auth?.key === DESKTOP_KEY || !mode.cli)
      ? text[desktopStatus] : mode.id === "none" ? text.chooseSourceMode : text.waitingSources;
  } else if (desktopStatus === "desktopAmbiguous") {
    usage.windows.push({ name: text.desktopSnapshot, display: text.desktopAmbiguous, aside: true });
  }
  if (primary) usage.windows.push({ name: "WebDAV", display: text[primary.status], aside: true });
  if (saveFailed) usage.windows.push({ name: text.snapshot, display: text.quotaCacheWriteFailed, aside: true });
  return usage;
}
