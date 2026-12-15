import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  CLIENT_TOKEN_PARAM,
  DEFAULT_CYBER_DREAM_URL,
  DREAM_SENSITIVITY_PRESETS,
  MAX_DREAMS_PER_DAY,
} from "../config.ts";
import { UI_STRINGS, type UiLang, type UiStrings } from "./i18n.ts";

const UI_DIR = import.meta.dir;
const HTML_TEMPLATE_PATH = path.join(UI_DIR, "index.html");
const CSS_PATH = path.join(UI_DIR, "styles.css");
const CLIENT_ENTRY_PATH = path.join(UI_DIR, "client", "main.ts");
const PACKAGE_PATH = path.resolve(UI_DIR, "..", "..", "package.json");

const BUILD_CACHE_MS = 1000;
const UI_SOURCE_RE = /\.(?:ts|html|css|svg)$/;

interface StampedSource {
  rel: string;
  stamp: string;
}

let cachedTemplate: { stamp: string; html: string } | null = null;
let cachedCss: { stamp: string; css: string } | null = null;
let cachedJs: { key: string; promise: Promise<string> } | null = null;
let cachedSources: { at: number; files: StampedSource[] } | null = null;

function fileStamp(file: string): string {
  try {
    const stat = fs.statSync(file);
    return `${stat.mtimeMs}:${stat.size}`;
  } catch {
    return "0:0";
  }
}

function walkUiSources(dir: string, out: string[] = []): string[] {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkUiSources(full, out);
    else if (UI_SOURCE_RE.test(entry.name)) out.push(full);
  }
  return out;
}

/**
 * `mtime:size` of every file the page is built from, refreshed at most once a
 * second. The poll every open page runs against `/api/health` only pays for the
 * stat — hashing or re-reading is not on that path.
 */
function uiSources(): StampedSource[] {
  const now = Date.now();
  if (cachedSources && now - cachedSources.at < BUILD_CACHE_MS) return cachedSources.files;
  const files = walkUiSources(UI_DIR)
    .sort()
    .map((full) => ({ rel: path.relative(UI_DIR, full), stamp: fileStamp(full) }));
  cachedSources = { at: now, files };
  return files;
}

function sourceKey(): string {
  return uiSources()
    .map((f) => `${f.rel}:${f.stamp}`)
    .join("|");
}

/**
 * Identity of the page this process would serve right now: its UI sources plus
 * the package stamp (a version bump republishes both).
 *
 * The host keeps the panel's iframe alive across a plugin reload, so a new page
 * would otherwise sit behind the old document until novadesk itself restarts. The
 * page compares this id against the one its own markup was rendered with and
 * reloads when they differ.
 */
export function getBuildId(): string {
  const signature = `${sourceKey()}|pkg:${fileStamp(PACKAGE_PATH)}`;
  return createHash("sha1").update(signature).digest("hex").slice(0, 12);
}

function readTemplate(): string {
  const stamp = fileStamp(HTML_TEMPLATE_PATH);
  if (cachedTemplate?.stamp !== stamp) {
    cachedTemplate = { stamp, html: fs.readFileSync(HTML_TEMPLATE_PATH, "utf8") };
  }
  return cachedTemplate.html;
}

/**
 * Escape a value that lands inside an HTML attribute in the template.
 */
function escapeAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/**
 * Escape `<` inside inline JSON `<script>` blocks so `</script>` cannot break out.
 */
function safeInlineJson(value: unknown): string {
  return JSON.stringify(value).replace(/</g, "\\u003c");
}

/**
 * Self-contained Voight-Kampff Cyberpunk Dream Journal UI served by the local
 * Bun service. Uses strictly relative `api/...`, `app.css`, and `app.js` paths
 * so it works identically on `127.0.0.1:<port>` (desktop) and
 * `/_novadesk/service/<token>/` (novadesk web).
 *
 * All copy comes from `./i18n.ts`; the language is decided by the host (novadesk's
 * own language setting), so the page ships no language switch of its own.
 *
 * `archiveUrl` is the configured ELECTRIC SHEEP deployment (root = its home
 * page); it powers the "leave the sidebar" links instead of a hard-coded host.
 */
export function renderAppHtml(
  lang: UiLang = "zh",
  archiveUrl: string = DEFAULT_CYBER_DREAM_URL,
  clientToken = "",
  buildId: string = getBuildId(),
): string {
  const t = UI_STRINGS[lang];
  const homeUrl = escapeAttr(archiveUrl.replace(/\/+$/, "") || DEFAULT_CYBER_DREAM_URL);
  const bootConfig = safeInlineJson({
    i18n: t,
    sensitivityPresets: DREAM_SENSITIVITY_PRESETS,
    clientToken,
    clientTokenParam: CLIENT_TOKEN_PARAM,
    buildId,
  });

  return readTemplate().replace(/\{\{([a-zA-Z0-9_.]+)\}\}/g, (raw, key: string) => {
    if (key === "htmlLang") return t.htmlLang;
    if (key === "homeUrl") return homeUrl;
    if (key === "maxDreamsPerDay") return String(MAX_DREAMS_PER_DAY);
    if (key === "bootConfig") return bootConfig;
    // A fresh URL per build: even a webview that ignores no-store cannot hand
    // back the previous app.css/app.js after an update.
    if (key === "buildId") return buildId;
    if (key.startsWith("t.")) {
      const prop = key.slice(2) as keyof UiStrings;
      return escapeAttr(t[prop] ?? "");
    }
    return raw;
  });
}

export function getAppCss(): string {
  const stamp = fileStamp(CSS_PATH);
  if (cachedCss?.stamp !== stamp) {
    cachedCss = { stamp, css: fs.readFileSync(CSS_PATH, "utf8") };
  }
  return cachedCss.css;
}

export function getAppJs(): Promise<string> {
  // Imported client modules count: the entry file's own mtime says nothing
  // about a view it imports, so the whole UI tree is the cache key.
  const key = sourceKey();
  if (cachedJs?.key === key) return cachedJs.promise;

  const pending = (async () => {
    const result = await Bun.build({
      entrypoints: [CLIENT_ENTRY_PATH],
      target: "browser",
      minify: false,
    });
    if (!result.success) {
      const errors = result.logs.map((l) => l.message).join("; ");
      throw new Error(`Failed to bundle client UI: ${errors}`);
    }
    const output = result.outputs[0];
    if (!output) {
      throw new Error("Failed to bundle client UI: empty build output");
    }
    return await output.text();
  })();

  const entry = { key, promise: pending };
  cachedJs = entry;
  // A failed build is not the identity of anything: drop it so the next request
  // retries instead of serving the failure forever.
  pending.catch(() => {
    if (cachedJs === entry) cachedJs = null;
  });
  return pending;
}
