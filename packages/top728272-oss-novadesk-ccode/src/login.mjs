import { successResult, verifyKey } from "./auth.mjs";
import {
  readAccounts,
  setDefaultAccount,
  upsertAccount,
  writeAccounts,
} from "./credentials.mjs";
import { resolveLang, t } from "./i18n.mjs";
import { maskKey } from "./util.mjs";

export { successResult, verifyKey };

export function pickKey(inputs) {
  for (const name of ["key", "apiKey", "api_key", "token", "secret"]) {
    const value = inputs?.[name];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
}

export function splitKeys(value) {
  return String(value ?? "")
    .split(/[\s,;]+/)
    .map((item) => item.trim())
    .filter(Boolean);
}

export function splitLabels(value) {
  return String(value ?? "")
    .split(/[\n,;]+/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function pasteMethod({ options, lang, fetchImpl }) {
  return {
    type: "api",
    label: t(lang, "loginPaste"),
    placeholder: "sk-lg-...",
    prompts: [
      { type: "password", key: "key", message: t(lang, "promptApiKey") },
      { type: "text", key: "label", message: t(lang, "promptLabel") },
    ],
    async authorize(inputs = {}) {
      const keys = splitKeys(pickKey(inputs));
      if (keys.length === 0)
        return { type: "failed", error: t(lang, "errKeyMissing") };

      const labels = splitLabels(inputs?.label ?? "");
      const verified = [];
      for (let index = 0; index < keys.length; index += 1) {
        const key = keys[index];
        const checked = await verifyKey(options.baseOrigin, key, {
          fetchImpl,
          lang,
        });
        if (!checked.ok) {
          return {
            type: "failed",
            error: `${maskKey(key)}: ${checked.error}`,
          };
        }
        verified.push({
          key,
          info: checked.info,
          label: labels[index] ?? "",
        });
      }

      const read = readAccounts({ explicitDir: options.dataDir });
      if (!read.ok) {
        return {
          type: "failed",
          error: t(lang, "errBadAccounts", {
            path: read.path,
            reason: read.reason,
          }),
        };
      }
      let doc = read.doc;
      const added = [];
      for (const entry of verified) {
        const result = upsertAccount(doc, {
          apiKey: entry.key,
          label: entry.label,
          keyId: entry.info?.id ?? "",
          keyPrefix: maskKey(entry.info?.prefix || entry.key),
          plan: entry.info?.plan ?? "",
        });
        doc = result.doc;
        added.push(result.account);
      }

      const current = doc.defaultAccount
        ? (added.find((account) => account.id === doc.defaultAccount) ??
          added[0])
        : added[0];
      if (!doc.defaultAccount) doc = setDefaultAccount(doc, current.id).doc;

      writeAccounts(doc, { dir: options.dataDir });

      const entry =
        verified.find((item) => item.key === current.apiKey) ?? verified[0];
      return successResult({
        key: current.apiKey,
        info: entry?.info,
        label: current.label,
        dataDir: options.dataDir,
      });
    },
  };
}

export function createMethods({ options = {}, deps = {} } = {}) {
  const lang = resolveLang(options);
  const fetchImpl = deps.fetchImpl ?? globalThis.fetch;
  return [pasteMethod({ options, lang, fetchImpl })];
}
