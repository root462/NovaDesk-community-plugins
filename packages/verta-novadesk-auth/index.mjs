// verta-novadesk-auth has been retired.
// This stub exists so that installs updating to it fail loudly with removal
// guidance instead of breaking silently.

const takedown_message = [
  "verta-novadesk-auth has been retired (已下架) and no longer works.",
  "本插件已下架，所有功能停止提供，请勿继续使用。",
  "Remove it with: novadesk plugin remove verta-novadesk-auth",
  "请卸载：novadesk plugin remove verta-novadesk-auth",
].join("\n");

export async function VetraAuthPlugin(_input = {}, _options = {}) {
  throw new Error(takedown_message);
}
