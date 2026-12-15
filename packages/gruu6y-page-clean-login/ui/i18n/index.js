import en from "./en.js";
import zhHans from "./zh-Hans.js";
import zhHant from "./zh-Hant.js";
import ja from "./ja.js";

export const LOCALES = ["en", "zh-Hans", "zh-Hant", "ja"];

export const messages = {
  en,
  "zh-Hans": zhHans,
  "zh-Hant": zhHant,
  ja,
};

export function languageOf(lang) {
  const parts = String(lang || "en").toLowerCase().replaceAll("_", "-").split("-");
  if (parts[0] === "zh") {
    return parts.includes("hant") ||
      (!parts.includes("hans") && parts.some((part) => ["tw", "hk", "mo"].includes(part)))
      ? "zh-Hant"
      : "zh-Hans";
  }
  return parts[0];
}
