// Shared by the page and moejs. Only standard ECMAScript APIs belong here.
export const DEFAULT_RULE = Object.freeze({
  providerId: "", enabled: true, threshold: 90, keepRecent: 6,
  mode: "archive", resetSession: true, nativeSignalTokens: 2000000,
});

const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
const text = value => typeof value === "string" ? value.trim() : "";

export function normalizeOptions(raw) {
  const source = object(raw) ? raw : {};
  // Retire the old external service without silently changing a rule's mode.
  const { summarizer: retiredService, gatewayTimeoutMs: retiredTimeout, ...settings } = source;
  return {
    ...settings,
    enabled: source.enabled ?? true,
    rules: (Array.isArray(source.rules) ? source.rules : []).map(value => {
      const rule = object(value) ? value : {};
      const normalized = { ...DEFAULT_RULE, ...rule, providerId: text(rule.providerId) };
      // Minimal rules need only a mode and threshold. Keep retention valid
      // for small thresholds without changing explicitly configured values.
      if (rule.keepRecent === undefined && Number.isInteger(normalized.threshold) && normalized.threshold >= 2) {
        normalized.keepRecent = Math.min(DEFAULT_RULE.keepRecent, normalized.threshold - 1);
      }
      return normalized;
    }),
  };
}

export function validateOptions(raw) {
  const errors = [];
  const add = (path, message) => errors.push({ path, message });
  if (raw === undefined || raw === null) return errors;
  if (!object(raw)) return [{ path: "options", message: "配置必须是一个 JSON 对象。" }];
  if (raw.enabled !== undefined && typeof raw.enabled !== "boolean") add("enabled", "总开关必须是 true 或 false。");
  if (raw.rules !== undefined && !Array.isArray(raw.rules)) add("rules", "供应商规则必须是数组。");
  if (Array.isArray(raw.rules) && raw.rules.length > 100) add("rules", "最多配置 100 个供应商。");

  const options = normalizeOptions(raw);
  const seen = [];
  options.rules.forEach((rule, index) => {
    const path = `rules.${index}`;
    if (!object(raw.rules[index])) {
      add(path, "每条供应商规则必须是对象。");
      return;
    }
    if (!rule.providerId || rule.providerId.length > 200 || /[\s\u0000-\u001f]/.test(rule.providerId) ||
        ["__proto__", "constructor", "prototype"].includes(rule.providerId)) {
      add(`${path}.providerId`, "请填写有效的供应商 ID，不能包含空格。");
    } else if (rule.providerId.startsWith("auto/") ||
        (rule.providerId.startsWith("group/") && !/^group\/[^/:[\]]+$/.test(rule.providerId))) {
      add(`${path}.providerId`, "路由请填写完整的 group/路由ID，不带模型后缀；自动路由的 ID 可在 NovaDesk 路由设置中查看。");
    } else if (seen.includes(rule.providerId)) {
      add(`${path}.providerId`, "这个供应商或路由已经有一条规则。");
    }
    seen.push(rule.providerId);
    for (const field of rule.mode === "archive" ? ["enabled", "resetSession"] : ["enabled"]) {
      if (typeof rule[field] !== "boolean") add(`${path}.${field}`, "开关必须是 true 或 false。");
    }
    if (!Number.isInteger(rule.threshold) || rule.threshold < 2 || rule.threshold > 10000) {
      add(`${path}.threshold`, "触发轮数必须是 2 到 10000 之间的整数。");
    }
    if (rule.mode === "archive" && (!Number.isInteger(rule.keepRecent) || rule.keepRecent < 1 || rule.keepRecent >= rule.threshold)) {
      add(`${path}.keepRecent`, "保留轮数必须至少为 1，并小于触发轮数。");
    }
    if (rule.mode === "native" && (!Number.isInteger(rule.nativeSignalTokens) || rule.nativeSignalTokens < 1000 || rule.nativeSignalTokens > 1000000000)) {
      add(`${path}.nativeSignalTokens`, "原生压缩触发信号必须是 1000 到 1000000000 之间的整数，并高于客户端自动压缩阈值。");
    }
    if (!["archive", "native"].includes(rule.mode)) {
      add(`${path}.mode`, rule.mode === "summary"
        ? `旧版「模型摘要」已移除。请在插件选项 JSON 中把 ${path}.mode 改为 archive（历史合并）或 native（原生压缩），再重新打开页面。`
        : "请选择历史合并或原生压缩。");
    } else if (rule.providerId.startsWith("group/") && rule.mode !== "native") {
      add(`${path}.mode`, "整个路由的保护请选择原生压缩；历史合并请单独配置实际供应商。");
    }
  });
  return errors;
}
