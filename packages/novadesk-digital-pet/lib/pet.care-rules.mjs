// lib/pet.care-rules.mjs
// Pure care rules for the NovaDesk digital pet: decay, actions, summary.
// No database access, no Date.now(); every timestamp comes from the caller
// and every function returns a new state object.

export const CARE_LIMITS = { min: 0, max: 100, maxOfflineMs: 24 * 60 * 60 * 1000 };

export const SEEN_EVOLUTION_DISCOUNT = 0.2;
export const DAILY_EXPEDITION_EGG_CAP = 3;
export const EXPEDITION_EGG_RATES = {
  5: { patrol: 0.03, field: 0.06, night: 0.09 },
  6: { patrol: 0.045, field: 0.075, night: 0.12 },
  7: { patrol: 0.06, field: 0.09, night: 0.15 },
};

export function pickEvolutionTarget(targets, seenIds, random = Math.random) {
  if (!Array.isArray(targets) || targets.length === 0) return null;
  if (targets.length === 1) return targets[0];

  const seenSet = seenIds instanceof Set ? seenIds : new Set(seenIds ?? []);
  const seen = [];
  const unseen = [];
  for (const id of targets) {
    if (seenSet.has(id)) seen.push(id);
    else unseen.push(id);
  }

  const randFn = typeof random === "function" ? random : Math.random;
  const rawRoll = Number(randFn());
  const roll = Math.min(0.999999999999, Math.max(0, Number.isFinite(rawRoll) ? rawRoll : 0));

  if (unseen.length === 0 || seen.length === 0) {
    return targets[Math.floor(roll * targets.length)] ?? targets[0];
  }

  // 每条已开分支权重压至 0.2/N（已开池总计严格 < 20%），剩余概率均分给未开分支。
  const seenTotalProb = (SEEN_EVOLUTION_DISCOUNT * seen.length) / targets.length;
  if (roll < seenTotalProb) {
    const idx = Math.min(seen.length - 1, Math.floor((roll / seenTotalProb) * seen.length));
    return seen[idx];
  }

  const unseenRatio = (roll - seenTotalProb) / (1 - seenTotalProb);
  const idx = Math.min(unseen.length - 1, Math.floor(unseenRatio * unseen.length));
  return unseen[idx];
}

export function expeditionEggChance(stage, kind) {
  const stageNum = Number(stage);
  if (!Number.isFinite(stageNum)) return 0;
  return EXPEDITION_EGG_RATES[stageNum]?.[kind] ?? 0;
}

// 双黄蛋额外概率为单蛋概率的 1/3，且不占用单蛋概率区间
export function expeditionDoubleEggChance(stage, kind) {
  return expeditionEggChance(stage, kind) / 3;
}

export function rollExpeditionEggOutcome({ stage, kind, foundToday = 0, random = Math.random } = {}) {
  const foundCount = Number(foundToday);
  if (Number.isFinite(foundCount) && foundCount >= DAILY_EXPEDITION_EGG_CAP) {
    return { foundEgg: false, eggCount: 0, doubleEgg: false };
  }
  const singleChance = expeditionEggChance(stage, kind);
  if (singleChance <= 0) {
    return { foundEgg: false, eggCount: 0, doubleEgg: false };
  }
  const doubleChance = expeditionDoubleEggChance(stage, kind);
  const randFn = typeof random === "function" ? random : Math.random;
  const roll = Number(randFn());
  if (!Number.isFinite(roll) || roll < 0 || roll >= 1) {
    return { foundEgg: false, eggCount: 0, doubleEgg: false };
  }
  if (roll < singleChance) {
    return { foundEgg: true, eggCount: 1, doubleEgg: false };
  }
  if (roll >= 1 - doubleChance) {
    return { foundEgg: true, eggCount: 2, doubleEgg: true };
  }
  return { foundEgg: false, eggCount: 0, doubleEgg: false };
}

export function rollExpeditionEgg(options = {}) {
  return rollExpeditionEggOutcome(options).foundEgg;
}

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

export const CARE_ACTIONS = {
  snack: { cooldownMs: 10 * MINUTE, usesBeforeCooldown: 4, effects: { satiety: 10, mood: 2 } },
  play: { cooldownMs: 8 * MINUTE, usesBeforeCooldown: 3, minEnergy: 20, effects: { mood: 12, bond: 4, energy: -10 } },
  clean: { cooldownMs: 10 * MINUTE, setHygiene: 100, bondBonusBelowHygiene: 50, bondBonus: 3 },
  rest: { cooldownMs: 15 * MINUTE, effects: { energy: 25, satiety: -2 } },
  petEgg: { cooldownMs: 5 * MINUTE, stageOnly: 0, effects: { bond: 6 } },
  // 页面画布抚摸：任何阶段都可以，亲密为主、心情为辅。
  pet: { cooldownMs: 3 * MINUTE, effects: { bond: 4, mood: 1 } },
};

const DECAY_PER_HOUR = { satiety: -2, mood: -1.5, hygiene: -1 };
const DECAY_TIME_MULTIPLIER = 1.2;
const ENERGY_REGEN_PER_HOUR = 3.5;

function clamp(value) {
  if (value < CARE_LIMITS.min) return CARE_LIMITS.min;
  if (value > CARE_LIMITS.max) return CARE_LIMITS.max;
  return value;
}

export function createDefaultCareState(partnerId, nowMs) {
  return {
    partnerId,
    satiety: 72,
    mood: 70,
    energy: 80,
    hygiene: 75,
    bond: 0,
    cooldowns: { snack: 0, play: 0, clean: 0, rest: 0, petEgg: 0, pet: 0 },
    burstUses: { snack: 0, play: 0 },
    lastDecayAt: nowMs,
    updatedAt: nowMs,
  };
}

export function decayCareState(state, nowMs, options = {}) {
  const elapsed = Math.max(0, nowMs - state.lastDecayAt);
  const capped = Math.min(elapsed, CARE_LIMITS.maxOfflineMs);
  const hours = capped / HOUR;
  const decayHours = hours / DECAY_TIME_MULTIPLIER;
  const bondFactor = (state.bond ?? 0) >= 50 ? 0.8 : 1;
  const dirtyMoodFactor = (state.hygiene ?? 100) < 25 ? 1.5 : 1;
  const rawRegen = Number(options?.energyRegenMultiplier ?? 1);
  const energyRegenFactor = Number.isFinite(rawRegen) && rawRegen > 0 ? rawRegen : 1;
  // The decay amount is capped at 24h, but the clock always advances to nowMs
  // so the skipped time is never decayed twice.
  return {
    ...state,
    satiety: clamp(state.satiety + DECAY_PER_HOUR.satiety * bondFactor * decayHours),
    mood: clamp(state.mood + DECAY_PER_HOUR.mood * bondFactor * dirtyMoodFactor * decayHours),
    energy: clamp(state.energy + ENERGY_REGEN_PER_HOUR * energyRegenFactor * hours),
    hygiene: clamp(state.hygiene + DECAY_PER_HOUR.hygiene * bondFactor * decayHours),
    cooldowns: { ...state.cooldowns },
    burstUses: { ...state.burstUses },
    lastDecayAt: state.lastDecayAt + elapsed,
    updatedAt: nowMs,
  };
}

export function evaluatePetStatuses(state = {}, activeBuffs = [], nowMs = 0) {
  const satiety = Number(state.satiety ?? 72);
  const mood = Number(state.mood ?? 70);
  const energy = Number(state.energy ?? 80);
  const hygiene = Number(state.hygiene ?? 75);
  const bond = Number(state.bond ?? 0);

  const isWeak = satiety < 25 && mood < 25 && energy < 25 && hygiene < 25;
  const lowUnder20 = [satiety, mood, energy, hygiene].filter((v) => v < 20).length;
  const isSick = !isWeak && (lowUnder20 >= 2 || hygiene < 10);
  const isHungry = satiety < 25;
  const isGrumpy = mood < 25;
  const isDirty = hygiene < 25;
  const isSleepy = energy < 20;
  const isRadiant = satiety >= 75 && mood >= 75 && energy >= 75 && hygiene >= 75;
  const isBonded = bond >= 50;

  const statuses = [];
  if (isWeak) {
    statuses.push({
      id: "weak",
      label: "羸弱",
      tone: "severe",
      tip: "四项状态全低！无法玩耍与探险，经验效率 ×0.75，伙伴暂不串门，快全方位照顾它。",
    });
  } else if (isSick) {
    statuses.push({
      id: "sick",
      label: "发蔫",
      tone: "severe",
      tip: "多项指标过低或太脏：无法玩耍与探险，经验效率 ×0.85，补回短板即可恢复。",
    });
  }
  if (isHungry) {
    statuses.push({
      id: "hungry",
      label: "饿肚子",
      tone: "debuff",
      tip: "饱食 < 25：没力气玩耍或探险，先喂点心垫垫肚子。",
    });
  }
  if (isGrumpy) {
    statuses.push({
      id: "grumpy",
      label: "闹别扭",
      tone: "debuff",
      tip: "心情 < 25：探险碎片 -25%，清洁不加亲密，经验效率 ×0.90，陪它玩耍或摸摸哄开心。",
    });
  }
  if (isDirty) {
    statuses.push({
      id: "dirty",
      label: "脏兮兮",
      tone: "debuff",
      tip: "清洁 < 25：心情衰减加速 ×1.5，其他伙伴暂不来串门，快给它清洁。",
    });
  }
  if (isSleepy) {
    statuses.push({
      id: "sleepy",
      label: "犯困",
      tone: "debuff",
      tip: "精力 < 20：太困了，无法玩耍与探险，先休息一下。",
    });
  }
  if (isRadiant) {
    statuses.push({
      id: "radiant",
      label: "元气满满",
      tone: "buff",
      tip: "四项状态均 ≥ 75！探险额外 +1 碎片，经验效率 ×1.10，小伙伴更爱来串门。",
    });
  }
  if (isBonded) {
    statuses.push({
      id: "bonded",
      label: bond >= 80 ? "心意相通" : "深度羁绊",
      tone: "buff",
      tip: bond >= 80
        ? "亲密 ≥ 80：状态衰减减缓 20%，探险额外 +1 碎片。"
        : "亲密 ≥ 50：状态衰减减缓 20%。",
    });
  }

  let xpMultiplier = isWeak ? 0.75 : isSick ? 0.85 : isGrumpy ? 0.9 : isRadiant ? 1.1 : 1;
  const validBuffs = Array.isArray(activeBuffs)
    ? activeBuffs.filter((b) => b && Number(b.expiresAt ?? 0) > nowMs)
    : [];
  for (const buff of validBuffs) {
    const buffXp = Number(buff.xpMultiplier ?? 1);
    if (Number.isFinite(buffXp) && buffXp > 0 && buffXp !== 1) {
      xpMultiplier *= buffXp;
    }
    const minsLeft = Math.max(1, Math.ceil((Number(buff.expiresAt) - nowMs) / MINUTE));
    statuses.push({
      id: `buff:${buff.id}`,
      label: buff.label,
      tone: "buff",
      tip: `${buff.tip || "探险奇遇临时增益"}（剩余约 ${minsLeft} 分钟）`,
      expiresAt: Number(buff.expiresAt),
      isBuff: true,
    });
  }
  xpMultiplier = Math.round(xpMultiplier * 100) / 100;
  const blockVisitors = isDirty || isWeak;

  let blockPlay = { blocked: false, reason: null, message: null };
  if (energy < 20) {
    blockPlay = { blocked: true, reason: "low-energy", message: "它现在太困了，先休息一下。" };
  } else if (isWeak) {
    blockPlay = { blocked: true, reason: "weak", message: "它现在太虚弱了（羸弱），先喂食、清洁并休息一下。" };
  } else if (isSick) {
    blockPlay = { blocked: true, reason: "sick", message: "它现在有点发蔫，先把偏低的状态补起来再玩吧。" };
  } else if (isHungry) {
    blockPlay = { blocked: true, reason: "hungry", message: "它饿着肚子没力气玩，先喂点心吧。" };
  }

  let blockExpedition = { blocked: false, reason: null, message: null };
  if (energy < 15) {
    blockExpedition = { blocked: true, reason: "low-energy", message: "它现在太困了，先休息一下。" };
  } else if (isWeak) {
    blockExpedition = { blocked: true, reason: "weak", message: "它处于「羸弱」状态，无法出门探险，先好好照顾它吧。" };
  } else if (isSick) {
    blockExpedition = { blocked: true, reason: "sick", message: "它现在有点「发蔫」，先补回偏低状态再出发吧。" };
  } else if (isHungry) {
    blockExpedition = { blocked: true, reason: "hungry", message: "它饿着肚子（饱食 < 25），先喂点心再出发探险吧。" };
  }

  return {
    statuses,
    flags: {
      weak: isWeak,
      sick: isSick,
      hungry: isHungry,
      grumpy: isGrumpy,
      dirty: isDirty,
      sleepy: isSleepy,
      radiant: isRadiant,
      bonded: isBonded,
    },
    xpMultiplier,
    blockVisitors,
    blockPlay,
    blockExpedition,
  };
}

const ACTION_MESSAGES = {
  snack: "吃点心真开心！",
  play: "玩得好尽兴！",
  clean: "变得干干净净了。",
  rest: "好好休息了一下。",
  petEgg: "轻轻摸了摸蛋壳。",
  pet: "被摸得舒服地眯起了眼。",
};

export function applyCareAction(state, action, nowMs, context = {}) {
  const def = CARE_ACTIONS[action];
  if (!def) {
    return { ok: false, state, message: "不认识这个操作。", reason: "unknown-action" };
  }
  if ((state.cooldowns[action] ?? 0) > nowMs) {
    return { ok: false, state, message: "还在冷却中，稍等一会儿吧。", reason: "cooldown" };
  }
  if (def.stageOnly !== undefined && context.stage !== def.stageOnly) {
    return { ok: false, state, message: "只有蛋阶段才能这样做。", reason: "wrong-stage" };
  }
  if (def.minEnergy !== undefined && state.energy < def.minEnergy) {
    return { ok: false, state, message: "它现在太困了，先休息一下。", reason: "low-energy" };
  }
  if (action === "play") {
    const ev = evaluatePetStatuses(state);
    if (ev.blockPlay.blocked) {
      return { ok: false, state, message: ev.blockPlay.message, reason: ev.blockPlay.reason };
    }
  }

  const next = {
    ...state,
    cooldowns: { ...state.cooldowns },
    burstUses: { ...state.burstUses },
    updatedAt: nowMs,
  };
  if (def.effects) {
    for (const [key, delta] of Object.entries(def.effects)) {
      next[key] = clamp(next[key] + delta);
    }
  }
  if (action === "play" && Number(context?.playBondBonus ?? 0) > 0) {
    next.bond = clamp(next.bond + Number(context.playBondBonus));
  }
  if (def.setHygiene !== undefined) {
    if (state.hygiene < def.bondBonusBelowHygiene && state.mood >= 25) {
      next.bond = clamp(next.bond + def.bondBonus);
    }
    next.hygiene = def.setHygiene;
  }
  if (def.usesBeforeCooldown !== undefined) {
    const used = (state.burstUses?.[action] ?? 0) + 1;
    if (used >= def.usesBeforeCooldown) {
      next.cooldowns[action] = nowMs + def.cooldownMs;
      next.burstUses[action] = 0;
    } else {
      next.cooldowns[action] = 0;
      next.burstUses[action] = used;
    }
  } else {
    next.cooldowns[action] = nowMs + def.cooldownMs;
  }
  return { ok: true, state: next, message: ACTION_MESSAGES[action] };
}

export function careSummary(state, activeBuffs = [], nowMs = 0) {
  const ev = evaluatePetStatuses(state, activeBuffs, nowMs);
  const score = (state.satiety + state.mood + state.energy + state.hygiene) / 4;
  const moodLabel = ev.flags.weak
    ? "羸弱"
    : score >= 75
      ? "神采奕奕"
      : score >= 50
        ? "状态不错"
        : score >= 25
          ? "有点没精神"
          : "需要照顾";
  const needsAttention = [state.satiety, state.mood, state.energy, state.hygiene].some((v) => v < 25);
  return {
    moodLabel,
    needsAttention,
    statuses: ev.statuses,
    xpMultiplier: ev.xpMultiplier,
    blockVisitors: ev.blockVisitors,
    blockPlay: ev.blockPlay,
    blockExpedition: ev.blockExpedition,
  };
}

// --- Expeditions, daily goals and achievements (Task 3) ---

// 碎片产出：全档位 +1 → 5 / 11 / 19
// 亲密加成：全部获取渠道统一 +1 → 4 / 5 / 6
export const EXPEDITIONS = {
  patrol: { durationMs: 300_000, fragments: 5, bond: 4 },
  field: { durationMs: 900_000, fragments: 11, bond: 5 },
  night: { durationMs: 1_800_000, fragments: 19, bond: 6 },
};

export const ATTRIBUTE_COUNTER = { vaccine: "virus", virus: "data", data: "vaccine" };
export const ATTRIBUTE_LABELS_ZH = { vaccine: "疫苗", data: "数据", virus: "病毒" };

export const BATTLE_WIN_RATE_LIMITS = { min: 0.15, max: 0.9 };
export const BATTLE_LOSS_STREAK_GUARANTEE = 2;
export const BATTLE_LOSS_STREAK_BONUS = 0.15;

export function evaluateBattleWinRate({
  pick,
  opponentAttribute = null,
  careState = null,
  stage = 1,
  losses = 0,
  bondLocked = false,
} = {}) {
  const p = typeof pick === "string" ? pick.toLowerCase() : null;
  const opp = typeof opponentAttribute === "string" ? opponentAttribute.toLowerCase() : null;

  let matchup = "neutral";
  let baseRate = 0.5;
  if (opp && opp in ATTRIBUTE_COUNTER) {
    if (ATTRIBUTE_COUNTER[p] === opp) {
      matchup = "counter";
      baseRate = 0.68;
    } else if (p === opp) {
      matchup = "same";
      baseRate = 0.5;
    } else {
      matchup = "countered";
      baseRate = 0.25;
    }
  }

  if (bondLocked === true) {
    return {
      winRate: 1,
      winPct: 100,
      rawRate: 1,
      guaranteed: true,
      guaranteeReason: "bond-lock",
      matchup,
      baseRate,
      careDelta: 0,
      bondDelta: 0,
      stageDelta: 0,
      retryDelta: 0,
      factors: [{ label: "羁绊定向必胜", delta: 1 }],
    };
  }

  const lossCount = Math.max(0, Math.floor(Number(losses ?? 0) || 0));
  if (lossCount >= BATTLE_LOSS_STREAK_GUARANTEE) {
    return {
      winRate: 1,
      winPct: 100,
      rawRate: 1,
      guaranteed: true,
      guaranteeReason: "loss-streak",
      matchup,
      baseRate,
      careDelta: 0,
      bondDelta: 0,
      stageDelta: 0,
      retryDelta: 0,
      factors: [{ label: "连败保底必胜", delta: 1 }],
    };
  }

  const factors = [];
  let careDelta = 0;
  let bondDelta = 0;

  if (careState) {
    const ev = evaluatePetStatuses(careState);
    if (ev.flags.weak) {
      careDelta = -0.25;
      factors.push({ label: "羸弱", delta: -0.25 });
    } else if (ev.flags.sick) {
      careDelta = -0.15;
      factors.push({ label: "发蔫", delta: -0.15 });
    } else {
      const mildDebuffs = [
        ["hungry", "饿肚子"],
        ["grumpy", "闹别扭"],
        ["dirty", "脏兮兮"],
        ["sleepy", "犯困"],
      ];
      for (const [flagKey, label] of mildDebuffs) {
        if (ev.flags[flagKey]) {
          careDelta -= 0.08;
          factors.push({ label, delta: -0.08 });
        }
      }
      if (ev.flags.radiant) {
        careDelta += 0.12;
        factors.push({ label: "元气满满", delta: 0.12 });
      }
    }
    careDelta = Math.round(careDelta * 100) / 100;

    const bond = Math.max(0, Math.min(100, Number(careState.bond ?? 0) || 0));
    bondDelta = Math.round(Math.floor(bond / 20) * 0.03 * 100) / 100;
    if (bondDelta > 0) {
      factors.push({ label: "亲密加成", delta: bondDelta });
    }
  }

  const stageDelta = Number(stage ?? 0) >= 5 ? -0.08 : 0;
  if (stageDelta < 0) {
    factors.push({ label: "高阶压制", delta: stageDelta });
  }

  const retryDelta = lossCount > 0 ? Math.round(lossCount * BATTLE_LOSS_STREAK_BONUS * 100) / 100 : 0;
  if (retryDelta > 0) {
    factors.push({ label: "连败激励", delta: retryDelta });
  }

  const rawRate = Math.round((baseRate + careDelta + bondDelta + stageDelta + retryDelta) * 100) / 100;
  const winRate =
    Math.round(Math.min(BATTLE_WIN_RATE_LIMITS.max, Math.max(BATTLE_WIN_RATE_LIMITS.min, rawRate)) * 100) / 100;
  const winPct = Math.round(winRate * 100);

  return {
    winRate,
    winPct,
    rawRate,
    guaranteed: false,
    guaranteeReason: null,
    matchup,
    baseRate,
    careDelta,
    bondDelta,
    stageDelta,
    retryDelta,
    factors,
  };
}

export const EXPEDITION_ZONES = {
  patrol: {
    id: "patrol",
    name: "创始村外围",
    shortLabel: "短巡逻",
    areaDesc: "排查游荡的异常数据与黑暗齿轮残片",
    durationMs: 300_000,
  },
  field: {
    id: "field",
    name: "齿轮草原",
    shortLabel: "数据原野",
    areaDesc: "勘探古代数码遗迹与野生群体领地",
    durationMs: 900_000,
  },
  night: {
    id: "night",
    name: "黑暗区域边缘",
    shortLabel: "深夜远征",
    areaDesc: "深潜高危数据裂隙，搜寻稀有编码与异变源",
    durationMs: 1_800_000,
  },
};

export const EXPEDITION_BUFFS = {
  "data-resonance": {
    id: "data-resonance",
    label: "数据共振",
    tone: "buff",
    durationMs: 60 * MINUTE,
    xpMultiplier: 1.1,
    expeditionBonus: 0,
    tip: "探险奇遇增益：1 小时内 Token 吸收效率 ×1.10。",
  },
  "battle-spirit": {
    id: "battle-spirit",
    label: "战意高昂",
    tone: "buff",
    durationMs: 2 * HOUR,
    xpMultiplier: 1.0,
    expeditionBonus: 0.2,
    tip: "探险奇遇增益：下次探险结算碎片收益 +20%（有效期内单次生效）。",
  },
  "digital-focus": {
    id: "digital-focus",
    label: "代码直觉",
    tone: "buff",
    durationMs: 45 * MINUTE,
    xpMultiplier: 1.15,
    expeditionBonus: 0,
    tip: "稀有裂隙增益：45 分钟内 Token 吸收效率 ×1.15。",
  },
  "training-warmth": {
    id: "training-warmth",
    label: "特训热身",
    tone: "buff",
    durationMs: 30 * MINUTE,
    xpMultiplier: 1.05,
    expeditionBonus: 0,
    tip: "极限劈砖武道台特训增益：30 分钟内 Token 吸收效率 ×1.05。",
  },
  "power-training": {
    id: "power-training",
    label: "高能特训",
    tone: "buff",
    durationMs: 45 * MINUTE,
    xpMultiplier: 1.1,
    expeditionBonus: 0,
    tip: "重力特训机增益：45 分钟内 Token 吸收效率 ×1.10。",
  },
  "ancient-resonance": {
    id: "ancient-resonance",
    label: "古代共鸣",
    tone: "buff",
    durationMs: 60 * MINUTE,
    xpMultiplier: 1.12,
    expeditionBonus: 0,
    tip: "古代进化石碑增益：1 小时内 Token 吸收效率 ×1.12。",
  },
};

export const DIGIVICE_GEAR = {
  "training-bag": {
    id: "training-bag",
    name: "重型特训沙袋",
    sprite: "/props/training-bag.png",
    price: 60,
    cooldownMs: 10 * MINUTE,
    minEnergy: 15,
    minStage: 1,
    energyCost: 6,
    effects: { bond: 4, mood: 6 },
    buffId: null,
    desc: "钢铁龙门架重型沙袋。摆在栖息地后伙伴会自动特训发波；点击可手动特训（亲密 +4、心情 +6）。",
  },
  "brick-stand": {
    id: "brick-stand",
    name: "极限劈砖武道台",
    sprite: "/props/brick-stand.png",
    price: 110,
    cooldownMs: 12 * MINUTE,
    minEnergy: 15,
    minStage: 1,
    energyCost: 6,
    effects: { bond: 5, mood: 5 },
    buffId: "training-warmth",
    passiveExpeditionEnergyDiscount: 3,
    desc: "经典暴龙机劈砖武道台。摆放后探险精力消耗 −3；手动特训获亲密 +5 及 30 分钟「特训热身」（经验 ×1.05）。",
  },
  "charge-dock": {
    id: "charge-dock",
    name: "数码能量充能塔",
    sprite: "/props/charge-dock.png",
    price: 160,
    cooldownMs: 15 * MINUTE,
    minEnergy: 0,
    minStage: 0,
    energyCost: 0,
    effects: { energy: 15, hygiene: 5 },
    buffId: null,
    passiveEnergyRegenMultiplier: 1.35,
    desc: "数码世界能源充能塔。摆放后自然精力恢复 +35%；手动充能立回精力 +15、清洁 +5（蛋阶段也可用）。",
  },
  "gravity-chamber": {
    id: "gravity-chamber",
    name: "重力特训机",
    sprite: "/props/gravity-chamber.png",
    price: 220,
    cooldownMs: 15 * MINUTE,
    minEnergy: 18,
    minStage: 1,
    energyCost: 8,
    effects: { bond: 5, mood: 8 },
    buffId: "power-training",
    passivePlayBondBonus: 1,
    desc: "数码世界健身房重装重力机。摆放后日常玩耍亲密额外 +1；手动特训获亲密 +5、心情 +8 及 45 分钟「高能特训」（经验 ×1.10）。",
  },
  "digi-monument": {
    id: "digi-monument",
    name: "古代进化石碑",
    sprite: "/props/digi-monument.png",
    price: 300,
    cooldownMs: 20 * MINUTE,
    minEnergy: 0,
    minStage: 0,
    energyCost: 0,
    effects: { bond: 6, mood: 6 },
    buffId: "ancient-resonance",
    passiveEncounterRateBonus: 0.1,
    desc: "法易路岛远古数字碑文。摆放后探险奇遇触发率 +10%；手动参悟获亲密 +6 及 1 小时「古代共鸣」（经验 ×1.12，蛋阶段也可用）。",
  },
};

export function applyGearInteraction(state, gearId, nowMs, { stage = 1, lastUsedAt = 0 } = {}) {
  const def = DIGIVICE_GEAR[gearId];
  if (!def) {
    return { ok: false, state, reason: "unknown-gear", message: "不认识这件暴龙机设施。" };
  }
  const expiresAt = lastUsedAt > 0 ? lastUsedAt + def.cooldownMs : 0;
  if (expiresAt > nowMs) {
    return { ok: false, state, reason: "cooldown", message: `${def.name}还在冷却中，稍后再来特训吧。` };
  }
  const stageNum = Number(stage ?? 0);
  if (stageNum < def.minStage) {
    return { ok: false, state, reason: "wrong-stage", message: "蛋阶段还不能用战斗特训设施，先用数码能量充能塔或古代进化石碑吧。" };
  }
  if (state.energy < def.minEnergy) {
    return { ok: false, state, reason: "low-energy", message: "它现在精力太低了，先休息或去充能塔充能吧。" };
  }
  if (def.minStage >= 1) {
    const ev = evaluatePetStatuses(state);
    if (ev.blockPlay.blocked) {
      return { ok: false, state, reason: ev.blockPlay.reason, message: ev.blockPlay.message };
    }
  }
  const next = {
    ...state,
    cooldowns: { ...state.cooldowns },
    burstUses: { ...state.burstUses },
    energy: clamp(state.energy - (def.energyCost ?? 0) + Number(def.effects?.energy ?? 0)),
    mood: clamp(state.mood + Number(def.effects?.mood ?? 0)),
    bond: clamp(state.bond + Number(def.effects?.bond ?? 0)),
    hygiene: clamp(state.hygiene + Number(def.effects?.hygiene ?? 0)),
    updatedAt: nowMs,
  };
  let buff = null;
  if (def.buffId && EXPEDITION_BUFFS[def.buffId]) {
    const bDef = EXPEDITION_BUFFS[def.buffId];
    buff = { ...bDef, grantedAt: nowMs, expiresAt: nowMs + bDef.durationMs };
  }
  const messageByGear = {
    "training-bag": `对着${def.name}猛轰一轮绝招！亲密 +${def.effects.bond}、心情 +${def.effects.mood}。`,
    "brick-stand": `一记手刀劈碎${def.name}石砖！亲密 +${def.effects.bond}，获得「${buff?.label ?? "特训热身"}」！`,
    "charge-dock": `接上${def.name}完成一次高速充能！精力 +${def.effects.energy}、清洁 +${def.effects.hygiene}。`,
    "gravity-chamber": `顶着高倍重力完成${def.name}加练！亲密 +${def.effects.bond}、心情 +${def.effects.mood}，获得「${buff?.label ?? "高能特训"}」！`,
    "digi-monument": `与${def.name}的古代数码纹路产生共鸣！亲密 +${def.effects.bond}，获得「${buff?.label ?? "古代共鸣"}」！`,
  };
  return { ok: true, state: next, buff, message: messageByGear[gearId] ?? `使用了${def.name}！` };
}

const ZONE_THREAT_ROTATIONS = [
  { patrol: "virus", field: "vaccine", night: "data" },
  { patrol: "data", field: "virus", night: "vaccine" },
  { patrol: "vaccine", field: "data", night: "virus" },
];

const COUNTERED_BY = { virus: "vaccine", data: "virus", vaccine: "data" };

export function getDailyZoneForecast(dateStr) {
  let dayIdx = 0;
  const m = String(dateStr ?? "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) {
    const utcMs = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    if (Number.isFinite(utcMs)) {
      dayIdx = Math.abs(Math.floor(utcMs / (24 * HOUR))) % ZONE_THREAT_ROTATIONS.length;
    }
  }
  const rotation = ZONE_THREAT_ROTATIONS[dayIdx];
  const zones = {};
  for (const kind of Object.keys(EXPEDITION_ZONES)) {
    const def = EXPEDITION_ZONES[kind];
    const threatAttribute = rotation[kind];
    const bonusAttribute = COUNTERED_BY[threatAttribute];
    zones[kind] = {
      ...def,
      threatAttribute,
      threatLabel: ATTRIBUTE_LABELS_ZH[threatAttribute],
      bonusAttribute,
      bonusLabel: ATTRIBUTE_LABELS_ZH[bonusAttribute],
    };
  }
  return { date: m ? dateStr : "", dayIndex: dayIdx, zones };
}

export function evaluateExpeditionAffinity({ kind, partnerAttribute, partnerStage, dateStr } = {}) {
  const forecast = getDailyZoneForecast(dateStr);
  const zone = forecast.zones[kind] ?? forecast.zones.patrol;
  const attr = typeof partnerAttribute === "string" ? partnerAttribute.toLowerCase() : null;
  const stageNum = partnerStage == null ? null : Number(partnerStage);

  if ((Number.isFinite(stageNum) && stageNum <= 2) || !attr || !ATTRIBUTE_LABELS_ZH[attr]) {
    return {
      matched: false,
      kind: "baby-curiosity",
      label: "幼年期好奇",
      threatAttribute: zone.threatAttribute,
      bonusAttribute: zone.bonusAttribute,
      fragmentMultiplier: 1,
      bonusBond: 1,
      eventRateBonus: 0.08,
      summary: "自由数据好奇探索：额外 +1 亲密",
    };
  }
  if (attr === zone.bonusAttribute) {
    return {
      matched: true,
      kind: "counter",
      label: "属性克制",
      threatAttribute: zone.threatAttribute,
      bonusAttribute: zone.bonusAttribute,
      fragmentMultiplier: 1.25,
      bonusBond: 1,
      eventRateBonus: 0.25,
      summary: `${ATTRIBUTE_LABELS_ZH[attr]}克制${zone.threatLabel}：碎片 +25% · 亲密 +1 · 奇遇率↑`,
    };
  }
  if (attr === zone.threatAttribute) {
    return {
      matched: false,
      kind: "neutral",
      label: "属性持平",
      threatAttribute: zone.threatAttribute,
      bonusAttribute: zone.bonusAttribute,
      fragmentMultiplier: 1,
      bonusBond: 0,
      eventRateBonus: 0.05,
      summary: "同属性试探，稳步巡逻",
    };
  }
  return {
    matched: false,
    kind: "uphill",
    label: "逆风硬闯",
    threatAttribute: zone.threatAttribute,
    bonusAttribute: zone.bonusAttribute,
    fragmentMultiplier: 1,
    bonusBond: 0,
    eventRateBonus: 0,
    summary: `遭遇${zone.threatLabel}波动，稳妥取回基础碎片`,
  };
}

export const EXPEDITION_ENCOUNTERS = [
  {
    id: "wild-dark-gear-clash",
    title: "击碎黑暗齿轮",
    rarity: "wild",
    usesWild: true,
    zones: ["patrol", "field", "night"],
    requireCounter: true,
    bonusFragmentsByKind: { patrol: 3, field: 5, night: 8 },
    bonusBond: 1,
    text: "在{zone}撞见被黑暗齿轮附身的野生 {wild}，你的搭档凭属性克制一击震碎齿轮，缴获掉落的数据碎片！",
  },
  {
    id: "wild-sparring",
    title: "野生数码兽切磋",
    rarity: "wild",
    usesWild: true,
    zones: ["patrol", "field", "night"],
    bonusFragmentsByKind: { patrol: 3, field: 4, night: 6 },
    bonusBond: 1,
    buffId: "battle-spirit",
    text: "在{zone}与野生的 {wild} 切磋了一局绝招，双方惺惺相惜，搭档燃起了「战意高昂」！",
  },
  {
    id: "wild-data-share",
    title: "数码数据共鸣",
    rarity: "wild",
    usesWild: true,
    zones: ["patrol", "field", "night"],
    bonusFragmentsByKind: { patrol: 2, field: 4, night: 5 },
    bonusBond: 2,
    buffId: "data-resonance",
    text: "途中偶遇友好的野生 {wild}，交换战斗数据后触发了 1 小时「数据共振」！",
  },
  {
    id: "wild-trail-race",
    title: "林间追逐赛",
    rarity: "wild",
    usesWild: true,
    zones: ["patrol", "field"],
    bonusFragmentsByKind: { patrol: 2, field: 3, night: 5 },
    bonusBond: 1,
    statDeltas: { mood: 8 },
    text: "和偶遇的野生 {wild} 沿着数据小径竞速奔跑，开心得心情大涨。",
  },
  {
    id: "wild-supply-trade",
    title: "交换旅途补给",
    rarity: "wild",
    usesWild: true,
    zones: ["patrol", "field", "night"],
    bonusFragmentsByKind: { patrol: 2, field: 4, night: 6 },
    bonusBond: 1,
    statDeltas: { satiety: 6 },
    text: "野生的 {wild} 分出了一块暴龙机随身大肉，顺手交换了几片编码碎片。",
  },
  {
    id: "wild-ruin-patrol",
    title: "遗迹哨兵对峙",
    rarity: "wild",
    usesWild: true,
    zones: ["field", "night"],
    bonusFragmentsByKind: { patrol: 3, field: 5, night: 7 },
    bonusBond: 1,
    text: "守卫遗迹的野生 {wild} 现身阻拦，经过一番周旋成功突破防线带回残片。",
  },
  {
    id: "rare-code-rift",
    title: "高纯度代码裂隙",
    rarity: "rare",
    usesWild: false,
    zones: ["field", "night"],
    bonusFragmentsByKind: { patrol: 3, field: 5, night: 9 },
    bonusBond: 2,
    buffId: "digital-focus",
    text: "在{zone}深处发现闪耀的古代二进制裂隙，吸收残余波纹后获得「代码直觉」（经验 ×1.15）！",
  },
  {
    id: "rare-digivice-echo",
    title: "暴龙机古代信号",
    rarity: "rare",
    usesWild: false,
    zones: ["patrol", "field", "night"],
    bonusFragmentsByKind: { patrol: 4, field: 6, night: 8 },
    bonusBond: 2,
    buffId: "data-resonance",
    text: "捕捉到一段来自初代数码世界的微弱召唤信号，同步数据后触发「数据共振」！",
  },
  {
    id: "rare-crest-glint",
    title: "徽章微光共鸣",
    rarity: "rare",
    usesWild: false,
    zones: ["field", "night"],
    bonusFragmentsByKind: { patrol: 3, field: 5, night: 7 },
    bonusBond: 2,
    buffId: "battle-spirit",
    statDeltas: { mood: 10 },
    text: "在{zone}石碑前看到类似徽章的古老光纹，伙伴仿佛听懂了你的期许，斗志瞬间拉满。",
  },
  {
    id: "common-vending-meat",
    title: "自动贩卖机大肉",
    rarity: "common",
    usesWild: false,
    zones: ["patrol", "field"],
    bonusFragmentsByKind: { patrol: 2, field: 3, night: 4 },
    bonusBond: 1,
    statDeltas: { satiety: 10, mood: 4 },
    text: "在路边还亮着灯的像素自动贩卖机里拍出一块热腾腾的巨型大肉，吃得饱饱的。",
  },
  {
    id: "common-data-spring",
    title: "清澈数据温泉",
    rarity: "common",
    usesWild: false,
    zones: ["patrol", "field", "night"],
    bonusFragmentsByKind: { patrol: 2, field: 3, night: 4 },
    bonusBond: 1,
    statDeltas: { hygiene: 15, energy: 6 },
    text: "泡了一会儿泛着蓝光的纯水数据泉，把身上的灰尘和静电冲得干干净净。",
  },
  {
    id: "common-relay-rest",
    title: "中继站短暂充能",
    rarity: "common",
    usesWild: false,
    zones: ["patrol", "field", "night"],
    bonusFragmentsByKind: { patrol: 2, field: 3, night: 5 },
    bonusBond: 0,
    statDeltas: { energy: 10 },
    text: "在废弃通讯塔的中继底座旁小憩充能，还顺手从终端里拆出一小撮闲置碎片。",
  },
  {
    id: "common-gear-cache",
    title: "散落的齿轮残片",
    rarity: "common",
    usesWild: false,
    zones: ["patrol", "field", "night"],
    bonusFragmentsByKind: { patrol: 3, field: 4, night: 6 },
    bonusBond: 0,
    text: "沿着老旧钢架搜寻，从锈蚀的齿轮缝隙里抠出了几枚完整的数据碎片。",
  },
  {
    id: "common-bit-flock",
    title: "成群软泥小队",
    rarity: "common",
    usesWild: false,
    zones: ["patrol", "field"],
    bonusFragmentsByKind: { patrol: 2, field: 3, night: 4 },
    bonusBond: 1,
    statDeltas: { mood: 6 },
    text: "一路跟在一群蹦蹦跳跳的幼年期小家伙后面护送回创始村，收获了不少好感。",
  },
  {
    id: "common-dark-fragment",
    title: "黑暗编码残卷",
    rarity: "common",
    usesWild: false,
    zones: ["night"],
    bonusFragmentsByKind: { patrol: 3, field: 4, night: 7 },
    bonusBond: 1,
    text: "顶着黑暗区域的压缩风暴解密了一段加密区块，成功提取出高纯度数据碎片。",
  },
  {
    id: "common-starlight-signal",
    title: "数据流星雨",
    rarity: "common",
    usesWild: false,
    zones: ["night"],
    bonusFragmentsByKind: { patrol: 2, field: 4, night: 6 },
    bonusBond: 2,
    statDeltas: { mood: 8 },
    text: "在黑暗区域边缘抬头看见成片划过夜空的亮色数据流，它回头朝你叫了一声。",
  },
  {
    id: "common-training-stone",
    title: "古代特训碑",
    rarity: "common",
    usesWild: false,
    zones: ["patrol", "field", "night"],
    bonusFragmentsByKind: { patrol: 2, field: 4, night: 5 },
    bonusBond: 1,
    text: "对着路边刻着旧版暴龙机图案的石碑练了一轮空挥，动作明显更利落了。",
  },
  {
    id: "common-memory-sector",
    title: "旧扇区记忆包",
    rarity: "common",
    usesWild: false,
    zones: ["patrol", "field", "night"],
    bonusFragmentsByKind: { patrol: 2, field: 3, night: 5 },
    bonusBond: 1,
    text: "在未挂载的旧磁盘扇区里翻出一张泛黄的像素藏宝图，按图索骥找到几枚碎片。",
  },
];

const EXPEDITION_NOTES = [
  "它在草丛里发现了一枚闪闪发光的数据碎片。",
  "它对着路过的比特兽友好地打了个招呼。",
  "它在数据原野上滚了一圈，浑身都是静电。",
  "它找到了一条捷径，得意地绕着你转圈。",
  "它捡到了一段奇怪的代码，看起来像藏宝图。",
  "它在夜里看到了流星，悄悄许了个愿。",
];

const EXPEDITION_ENERGY_COST = 10;
const EXPEDITION_MIN_ENERGY = 15;

export function startExpedition({ careState, activeExpedition, kind, nowMs, energyDiscount = 0 }) {
  const def = EXPEDITIONS[kind];
  if (!def) {
    return { ok: false, careState, reason: "unknown-expedition" };
  }
  if (activeExpedition && activeExpedition.status === "running") {
    return { ok: false, careState, reason: "expedition-active" };
  }
  if (careState.energy < EXPEDITION_MIN_ENERGY) {
    return { ok: false, careState, reason: "low-energy", message: "它现在太困了，先休息一下。" };
  }
  const ev = evaluatePetStatuses(careState);
  if (ev.blockExpedition.blocked) {
    return { ok: false, careState, reason: ev.blockExpedition.reason, message: ev.blockExpedition.message };
  }
  const cost = Math.max(1, EXPEDITION_ENERGY_COST - Math.max(0, Number(energyDiscount) || 0));
  const nextState = {
    ...careState,
    cooldowns: { ...careState.cooldowns },
    energy: clamp(careState.energy - cost),
    updatedAt: nowMs,
  };
  const expedition = {
    expeditionId: `exp-${careState.partnerId}-${nowMs}`,
    partnerId: careState.partnerId,
    kind,
    status: "running",
    startedAt: nowMs,
    endsAt: nowMs + def.durationMs,
  };
  return { ok: true, careState: nextState, expedition };
}

function deriveRoll(randomFn, baseRoll, step) {
  if (typeof randomFn !== "function") return 0;
  const r = randomFn();
  if (step === 0) return Math.min(0.999999, Math.max(0, Number.isFinite(r) ? r : 0));
  const val = Number.isFinite(r) ? r : 0;
  return (val + step * 0.37) % 1;
}

export function claimExpedition({ expedition, nowMs, random, careState, partnerContext }) {
  if (!expedition) {
    return { ok: false, reason: "no-expedition" };
  }
  if (expedition.status !== "running") {
    return { ok: false, reason: "already-claimed" };
  }
  if (nowMs < expedition.endsAt) {
    return { ok: false, reason: "not-finished" };
  }
  const def = EXPEDITIONS[expedition.kind];
  if (!def) {
    return { ok: false, reason: "unknown-expedition" };
  }

  // Legacy path when no Digimon partnerContext is supplied (keeps all existing rule tests intact).
  if (!partnerContext) {
    const roll = typeof random === "function" ? random() : 0;
    const index = Math.min(
      EXPEDITION_NOTES.length - 1,
      Math.max(0, Math.floor(roll * EXPEDITION_NOTES.length)),
    );
    let fragments = def.fragments;
    let note = EXPEDITION_NOTES[index];
    if (careState) {
      const ev = evaluatePetStatuses(careState);
      const tags = [];
      if (ev.flags.grumpy) {
        fragments = Math.max(1, Math.round(fragments * 0.75));
        tags.push("闹别扭 -25%");
      }
      if (ev.flags.radiant) {
        fragments += 1;
        tags.push("元气满满 +1");
      }
      if ((careState.bond ?? 0) >= 80) {
        fragments += 1;
        tags.push("心意相通 +1");
      }
      if (tags.length > 0) {
        note = `${note}（${tags.join(" · ")}）`;
      }
    }
    return {
      ok: true,
      reward: { fragments, bond: def.bond, note },
    };
  }

  const randFn = typeof random === "function" ? random : Math.random;
  const r0 = deriveRoll(randFn, 0, 0);
  const r1 = deriveRoll(randFn, r0, 1);
  const r2 = deriveRoll(randFn, r0, 2);

  const dateStr = partnerContext.dateStr || "";
  const forecast = getDailyZoneForecast(dateStr);
  const zone = forecast.zones[expedition.kind] ?? forecast.zones.patrol;
  const affinity = evaluateExpeditionAffinity({
    kind: expedition.kind,
    partnerAttribute: partnerContext.attribute,
    partnerStage: partnerContext.stage,
    dateStr,
  });

  let fragments = def.fragments;
  let bond = def.bond + affinity.bonusBond;
  const tags = [];

  if (careState) {
    const ev = evaluatePetStatuses(careState, partnerContext.activeBuffs, nowMs);
    if (ev.flags.grumpy) {
      fragments = Math.max(1, Math.round(fragments * 0.75));
      tags.push("闹别扭 -25%");
    }
    if (ev.flags.radiant) {
      fragments += 1;
      tags.push("元气满满 +1");
    }
    if ((careState.bond ?? 0) >= 80) {
      fragments += 1;
      tags.push("心意相通 +1");
    }
  }

  if (affinity.matched) {
    fragments = Math.max(fragments + 1, Math.round(fragments * affinity.fragmentMultiplier));
    tags.push(`${affinity.label} +25%`);
  } else if (affinity.kind === "baby-curiosity") {
    tags.push("幼年期好奇 +1 亲密");
  }

  let consumedBuffId = null;
  const validBuffs = Array.isArray(partnerContext.activeBuffs)
    ? partnerContext.activeBuffs.filter((b) => b && Number(b.expiresAt ?? 0) > nowMs)
    : [];
  const spiritBuff = validBuffs.find((b) => b.id === "battle-spirit" && Number(b.expeditionBonus ?? 0) > 0);
  if (spiritBuff) {
    fragments = Math.max(fragments + 1, Math.round(fragments * (1 + Number(spiritBuff.expeditionBonus))));
    consumedBuffId = spiritBuff.id;
    tags.push("战意高昂 +20%");
  }

  const baseRates = { patrol: 0.55, field: 0.7, night: 0.85 };
  const eventChance = Math.min(
    0.98,
    (baseRates[expedition.kind] ?? 0.6) + affinity.eventRateBonus + Number(partnerContext.encounterRateBonus ?? 0),
  );

  let encounter = null;
  let grantedBuff = null;
  let statDeltas = null;
  let story = "";

  if (r0 < eventChance) {
    const wildList = Array.isArray(partnerContext.wildCandidates) ? partnerContext.wildCandidates : [];
    const pool = EXPEDITION_ENCOUNTERS.filter((item) => {
      if (Array.isArray(item.zones) && !item.zones.includes(expedition.kind)) return false;
      if (item.requireCounter && !affinity.matched) return false;
      if (item.usesWild && wildList.length === 0) return false;
      return true;
    });
    if (pool.length > 0) {
      const weighted = pool.map((item) => {
        let w = 1;
        if (item.rarity === "rare") {
          w = (expedition.kind === "night" ? 1.6 : expedition.kind === "field" ? 1.0 : 0.4) * (affinity.matched ? 1.5 : 1);
        } else if (item.rarity === "wild") {
          w = affinity.matched ? 1.8 : 1.2;
        }
        return { item, w };
      });
      const totalW = weighted.reduce((acc, x) => acc + x.w, 0);
      let pickCursor = r1 * totalW;
      let picked = weighted[weighted.length - 1].item;
      for (const entry of weighted) {
        pickCursor -= entry.w;
        if (pickCursor <= 0) {
          picked = entry.item;
          break;
        }
      }

      let wild = null;
      if (picked.usesWild && wildList.length > 0) {
        const wIdx = Math.min(wildList.length - 1, Math.max(0, Math.floor(r2 * wildList.length)));
        const wRaw = wildList[wIdx];
        wild = {
          nodeId: wRaw.id ?? wRaw.nodeId,
          nameEn: wRaw.nameEn ?? wRaw.name_en,
          attribute: wRaw.attribute ?? null,
          attributeLabel: wRaw.attributeLabel ?? "无属性",
          spriteDir: wRaw.spriteDir ?? null,
        };
      }

      const bonusFragments = picked.bonusFragmentsByKind?.[expedition.kind] ?? 2;
      const bonusBond = picked.bonusBond ?? 0;
      fragments += bonusFragments;
      bond += bonusBond;

      if (picked.statDeltas) {
        statDeltas = { ...picked.statDeltas };
      }

      if (picked.buffId && EXPEDITION_BUFFS[picked.buffId]) {
        const bDef = EXPEDITION_BUFFS[picked.buffId];
        grantedBuff = {
          ...bDef,
          grantedAt: nowMs,
          expiresAt: nowMs + bDef.durationMs,
        };
        tags.push(`获得「${bDef.label}」`);
      }

      const wildDisplay = wild ? `${wild.nameEn}（${wild.attributeLabel}）` : "未知数码兽";
      story = picked.text.replaceAll("{zone}", zone.name).replaceAll("{wild}", wildDisplay);
      encounter = {
        id: picked.id,
        title: picked.title,
        rarity: picked.rarity,
        bonusFragments,
        bonusBond,
        wild,
        story,
      };
    }
  }

  if (!encounter) {
    const idx = Math.min(
      EXPEDITION_NOTES.length - 1,
      Math.max(0, Math.floor(r1 * EXPEDITION_NOTES.length)),
    );
    story = `在「${zone.name}」完成巡逻：${EXPEDITION_NOTES[idx]}`;
  }

  const eggRandom =
    typeof partnerContext.eggRandom === "function"
      ? partnerContext.eggRandom
      : () => deriveRoll(randFn, r0, 3);
  const eggOutcome = rollExpeditionEggOutcome({
    stage: partnerContext.stage,
    kind: expedition.kind,
    foundToday: partnerContext.eggsFoundToday ?? 0,
    random: eggRandom,
  });
  const { foundEgg, eggCount, doubleEgg } = eggOutcome;

  const baseNote = tags.length > 0 ? `${story}（${tags.join(" · ")}）` : story;
  const note = doubleEgg
    ? `${baseNote} ✨✨ 双黄蛋惊喜！归途抱回了一颗双黄神秘数码蛋，直接获得 2 颗蛋放入闲置蛋库！`
    : foundEgg
      ? `${baseNote} ✨ 意外收获：归途草丛里抱回了一颗神秘数码蛋，已放进闲置蛋库！`
      : baseNote;
  return {
    ok: true,
    reward: {
      fragments,
      bond,
      note,
      zone,
      affinity,
      encounter,
      buff: grantedBuff,
      consumedBuffId,
      statDeltas,
      foundEgg,
      eggCount,
      doubleEgg,
    },
  };
}

const DAILY_GOALS = [
  { id: "care", target: 2 },
  { id: "expedition", target: 1 },
  { id: "feed", target: 10 },
];

export function evaluateDailyGoals({ careEventsToday = 0, fedRequestsToday = 0, expeditionClaimsToday = 0 } = {}) {
  const progress = { care: careEventsToday, expedition: expeditionClaimsToday, feed: fedRequestsToday };
  return DAILY_GOALS.map(({ id, target }) => {
    const current = Math.max(0, progress[id] ?? 0);
    return { id, target, progress: Math.min(current, target), done: current >= target };
  });
}

export const ACHIEVEMENT_CATALOG = [
  {
    id: "first-care",
    title: "初次照料",
    desc: "完成第 1 次日常照顾",
    category: "care",
    icon: "pet",
    reward: 5,
    target: 1,
    valueOf: (m) => m.careEventCount?.total ?? 0,
  },
  {
    id: "first-clean",
    title: "焕然一新",
    desc: "给宠物完成 1 次清洁",
    category: "care",
    icon: "clean",
    reward: 5,
    target: 1,
    valueOf: (m) => m.careEventCount?.clean ?? 0,
  },
  {
    id: "first-expedition",
    title: "初次远行",
    desc: "完成第 1 次探险并领奖",
    category: "explore",
    icon: "patrol",
    reward: 7,
    target: 1,
    valueOf: (m) => m.careEventCount?.expedition ?? 0,
  },
  {
    id: "care-10",
    title: "贴心饲育员",
    desc: "累计照顾宠物 10 次",
    category: "care",
    icon: "snack",
    reward: 9,
    target: 10,
    valueOf: (m) => m.careEventCount?.total ?? 0,
  },
  {
    id: "fragments-100",
    title: "碎片收藏家",
    desc: "持有数据碎片达到 100",
    category: "collect",
    icon: "shard",
    reward: 11,
    target: 100,
    valueOf: (m) => m.fragments ?? 0,
  },
  {
    id: "first-evolution",
    title: "初次进化",
    desc: "培育出第 1 只孵化后伙伴",
    category: "evo",
    icon: "evo",
    reward: 9,
    target: 1,
    valueOf: (m) => m.evolutionCount ?? 0,
  },
  {
    id: "care-50",
    title: "金牌饲育家",
    desc: "累计照顾宠物 50 次",
    category: "care",
    icon: "pet",
    reward: 16,
    target: 50,
    valueOf: (m) => m.careEventCount?.total ?? 0,
  },
  {
    id: "expedition-10",
    title: "荒野老手",
    desc: "累计完成 10 次探险",
    category: "explore",
    icon: "field",
    reward: 16,
    target: 10,
    valueOf: (m) => m.careEventCount?.expedition ?? 0,
  },
  {
    id: "tokens-1m",
    title: "百万算力",
    desc: "累计喂食 100 万 Token",
    category: "token",
    icon: "energy",
    reward: 11,
    target: 1_000_000,
    valueOf: (m) => m.totalTokens ?? 0,
  },
  {
    id: "tokens-10m",
    title: "千万燃魂",
    desc: "累计喂食 1000 万 Token",
    category: "token",
    icon: "energy",
    reward: 19,
    target: 10_000_000,
    valueOf: (m) => m.totalTokens ?? 0,
  },
  {
    id: "tokens-100m",
    title: "亿级驯兽师",
    desc: "累计喂食 1 亿 Token",
    category: "token",
    icon: "energy",
    reward: 31,
    target: 100_000_000,
    valueOf: (m) => m.totalTokens ?? 0,
  },
  {
    id: "dex-10",
    title: "初识数码界",
    desc: "图鉴曾持有 10 种形态",
    category: "collect",
    icon: "evo",
    reward: 11,
    target: 10,
    valueOf: (m) => m.dexVisited ?? 0,
  },
  {
    id: "dex-50",
    title: "博学图鉴师",
    desc: "图鉴曾持有 50 种形态",
    category: "collect",
    icon: "evo",
    reward: 21,
    target: 50,
    valueOf: (m) => m.dexVisited ?? 0,
  },
  {
    id: "dex-100",
    title: "百兽同行",
    desc: "图鉴曾持有 100 种形态",
    category: "collect",
    icon: "evo",
    reward: 36,
    target: 100,
    valueOf: (m) => m.dexVisited ?? 0,
  },
  {
    id: "stage-ultimate",
    title: "究极降临",
    desc: "培育伙伴达到究极体（Stage 6）",
    category: "evo",
    icon: "play",
    reward: 21,
    target: 6,
    valueOf: (m) => m.maxStage ?? 0,
  },
  {
    id: "bond-max",
    title: "灵魂搭档",
    desc: "任意伙伴亲密度达到 100",
    category: "care",
    icon: "pet",
    reward: 16,
    target: 100,
    valueOf: (m) => m.maxBond ?? 0,
  },
  {
    id: "scenes-5",
    title: "栖息地收藏家",
    desc: "解锁 5 套像素场景",
    category: "collect",
    icon: "night",
    reward: 16,
    target: 5,
    valueOf: (m) => m.decorationsUnlocked ?? 0,
  },
  {
    id: "bond-lock-1",
    title: "命运牵引",
    desc: "使用 1 次羁绊定向进化锁定",
    category: "evo",
    icon: "pin",
    reward: 13,
    target: 1,
    valueOf: (m) => m.bondLocks ?? 0,
  },
];

const ACHIEVEMENT_MAP = new Map(ACHIEVEMENT_CATALOG.map((item) => [item.id, item]));

export function achievementById(id) {
  return ACHIEVEMENT_MAP.get(id) ?? null;
}

export function evaluateAchievementProgress(metrics = {}) {
  return ACHIEVEMENT_CATALOG.map((item) => {
    const raw = Number(item.valueOf(metrics) ?? 0);
    const current = Number.isFinite(raw) ? Math.max(0, raw) : 0;
    return {
      id: item.id,
      title: item.title,
      desc: item.desc,
      category: item.category,
      icon: item.icon,
      reward: item.reward,
      current: Math.min(current, item.target),
      target: item.target,
      unlocked: current >= item.target,
    };
  });
}

export function evaluateAchievements(metrics = {}) {
  return evaluateAchievementProgress(metrics)
    .filter((item) => item.unlocked)
    .map((item) => item.id);
}
