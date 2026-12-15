// How NovaDesk is set to show numbers, so the page writes them the same way:
// Settings › language (lang), the currency (currency, totalCurrency), the
// Chinese units switch (chineseUnits: 万 / 亿 instead of K / M / B) and the
// time zone its Usage page counts days in (timeZone; "" is the computer's).
//
// Read with `novadesk settings list --json`, which is what the Settings page
// saves; when no novadesk answers, from settings.json in its config folder.
// The plugin's own options override each one ("auto" follows NovaDesk).

import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Display } from "./shared/types";
import { validZone } from "./shared/zone";
import { configDirCandidates, run, withNovaDesk, type SourceOptions } from "./source";

export interface DisplayOptions extends SourceOptions {
  currency?: string; // auto | usd | cny
  units?: string; // auto | zh | en
  timeZone?: string; // auto | an IANA zone
  usdCny?: number;
}

type Raw = Partial<{ lang: string; currency: string; totalCurrency: string; chineseUnits: boolean; timeZone: string }>;

function fromList(list: unknown): Raw {
  const out: Raw = {};
  if (!Array.isArray(list)) return out;
  for (const s of list) {
    if (!s || typeof s !== "object") continue;
    const { key, value } = s as { key?: string; value?: unknown };
    if (key === "lang" && typeof value === "string") out.lang = value;
    if (key === "currency" && typeof value === "string") out.currency = value;
    if (key === "totalCurrency" && typeof value === "string") out.totalCurrency = value;
    if (key === "chineseUnits") out.chineseUnits = value === true || value === "on" || value === "true";
    if (key === "timeZone" && typeof value === "string") out.timeZone = value;
  }
  return out;
}

function fromFile(options: SourceOptions): Raw {
  for (const dir of configDirCandidates(options)) {
    try {
      const s = JSON.parse(readFileSync(join(dir, "settings.json"), "utf8"));
      if (s && typeof s === "object") {
        return {
          lang: typeof s.lang === "string" ? s.lang : undefined,
          currency: typeof s.currency === "string" ? s.currency : undefined,
          totalCurrency: typeof s.totalCurrency === "string" ? s.totalCurrency : undefined,
          chineseUnits: s.chineseUnits === true,
          timeZone: typeof s.timeZone === "string" ? s.timeZone : undefined,
        };
      }
    } catch {
      // the next folder
    }
  }
  return {};
}

export async function readNovaDeskSettings(options: SourceOptions = {}): Promise<{ raw: Raw; from: "cli" | "file" | "none" }> {
  try {
    const raw = await withNovaDesk(options, async (bin) => fromList(JSON.parse(await run(bin, ["settings", "list", "--json"], 15_000))));
    if (Object.keys(raw).length) return { raw, from: "cli" };
  } catch {
    // an older novadesk, or none to run
  }
  const raw = fromFile(options);
  return { raw, from: Object.keys(raw).length ? "file" : "none" };
}

function fxRate(): number {
  try {
    const fx = JSON.parse(readFileSync(join(homedir(), ".cache", "novadesk", "fxrate.json"), "utf8"));
    return Number(fx?.rate) > 0 ? Number(fx.rate) : 0;
  } catch {
    return 0;
  }
}

export function systemZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}

// What the page shows numbers in: the plugin's options first, else NovaDesk's.
export function resolveDisplay(raw: Raw, options: DisplayOptions, from: string): Display {
  const lang = raw.lang && raw.lang !== "system" ? raw.lang : "";

  const units = String(options.units || "auto").toLowerCase();
  const chineseUnits = units === "zh" ? true : units === "en" ? false : raw.chineseUnits === true;

  const asked = String(options.currency || "auto").toLowerCase();
  const novadeskCur = (raw.totalCurrency || raw.currency || "usd").toLowerCase();
  let currency: "usd" | "cny" = (asked === "usd" || asked === "cny" ? asked : novadeskCur) === "cny" ? "cny" : "usd";
  const rate = currency === "cny" ? Number(options.usdCny) || fxRate() : 1;
  if (currency === "cny" && !(rate > 0)) currency = "usd";

  const zAsked = String(options.timeZone || "auto");
  const timeZone = zAsked !== "auto" && validZone(zAsked) ? zAsked : validZone(raw.timeZone) ? raw.timeZone! : systemZone();

  return {
    lang,
    currency,
    rate: currency === "cny" ? rate : 1,
    chineseUnits,
    timeZone,
    from: {
      units: units === "zh" || units === "en" ? "plugin" : from,
      currency: asked === "usd" || asked === "cny" ? "plugin" : from,
      timeZone: zAsked !== "auto" && validZone(zAsked) ? "plugin" : raw.timeZone && validZone(raw.timeZone) ? from : "system",
    },
  };
}
