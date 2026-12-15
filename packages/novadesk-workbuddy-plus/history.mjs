// Credit history (积分流水): the account's grants, each named by what gave it.
// WorkBuddy keeps every grant as its own package row (see summarize), with
// when it was made and how much. Use its grant reason when available, then
// match a credited amount and time in the run log or NovaDesk's check-in.
const round = n => Math.round(n * 100) / 100;
const near = 5 * 60_000;
const beijingDay = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai" });
const modules = new Map([
  ["每日签到", "checkin"], ["Buddy 加油站签到", "checkin"], ["成长任务", "growth"],
  ["运营活动", "campaign"], ["活动发放", "campaign"], ["官方活动发放", "campaign"],
  ["猫猫旅行", "travel"], ["连登福利", "streak"], ["连登奖励", "streak"], ["每日活跃奖励", "active"]
]);
const genericActivityReasons = new Set(["活动发放", "Campaign gift"]);

const sources = [
  [/^猫猫归来：已领取/, "猫猫旅行"],
  [/：已领奖，/, "成长任务"],
  [/签到：\+/, "每日签到"],
  [/^新手礼包：已领取/, "新手礼包"],
  [/^(官方|活动)补偿：已领取/, "活动补偿"],
  [/^成长抽奖 \d+\/\d+：(?:\{"prize_name":")?\+?\d+(?:\.\d+)?\s*积分(?:"|$)/, "成长抽奖"]
];
const amountOf = message => { const m = String(message).match(/([\d.]+)\s*积分/); return m ? Number(m[1]) : null; };

// A success record can explain at most one grant. Do not break time ties
// by input order, or reassign an unused record to its next-best candidate.
function nearestGrants(grants, credit, time, useStart) {
  let gap = Infinity, indices = [];
  for (const [i, grant] of grants.entries()) {
    if (grant.credit !== credit) continue;
    const distance = Math.min(Math.abs(time - grant.at), useStart && grant.start ? Math.abs(time - grant.start) : Infinity);
    if (!(distance <= near)) continue;
    if (distance < gap) { gap = distance; indices = [i]; }
    else if (distance === gap) indices.push(i);
  }
  return { gap, indices };
}

function matchSources(grants, logs, signed) {
  const best = new Map();
  for (const log of logs) {
    const hit = sources.find(([pattern]) => pattern.test(log.message));
    if (!hit) continue;
    const { gap, indices } = nearestGrants(grants, amountOf(log.message), Date.parse(log.at), true);
    for (const i of indices) {
      const previous = best.get(i);
      if (!previous || gap < previous.gap) best.set(i, { gap, label: indices.length === 1 ? hit[1] : "" });
      else if (gap === previous.gap) best.set(i, { gap, label: "" });
    }
  }
  // NovaDesk's check-in is a fallback, not a second chance to use a receipt.
  if (signed) {
    const { gap, indices } = nearestGrants(grants, signed.credit, signed.at, false);
    for (const i of indices) if (!best.has(i)) best.set(i, { gap, label: indices.length === 1 ? "每日签到" : "" });
  }
  return best;
}

export function sourceOf(grant, logs, signed) {
  return matchSources([grant], logs, signed).get(0)?.label || "";
}

// The old success log has a tier ID but no number. Resolve it from the
// same account's tier table and accept only a one-to-one match within 5s.
function matchRedemptions(grants, logs, tiers) {
  const credits = new Map(), matched = new Map();
  for (const [tier, credit] of tiers) credits.set(tier, credits.has(tier) && credits.get(tier) !== credit ? null : credit);
  if (!credits.size) return matched;
  const broad = grants.filter(g => g.grantReason === "成长计划奖励");
  for (const log of logs) {
    const tier = /^已兑换连登 (\d+d) 档位$/.exec(log.message)?.[1], credit = credits.get(tier);
    if (!(credit > 0)) continue;
    const time = Date.parse(log.at);
    const candidates = broad.filter(g => g.credit === credit &&
      (Math.abs(g.at - time) <= 5000 || (g.start && Math.abs(g.start - time) <= 5000)));
    for (const grant of candidates) matched.set(grant, !matched.has(grant) && candidates.length === 1);
  }
  return matched;
}

// The board's share: the grants of the last seven calendar days (Beijing's,
// today included: the same days the usage total covers), newest first, what
// each came from, their total by source, and what was used meanwhile.
// A reasonless 30/50 Bonus Pack is the existing WorkBuddy AI daily-reward
// heuristic. The two generic campaign labels also keep the compatibility
// marker used by the status panel, but a known module takes precedence.
export const reward = (g, realm) => realm === "intl" && /^Bonus Pack$/i.test(String(g.name || "").trim()) && [30, 50].includes(g.credit);

export function ledger(balance, usage, logs, signed, now = Date.now(), days = 7, realm = "cn", tierCredits = []) {
  const midnight = t => Date.parse(`${beijingDay.format(t)}T00:00:00+08:00`);
  const since = midnight(now - (days - 1) * 86400_000), start = midnight(now);
  const earned = { day: beijingDay.format(now), total: 0, modules: {} };
  // Include earlier rows when matching, even if the display window excludes
  // them: midnight and the display cutoff do not renew a success record.
  const grants = balance?.grants || [];
  const recordedSources = matchSources(grants, logs, signed);
  const redemptions = matchRedemptions(grants, logs, tierCredits);
  const entries = grants.flatMap((original, i) => {
    if (!(original.at >= since)) return [];
    const { grantReason, ...grant } = original;
    const evidence = recordedSources.get(i), recorded = evidence?.label || "";
    const activityReward = !evidence && (!grantReason || genericActivityReasons.has(grantReason)) && reward(grant, realm);
    const source = grantReason || recorded || (activityReward ? "每日活跃奖励" : "来源未确认");
    if (grant.at >= start && grant.at <= now) {
      // Use matched evidence for the broad growth label, without replacing it in the ledger.
      // A competing or ambiguous redemption must not be silently relabeled
      // as growth; a strict redemption must also have no competing log.
      const matchedGrowth = grantReason === "成长计划奖励" && !redemptions.has(original) && (recorded === "成长任务" || recorded === "猫猫旅行");
      const matchedStreak = !evidence && redemptions.get(original) === true;
      const group = matchedStreak ? "streak" : modules.get(matchedGrowth ? recorded : source) || (activityReward ? "active" : "other");
      earned.total = round(earned.total + grant.credit);
      earned.modules[group] = round((earned.modules[group] || 0) + grant.credit);
    }
    return [{ ...grant, source, ...(grantReason && activityReward ? { activityReward } : {}) }];
  });
  const bySource = new Map();
  for (const e of entries) bySource.set(e.source, round((bySource.get(e.source) || 0) + e.credit));
  return {
    gained: round(entries.reduce((s, e) => s + e.credit, 0)), used: round(usage?.credit || 0),
    sources: [...bySource].sort((a, b) => b[1] - a[1]), entries: entries.slice(0, 40), earned
  };
}
