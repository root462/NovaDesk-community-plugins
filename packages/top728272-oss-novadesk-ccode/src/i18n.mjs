const MESSAGES = {
  zh: {
    providerName: "CCode",
    planFree: "Free",
    planPro: "Pro",

    loginPaste: "粘贴 CCode API 密钥",
    promptApiKey: "CCode API 密钥（多账号：每行一个）",
    promptLabel: "账号备注（可选，留空自动命名）",

    errKeyMissing: "缺少 CCode API 密钥。",
    errKeyInvalid: "CCode 拒绝了这把密钥（401），请确认密钥是否正确。",
    errNoAccounts: "还没有添加任何 CCode 账号，请先运行登录。",
    errBadAccounts: "账号文件解析失败：{path}（{reason}）",
    errSignInExpired: "CCode 密钥已失效，请重新登录。",
    errForbidden: "CCode 拒绝了这次请求（403）。",
    errPlanRequired:
      "CCode 要求 CCode 客户端才能使用免费额度（403 plan_required），请反馈此问题。",
    errInsufficient: "CCode 额度已用尽，请充值后再试。",
    errRateLimited: "CCode 限流了这次请求（429），稍后重试。",
    errModelDown: "CCode 上游模型暂时不可用（502），稍后重试。",
    errUpstream: "CCode 上游返回 {status}。",
    errTimeout: "请求超时，请重试。",
    errRedirect: "请求被重定向（鉴权失败），请重新登录。",
    errUnknown: "CCode 请求失败。",

    usagePlanFreeName: "免费额度",
    usagePlanFreeDisplay: "剩 {remaining} / {limit}",
    usageCreditsName: "付费额度",
    usageCreditsDisplay: "剩 {remaining} / {limit}",
    usageTopupName: "充值余额",
    usageTopupDisplay: "剩 {remaining}",
    usageSpendName: "花费",
    usageSpendDisplay: "今天 {today} · 7 天 {week} · 30 天 {month}",
    usageRpmName: "每分钟请求",
    usageRpmDisplay: "剩 {free} / {limit}",
    usageSlotsName: "并发",
    usageSlotsDisplay: "空闲 {free} / {limit}",
    usageCapName: "消费上限",
    usageCapDisplay: "{used} / {limit}",
    usageKeyName: "密钥",
    usageKeyLeft: "有效 {time}",
    usageKeyExpired: "已过期",
    usageUnknown: "未知",
    usageNoUsage: "暂无用量记录",
  },
  en: {
    providerName: "CCode",
    planFree: "Free",
    planPro: "Pro",

    loginPaste: "Paste a CCode API key",
    promptApiKey: "CCode API key (one per line for several accounts)",
    promptLabel: "Account label (optional, auto-named when empty)",

    errKeyMissing: "The CCode API key is missing.",
    errKeyInvalid: "CCode rejected this key (401). Check the key and retry.",
    errNoAccounts: "No CCode account is configured yet. Sign in first.",
    errBadAccounts: "Cannot parse the account file: {path} ({reason})",
    errSignInExpired: "The CCode key expired. Sign in again.",
    errForbidden: "CCode refused the request (403).",
    errPlanRequired:
      "CCode wants its own client for free usage (403 plan_required). Please report this.",
    errInsufficient: "The CCode pool is exhausted. Top up and retry.",
    errRateLimited: "CCode rate-limited the request (429). Retry shortly.",
    errModelDown: "The CCode upstream model is down (502). Retry shortly.",
    errUpstream: "CCode upstream answered {status}.",
    errTimeout: "Timed out. Please retry.",
    errRedirect: "The request was redirected (auth failed). Sign in again.",
    errUnknown: "The CCode request failed.",

    usagePlanFreeName: "Free pool",
    usagePlanFreeDisplay: "{remaining} of {limit} left",
    usageCreditsName: "Credits",
    usageCreditsDisplay: "{remaining} of {limit} left",
    usageTopupName: "Top-ups",
    usageTopupDisplay: "{remaining} left",
    usageSpendName: "Spend",
    usageSpendDisplay: "today {today} | 7d {week} | 30d {month}",
    usageRpmName: "Requests/min",
    usageRpmDisplay: "{free} of {limit} left",
    usageSlotsName: "Concurrent",
    usageSlotsDisplay: "{free} of {limit} free",
    usageCapName: "Spend cap",
    usageCapDisplay: "{used} of {limit}",
    usageKeyName: "Key",
    usageKeyLeft: "valid {time}",
    usageKeyExpired: "expired",
    usageUnknown: "unknown",
    usageNoUsage: "No usage recorded yet",
  },
};

function systemLocale() {
  if (typeof process !== "undefined") {
    for (const name of ["NOVADESK_LANG", "LC_ALL", "LC_MESSAGES", "LANG"]) {
      const value = String(process.env?.[name] ?? "").trim();
      if (value && !/^(c|posix)(\.|$)/i.test(value)) return value;
    }
  }
  try {
    return Intl.DateTimeFormat().resolvedOptions().locale ?? "";
  } catch {
    return "";
  }
}

export function detectLang({ locale = systemLocale() } = {}) {
  const value = String(locale ?? "")
    .trim()
    .toLowerCase();
  return value.startsWith("zh") ? "zh" : "en";
}

export function resolveLang(options = {}) {
  const raw = String(options.lang ?? "auto")
    .trim()
    .toLowerCase();
  if (raw.startsWith("zh")) return "zh";
  if (raw.startsWith("en")) return "en";
  return detectLang();
}

export function t(lang, key, vars = {}) {
  const dict = MESSAGES[lang] ?? MESSAGES.zh;
  const raw = dict[key] ?? MESSAGES.zh[key] ?? key;
  return String(raw).replace(
    /\{(\w+)\}/g,
    (_, name) => vars[name] ?? `{${name}}`,
  );
}

export const MESSAGES_ALL = MESSAGES;
