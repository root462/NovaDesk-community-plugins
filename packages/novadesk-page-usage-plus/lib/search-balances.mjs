import { readFile } from "node:fs/promises";
import { providersPath } from "./config.mjs";
import { configuredSearches } from "./data.mjs";
import { maskKey } from "./mask.mjs";
import { isOfficialTavilySearch, tavilyQuotas } from "./tavily.mjs";

async function readSearchConfig(dir) {
  try {
    const config = JSON.parse(await readFile(providersPath(dir), "utf8"));
    if (config && typeof config === "object" && !Array.isArray(config) && (config.searches == null || Array.isArray(config.searches))) return config;
  } catch (err) {
    if (err?.code === "ENOENT") return {};
  }
  return null;
}

function keysFor(search) {
  // NovaDesk's key string is the source of truth for active keys. keyList
  // can add disabled entries and keep their place, including after sync.
  const active = new Set(String(search?.key || "").split(/[,;\s]+/).filter(Boolean));
  const listed = Array.isArray(search?.keyList) ? search.keyList : [];
  const listedActive = listed.filter((key) => key?.off !== true).map((key) => key?.key);
  const currentOrder = listedActive.length === active.size && [...active].every((key, i) => key === listedActive[i]);
  const order = currentOrder
    ? listed.map((key) => key?.key)
    : [...active, ...listed.filter((key) => key?.off === true).map((key) => key.key)];
  return [...new Set(order.filter((key) => typeof key === "string" && key))].map((key) => ({
    key,
    on: search?.off !== true && active.has(key),
  }));
}

function unavailableReason(vendor, key, on, official) {
  if (!on) return "disabled";
  if (vendor !== "tavily") return "search_quota_unavailable";
  if (!key) return "search_key_missing";
  return official ? "" : "search_custom_endpoint";
}

function windowsFor(quota) {
  const windows = [];
  const name = quota.of === "key" ? "key_quota" : "plan_credits";
  if (quota.unlimited) windows.push({ name, kind: "unlimited", unit: "credits" });
  else if (!quota.limit) windows.push({ name, kind: "balance", unit: "credits", balance: 0 });
  else {
    const usedPercent = quota.used / quota.limit * 100;
    windows.push({
      name,
      kind: "meter",
      unit: "credits",
      amount: quota.used,
      limit: quota.limit,
      usedPercent,
      remainingPercent: Math.max(0, 100 - usedPercent),
    });
  }
  if (quota.paygoKnown) {
    windows.push({ name: "paygo_credits", kind: "balance", unit: "credits", balance: quota.paygoLeft, scope: "account" });
  }
  return windows;
}

export async function buildSearchBalances({ dir, now = Date.now(), fetchImpl = fetch } = {}) {
  const config = await readSearchConfig(dir);
  const channels = configuredSearches(config);
  const inventory = channels.flatMap(({ id, name }, index) => {
    if (!id) return [];
    const search = config.searches[index];
    const keys = keysFor(search);
    const official = isOfficialTavilySearch(search);
    return (keys.length ? keys : [{ key: "", on: search?.off !== true }]).map(({ key, on }, ordinal) => {
      const reason = unavailableReason(id, key, on, official);
      return { provider: id, name, key, on, reason, accountId: key ? `search-${index + 1}-${ordinal + 1}` : "" };
    });
  });
  const keys = [...new Set(inventory.filter((item) => !item.reason).map((item) => item.key))];
  const quotas = keys.length ? await tavilyQuotas(keys, { fetchImpl }) : [];
  const byKey = new Map(quotas.map((quota) => [quota.key, quota]));
  const items = inventory.map(({ provider, name, key, on, reason, accountId }) => {
    const quota = reason ? null : byKey.get(key);
    return {
      provider, name, accountId, on,
      kind: "key",
      label: maskKey(key),
      scope: quota?.of === "plan" ? "account" : key ? "key" : "provider",
      status: quota?.known ? quota.stale ? "stale" : "available" : "unavailable",
      reason: reason || quota?.reason || "",
      plan: quota?.plan || "",
      windows: quota?.known ? windowsFor(quota) : [],
      readAt: quota?.readAt || "",
    };
  });
  const rank = { available: 0, stale: 1, unavailable: 2 };
  return {
    ok: config !== null,
    generatedAt: new Date(now).toISOString(),
    coverage: { searches: config === null ? "unavailable" : "available" },
    items: items.sort((a, b) => rank[a.status] - rank[b.status] || a.name.localeCompare(b.name)),
  };
}
