import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { novadeskCacheDir, novadeskConfigDir, providersPath } from "./config.mjs";

// NovaDesk's provider-price display distinguishes a vendor's own site from
// relays created using the same preset. Keep these sites aligned with
// internal/provider/yuan.go and presets.go. No endpoint is contacted here.
const yuanPresetSites = new Map([
  ["deepseek", "deepseek.com"],
  ["zhipu", "bigmodel.cn"],
  ["volcengine", "volces.com"],
  ["volcengine-decision", "volces.com"],
  ["tencent-cloud", "tencentmaas.com"],
  ["baidu-qianfan", "baidubce.com"],
  ["huaweicloud", "modelarts-maas.com"],
  ["bailian-token-plan", "aliyuncs.com"],
  ["bailian-decision", "aliyuncs.com"],
  ["siliconflow", "siliconflow.cn"],
  ["modelscope", "modelscope.cn"],
  ["moonshot-cn", "moonshot.cn"],
  ["kimi-code-cn", "kimi.com"],
  ["minimax-cn", "minimaxi.com"],
  ["stepfun-cn", "stepfun.com"],
  ["qwen-cn", "aliyuncs.com"],
]);
const yuanCatalogIds = new Set([
  "deepseek", "volcengine", "volcengine-coding-plan", "tencent-tokenhub",
  "tencent-token-plan", "tencent-coding-plan", "zhipuai", "zhipuai-coding-plan", "qiniu-ai", "bailing",
]);

async function readJSON(path) {
  try { return JSON.parse(await readFile(path, "utf8")); } catch { return null; }
}

function hostname(url) {
  try { return new URL(url).hostname.toLowerCase(); } catch { return ""; }
}

function site(host) {
  return host.split(".").slice(-2).join(".");
}

function providerPricesInYuan(provider, catalog) {
  const host = [provider.chat, provider.responses, provider.anthropic, provider.gemini, provider.decide]
    .map(hostname).find(Boolean) || "";
  if (host.endsWith(".cn")) return true;

  const preset = String(provider.preset || "").toLowerCase();
  const id = provider.id.toLowerCase();
  const catalogId = String(provider.catalog || "").toLowerCase().split(/[ ,]+/).find(Boolean);
  const presetSite = yuanPresetSites.get(preset);
  if (presetSite) return !host || site(host) === presetSite;
  if (preset === "xiaomi") return Boolean(catalogId?.endsWith("-cn") && (!host || site(host) === "xiaomimimo.com"));
  if (preset) return false;
  if (id.endsWith("-cn")) return true;
  if (!catalogId) return false;

  const entry = catalog?.[catalogId];
  const catalogHost = hostname(entry?.api);
  const yuan = yuanCatalogIds.has(catalogId) || /-cn(?:-|$)/.test(catalogId) ||
    String(entry?.name || "").includes("(China)") || catalogHost.endsWith(".cn");
  return yuan && (!host || site(host) === site(catalogHost));
}

export async function readBilling(dir = novadeskConfigDir(), cacheDir = novadeskCacheDir()) {
  const settings = await readJSON(join(dir, "settings.json"));
  const currency = settings?.currency;
  if (currency !== "cny" && currency !== "provider") return { currency: "usd" };

  const [rate, config, catalog] = await Promise.all([
    readJSON(join(cacheDir, "fxrate.json")),
    currency === "provider" ? readJSON(providersPath(dir)) : null,
    currency === "provider" ? readJSON(join(cacheDir, "models.json")) : null,
  ]);
  const providers = Array.isArray(config?.providers) ? config.providers : [];
  return {
    currency,
    totalCurrency: currency === "cny" || settings.totalCurrency === "cny" ? "cny" : "usd",
    // Match NovaDesk's first-run offline rate when its rate cache does not exist yet.
    rate: Number.isFinite(rate?.rate) && rate.rate > 0 ? rate.rate : 7.2,
    yuanProviders: providers
      .filter((provider) => typeof provider?.id === "string" && providerPricesInYuan(provider, catalog))
      .map((provider) => provider.id),
  };
}
