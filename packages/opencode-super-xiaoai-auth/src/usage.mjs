// Map the upstream quota snapshot onto novadesk's `auth.usage` shape.

import { PROVIDER_NAME } from "./config.mjs";

const STATUS_BY_LEVEL = {
  5000: "starter",
  10000: "standard",
  20000: "professional",
  30000: "ultimate",
};

// Fold the numeric points into the 0-100 percentages novadesk renders, since a
// single window is all the upstream exposes.
export function toUsage(data) {
  const limit = Number(data?.creditAmount ?? 0);
  const used = Number(data?.usedAmount ?? 0);
  const remaining = Math.max(0, limit - used);
  const abnormal = Number(data?.abnormal ?? 0) === 1;

  const out = {
    plan:
      data?.levelName || STATUS_BY_LEVEL[Number(data?.level)] || PROVIDER_NAME,
    signIn: "kept",
  };
  if (Number(data?.expireTime) > 0) out.until = Number(data.expireTime);
  if (typeof data?.autoRenewal === "boolean")
    out.renew = data.autoRenewal ? "auto" : "off";

  if (limit > 0) {
    out.windows = [
      {
        name: "点数",
        used: Math.min(100, Math.round((used / limit) * 1000) / 10),
        amount: used,
        limit,
        unit: "点",
        display: `${used} / ${limit}`,
        ...(Number(data?.creditExpireTime) > 0
          ? { resetsAt: Number(data.creditExpireTime) }
          : {}),
      },
    ];
  }
  if (abnormal) out.error = "小米把该账号标记为异常，可能暂时无法使用";
  else if (limit > 0 && remaining === 0) out.error = "点数已用尽";
  return out;
}
