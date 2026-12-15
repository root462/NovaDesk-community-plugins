// lib/pet.care-store.mjs
// SQLite persistence for the care layer (Task 4). Owns only the new
// novadesk_pet_* tables; upstream tables (partners, usage_receipts, ...) are
// read defensively and never written. All gameplay math stays in
// pet.care-rules.mjs — this module only adds transactions and storage.

import { Database } from "bun:sqlite";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

import {
  ACHIEVEMENT_CATALOG,
  CARE_LIMITS,
  DIGIVICE_GEAR,
  achievementById,
  applyCareAction,
  applyGearInteraction,
  careSummary,
  claimExpedition as ruleClaimExpedition,
  createDefaultCareState,
  decayCareState,
  evaluateAchievementProgress,
  evaluateAchievements,
  evaluateDailyGoals,
  startExpedition as ruleStartExpedition,
} from "./pet.care-rules.mjs";

export const MIGRATION_VERSION = 10;

// 蛋蛋兑换汇率：按目标阶段收费（stage 1..7 消耗 1..7 颗闲置蛋）；蛋阶段（0）不可兑换。
export function eggRedeemCost(stage) {
  return Number.isInteger(stage) && stage >= 1 && stage <= 7 ? stage : null;
}

// Purely decorative unlockables, paid for with data fragments only.
export const DECORATIONS = {
  village: { price: 0 }, // 新手默认场景，免费且开局就有
  meadow: { price: 20 },
  gear: { price: 75 },
  night: { price: 50 },
  terminal: { price: 80 },
  ocean: { price: 120 },
  coast: { price: 140 },
  sunset: { price: 160 },
  snow: { price: 240 },
  forest: { price: 280 },
  tunnel: { price: 300 },
  sakura: { price: 320 },
  factory: { price: 360 },
  void: { price: 400 },
  castle: { price: 520 },
};

// Small fragment reward per completed daily goal, claimable once per day.
export const DAILY_GOAL_REWARDS = { care: 5, expedition: 7, feed: 5 };

// 每天最多能赚到的碎片数（探险 + 每日目标合计）；花掉的不算，隔天重置。
export const DAILY_FRAGMENT_CAP = 260;

// 重置点心和玩耍的可用次数；只扣碎片，不碰真实 token 统计。
export const RESET_CARE_USES_COST = 2;
const RESET_CARE_STATS_COST = 4;

const DAY_MS = 24 * 60 * 60 * 1000;

const MIGRATION_SQL = `
CREATE TABLE IF NOT EXISTS novadesk_pet_care_state (
  partner_id TEXT PRIMARY KEY,
  satiety REAL NOT NULL,
  mood REAL NOT NULL,
  energy REAL NOT NULL,
  hygiene REAL NOT NULL,
  bond REAL NOT NULL,
  cooldown_snack INTEGER NOT NULL DEFAULT 0,
  cooldown_play INTEGER NOT NULL DEFAULT 0,
  cooldown_clean INTEGER NOT NULL DEFAULT 0,
  cooldown_rest INTEGER NOT NULL DEFAULT 0,
  cooldown_pet_egg INTEGER NOT NULL DEFAULT 0,
  last_decay_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS novadesk_pet_care_events (
  event_id TEXT PRIMARY KEY,
  partner_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  action TEXT,
  message TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS novadesk_pet_care_events_partner_created_at
  ON novadesk_pet_care_events (partner_id, created_at);
CREATE TABLE IF NOT EXISTS novadesk_pet_expeditions (
  expedition_id TEXT PRIMARY KEY,
  partner_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  status TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  ends_at INTEGER NOT NULL,
  claimed_at INTEGER,
  fragments INTEGER,
  bond INTEGER,
  note TEXT
);
CREATE INDEX IF NOT EXISTS novadesk_pet_expeditions_partner_status
  ON novadesk_pet_expeditions (partner_id, status);
CREATE TABLE IF NOT EXISTS novadesk_pet_inventory (
  item_id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 0,
  equipped INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS novadesk_pet_achievements (
  achievement_id TEXT PRIMARY KEY,
  unlocked_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS novadesk_pet_daily (
  date TEXT NOT NULL,
  goal_id TEXT NOT NULL,
  progress INTEGER NOT NULL DEFAULT 0,
  done INTEGER NOT NULL DEFAULT 0,
  reward_claimed INTEGER NOT NULL DEFAULT 0,
  claimed_at INTEGER,
  PRIMARY KEY (date, goal_id)
);
CREATE TABLE IF NOT EXISTS novadesk_pet_fragment_daily (
  date TEXT PRIMARY KEY,
  earned INTEGER NOT NULL DEFAULT 0
);
`;

const MIGRATION_V2_SQL = `
CREATE TABLE IF NOT EXISTS novadesk_pet_names (
  partner_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
`;

// v3: 画布抚摸动作（care action "pet"）的独立冷却列。
const MIGRATION_V3_SQL = `
ALTER TABLE novadesk_pet_care_state ADD COLUMN cooldown_pet INTEGER NOT NULL DEFAULT 0;
`;

const MIGRATION_V4_SQL = `
CREATE TABLE IF NOT EXISTS novadesk_pet_fragment_daily (
  date TEXT PRIMARY KEY,
  earned INTEGER NOT NULL DEFAULT 0
);
`;

// 换蛋判定：把手上所有 baby II 及以上伙伴的阶段数字加起来当「孵蛋条件计数器」，
// 每次有伙伴进化（计数器变大）才解锁一颗蛋；领完把当时的值记进 snapshot。
const MIGRATION_V5_SQL = `
CREATE TABLE IF NOT EXISTS novadesk_pet_egg_gate (
  control_id INTEGER PRIMARY KEY CHECK (control_id = 1),
  snapshot INTEGER NOT NULL DEFAULT 0
);
INSERT OR IGNORE INTO novadesk_pet_egg_gate (control_id, snapshot) VALUES (1, 0);
`;

// v6: 养成难度。只影响进化经验槽的填充速度，不改任何真实 token 统计。
export const DIFFICULTY_LEVELS = [
  { value: "0.1", label: "极速" },
  { value: "0.2", label: "简单" },
  { value: "0.5", label: "正常" },
  { value: "1", label: "普通" },
  { value: "2", label: "困难" },
  { value: "5", label: "漫长" },
];

// 三级菜单（难度齿轮里那个小按钮）里的「作弊」：填充速度是「极速」的 10 倍，
// 也就是 1 token 记 100 点经验。它**不进** DIFFICULTY_LEVELS —— 二级菜单只
// 列上面那六档。但适配器和 set 命令都必须认它，否则库里的 0.01 会被当成「普通」。
export const DIFFICULTY_CHEAT = { value: "0.01", label: "作弊" };
export const DIFFICULTY_KNOWN = [...DIFFICULTY_LEVELS, DIFFICULTY_CHEAT];
const MIGRATION_V6_SQL = `
CREATE TABLE IF NOT EXISTS novadesk_pet_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`;

// v7: 点心和玩耍可以连续使用，达到上限后才进入冷却。
const MIGRATION_V7_SQL = `
ALTER TABLE novadesk_pet_care_state ADD COLUMN snack_burst_used INTEGER NOT NULL DEFAULT 0;
ALTER TABLE novadesk_pet_care_state ADD COLUMN play_burst_used INTEGER NOT NULL DEFAULT 0;
`;

// v8: 软消耗闲置蛋（用于「蛋蛋召回曾持有形态」），不硬删引擎表中的历史行。
const MIGRATION_V8_SQL = `
CREATE TABLE IF NOT EXISTS novadesk_pet_consumed_eggs (
  partner_id TEXT PRIMARY KEY,
  consumed_at INTEGER NOT NULL,
  redeemed_partner_id TEXT NOT NULL,
  redeemed_node_id TEXT NOT NULL
);
`;

// v9: 按宠物独立的生长冻结状态，替代全局 vpet_control_state.frozen。
const MIGRATION_V9_SQL = `
CREATE TABLE IF NOT EXISTS novadesk_pet_frozen (
  partner_id TEXT PRIMARY KEY,
  frozen_at INTEGER NOT NULL
);
`;

// v10: 探险奇遇临时增益 Buff 与结构化野生遭遇战报日志。
const MIGRATION_V10_SQL = `
CREATE TABLE IF NOT EXISTS novadesk_pet_buffs (
  partner_id TEXT NOT NULL,
  buff_id TEXT NOT NULL,
  label TEXT NOT NULL,
  xp_multiplier REAL NOT NULL DEFAULT 1,
  expedition_bonus REAL NOT NULL DEFAULT 0,
  tip TEXT,
  granted_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  PRIMARY KEY (partner_id, buff_id)
);
CREATE INDEX IF NOT EXISTS novadesk_pet_buffs_partner_expires
  ON novadesk_pet_buffs (partner_id, expires_at);
CREATE TABLE IF NOT EXISTS novadesk_pet_expedition_logs (
  expedition_id TEXT PRIMARY KEY,
  partner_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  zone_name TEXT,
  affinity_kind TEXT,
  affinity_label TEXT,
  encounter_id TEXT,
  encounter_title TEXT,
  encounter_rarity TEXT,
  wild_node_id TEXT,
  wild_name_en TEXT,
  wild_attribute TEXT,
  wild_sprite_dir TEXT,
  buff_id TEXT,
  buff_label TEXT,
  fragments INTEGER NOT NULL,
  bond INTEGER NOT NULL,
  note TEXT NOT NULL,
  claimed_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS novadesk_pet_expedition_logs_partner_claimed
  ON novadesk_pet_expedition_logs (partner_id, claimed_at DESC);
`;

export function localDateString(nowMs) {
  const date = new Date(nowMs);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function localDayRangeMs(nowMs) {
  const date = new Date(nowMs);
  const startMs = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  return { startMs, endMs: startMs + DAY_MS };
}

function rowToCareState(row) {
  return {
    partnerId: row.partner_id,
    satiety: row.satiety,
    mood: row.mood,
    energy: row.energy,
    hygiene: row.hygiene,
    bond: row.bond,
    cooldowns: {
      snack: row.cooldown_snack,
      play: row.cooldown_play,
      clean: row.cooldown_clean,
      rest: row.cooldown_rest,
      petEgg: row.cooldown_pet_egg,
      pet: row.cooldown_pet ?? 0,
    },
    burstUses: {
      snack: row.snack_burst_used ?? 0,
      play: row.play_burst_used ?? 0,
    },
    lastDecayAt: row.last_decay_at,
    updatedAt: row.updated_at,
  };
}

function rowToExpedition(row) {
  return {
    expeditionId: row.expedition_id,
    partnerId: row.partner_id,
    kind: row.kind,
    status: row.status,
    startedAt: row.started_at,
    endsAt: row.ends_at,
    claimedAt: row.claimed_at,
    fragments: row.fragments,
    bond: row.bond,
    note: row.note,
  };
}

export function createCareStore({ databasePath } = {}) {
  if (typeof databasePath !== "string" || databasePath.trim() === "") {
    throw new Error("createCareStore requires a databasePath");
  }
  mkdirSync(dirname(databasePath.trim()), { recursive: true });
  const db = new Database(databasePath.trim());
  db.run("PRAGMA busy_timeout = 5000");
  db.exec("PRAGMA journal_mode = WAL");
  db.exec("PRAGMA foreign_keys = ON");
  let closed = false;

  function migrate() {
    const version = db.query("PRAGMA user_version").get().user_version;
    if (version >= MIGRATION_VERSION) return;
    const apply = db.transaction(() => {
      if (version < 1) {
        db.exec(MIGRATION_SQL);
        db.exec("PRAGMA user_version = 1");
      }
      if (version < 2) {
        db.exec(MIGRATION_V2_SQL);
        db.exec("PRAGMA user_version = 2");
      }
      if (version < 3) {
        db.exec(MIGRATION_V3_SQL);
        db.exec("PRAGMA user_version = 3");
      }
      if (version < 4) {
        db.exec(MIGRATION_V4_SQL);
        db.exec("PRAGMA user_version = 4");
      }
      if (version < 5) {
        db.exec(MIGRATION_V5_SQL);
        db.exec("PRAGMA user_version = 5");
      }
      if (version < 6) {
        db.exec(MIGRATION_V6_SQL);
        db.exec("PRAGMA user_version = 6");
      }
      if (version < 7) {
        db.exec(MIGRATION_V7_SQL);
        db.exec("PRAGMA user_version = 7");
      }
      if (version < 8) {
        db.exec(MIGRATION_V8_SQL);
        db.exec("PRAGMA user_version = 8");
      }
      if (version < 9) {
        db.exec(MIGRATION_V9_SQL);
        db.exec("PRAGMA user_version = 9");
      }
      if (version < 10) {
        db.exec(MIGRATION_V10_SQL);
        db.exec("PRAGMA user_version = 10");
      }
    });
    apply();
  }
  migrate();

  // 新手没有一个背景可看会很难受：默认送「阳光村落」并装上（已有装备的不动）
  function ensureStarterDecoration() {
    try {
      const equipped = db
        .query("SELECT item_id FROM novadesk_pet_inventory WHERE kind = 'decoration' AND equipped = 1 LIMIT 1")
        .get();
      const owned = db.query("SELECT 1 FROM novadesk_pet_inventory WHERE item_id = 'village'").get();
      if (!owned) {
        db.query(
          "INSERT INTO novadesk_pet_inventory (item_id, kind, quantity, equipped) VALUES ('village', 'decoration', 1, ?)",
        ).run(equipped ? 0 : 1);
      } else if (!equipped) {
        db.query("UPDATE novadesk_pet_inventory SET equipped = 1 WHERE item_id = 'village'").run();
      }
    } catch {
      // 没有 inventory 表就跳过（只在极早期存档出现）
    }
  }
  ensureStarterDecoration();

  function tableExists(name) {
    const row = db
      .query("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
      .get(name);
    return row !== null && row !== undefined;
  }

  function readCareState(partnerId) {
    const row = db.query("SELECT * FROM novadesk_pet_care_state WHERE partner_id = ?").get(partnerId);
    return row ? rowToCareState(row) : null;
  }

  function writeCareState(state) {
    db.query(
      `INSERT INTO novadesk_pet_care_state (
         partner_id, satiety, mood, energy, hygiene, bond,
         cooldown_snack, cooldown_play, cooldown_clean, cooldown_rest, cooldown_pet_egg, cooldown_pet,
         snack_burst_used, play_burst_used, last_decay_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(partner_id) DO UPDATE SET
         satiety = excluded.satiety, mood = excluded.mood, energy = excluded.energy,
         hygiene = excluded.hygiene, bond = excluded.bond,
         cooldown_snack = excluded.cooldown_snack, cooldown_play = excluded.cooldown_play,
         cooldown_clean = excluded.cooldown_clean, cooldown_rest = excluded.cooldown_rest,
         cooldown_pet_egg = excluded.cooldown_pet_egg, cooldown_pet = excluded.cooldown_pet,
         snack_burst_used = excluded.snack_burst_used, play_burst_used = excluded.play_burst_used,
         last_decay_at = excluded.last_decay_at, updated_at = excluded.updated_at`,
    ).run(
      state.partnerId,
      state.satiety,
      state.mood,
      state.energy,
      state.hygiene,
      state.bond,
      state.cooldowns.snack,
      state.cooldowns.play,
      state.cooldowns.clean,
      state.cooldowns.rest,
      state.cooldowns.petEgg,
      state.cooldowns.pet ?? 0,
      state.burstUses?.snack ?? 0,
      state.burstUses?.play ?? 0,
      state.lastDecayAt,
      state.updatedAt,
    );
  }

  function insertEvent(partnerId, kind, action, message, nowMs) {
    db.query(
      "INSERT INTO novadesk_pet_care_events (event_id, partner_id, kind, action, message, created_at) VALUES (?, ?, ?, ?, ?, ?)",
    ).run(randomUUID(), partnerId, kind, action, message ?? null, nowMs);
  }

  function getPlacedGearSet() {
    const rows = db
      .query("SELECT item_id FROM novadesk_pet_inventory WHERE kind = 'gear' AND equipped = 1")
      .all();
    return new Set(rows.map((r) => r.item_id));
  }

  function currentState(partnerId, nowMs) {
    const stored = readCareState(partnerId) ?? createDefaultCareState(partnerId, nowMs);
    const placed = getPlacedGearSet();
    const energyRegenMultiplier = placed.has("charge-dock")
      ? DIGIVICE_GEAR["charge-dock"].passiveEnergyRegenMultiplier
      : 1;
    return decayCareState(stored, nowMs, { energyRegenMultiplier });
  }

  function getGearCooldowns(partnerId, nowMs) {
    const rows = db
      .query(
        "SELECT action, MAX(created_at) AS last_at FROM novadesk_pet_care_events WHERE partner_id = ? AND kind = 'gear' AND action IS NOT NULL GROUP BY action",
      )
      .all(partnerId);
    const map = {};
    for (const gearId of Object.keys(DIGIVICE_GEAR)) {
      map[gearId] = 0;
    }
    for (const r of rows) {
      const def = DIGIVICE_GEAR[r.action];
      if (!def) continue;
      const until = Number(r.last_at ?? 0) + def.cooldownMs;
      map[r.action] = until > nowMs ? until : 0;
    }
    return map;
  }

  function getGearCatalog() {
    const rows = db
      .query("SELECT item_id, equipped FROM novadesk_pet_inventory WHERE kind = 'gear'")
      .all();
    const ownedMap = new Map(rows.map((r) => [r.item_id, r.equipped === 1]));
    return Object.values(DIGIVICE_GEAR).map((g) => ({
      id: g.id,
      name: g.name,
      sprite: g.sprite,
      desc: g.desc,
      price: g.price,
      owned: ownedMap.has(g.id),
      placed: ownedMap.get(g.id) === true,
    }));
  }

  function runningExpedition(partnerId) {
    const row = db
      .query("SELECT * FROM novadesk_pet_expeditions WHERE partner_id = ? AND status = 'running'")
      .get(partnerId);
    return row ? rowToExpedition(row) : null;
  }

  function getFragments() {
    const row = db
      .query("SELECT quantity FROM novadesk_pet_inventory WHERE item_id = 'fragments'")
      .get();
    return row ? row.quantity : 0;
  }

  function fragmentsEarnedToday(date) {
    try {
      return db.query("SELECT earned FROM novadesk_pet_fragment_daily WHERE date = ?").get(date)?.earned ?? 0;
    } catch {
      return 0;
    }
  }

  function expeditionEggsFoundToday(nowMs) {
    try {
      const { startMs, endMs } = localDayRangeMs(nowMs);
      return (
        db
          .query(
            "SELECT COUNT(*) AS c FROM novadesk_pet_care_events WHERE kind = 'expedition-egg' AND created_at >= ? AND created_at < ?",
          )
          .get(startMs, endMs)?.c ?? 0
      );
    } catch {
      return 0;
    }
  }

  function readCareRow(partnerId) {
    const row = db.query("SELECT * FROM novadesk_pet_care_state WHERE partner_id = ?").get(partnerId);
    if (!row) return null;
    return {
      satiety: row.satiety,
      mood: row.mood,
      energy: row.energy,
      hygiene: row.hygiene,
      bond: row.bond,
    };
  }

  function writeCareRow(partnerId, patch) {
    const row = readCareRow(partnerId) ?? { satiety: 72, mood: 70, energy: 80, hygiene: 75, bond: 0 };
    const z = 0;
    db.query(
      `INSERT INTO novadesk_pet_care_state (
         partner_id, satiety, mood, energy, hygiene, bond,
         cooldown_snack, cooldown_play, cooldown_clean, cooldown_rest, cooldown_pet_egg, cooldown_pet,
         snack_burst_used, play_burst_used, last_decay_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(partner_id) DO UPDATE SET
         satiety = excluded.satiety, mood = excluded.mood, energy = excluded.energy,
         hygiene = excluded.hygiene, bond = excluded.bond`,
    ).run(
      partnerId,
      patch.satiety ?? row.satiety,
      patch.mood ?? row.mood,
      patch.energy ?? row.energy,
      patch.hygiene ?? row.hygiene,
      patch.bond ?? row.bond,
      patch.cooldownSnack ?? z, patch.cooldownPlay ?? z, patch.cooldownClean ?? z,
      patch.cooldownRest ?? z, patch.cooldownPetEgg ?? z, patch.cooldownPet ?? z,
      patch.snackBurstUsed ?? z, patch.playBurstUsed ?? z,
      patch.lastDecayAt ?? Date.now(), patch.updatedAt ?? Date.now(),
    );
  }

  // 定向进化（羁绊锁定）：亲密 ≥ 50 且状态良好时，花 25 碎片锁定分支；
  // 锁定后下次试炼必定获胜并走此分支，进化成功后扣 25 亲密。
  const BOND_LOCK_MIN = 50;
  const BOND_LOCK_COST = 25;
  const BOND_LOCK_FRAGMENTS = 25;
  const txBondLock = db.transaction((partnerId, targetId) => {
    const nowMs = Date.now();
    const rawRow = readCareRow(partnerId);
    if (!rawRow) return { ok: false, reason: "no-care-state", message: "还没有照顾记录，先陪它玩一玩吧。" };
    const care = currentState(partnerId, nowMs);
    if (care.bond < BOND_LOCK_MIN) {
      return {
        ok: false,
        reason: "low-bond",
        message: `亲密度不足 ${BOND_LOCK_MIN}（当前 ${Math.round(care.bond)}），羁绊还不够牵引进化方向。`,
      };
    }
    if (care.mood < 25 || care.satiety < 25 || care.energy < 25 || care.hygiene < 25) {
      return { ok: false, reason: "bad-condition", message: "状态太差（羸弱/闹别扭等）时，它听不进羁绊引导，先照顾好它。" };
    }
    if (getFragments() < BOND_LOCK_FRAGMENTS) {
      return { ok: false, reason: "insufficient-fragments", message: `数据碎片不足，羁绊锁定需要 ${BOND_LOCK_FRAGMENTS} 个。` };
    }
    addFragments(-BOND_LOCK_FRAGMENTS, nowMs);
    insertEvent(partnerId, "system", "bond-lock", `锁定定向进化分支：${targetId}（消耗 ${BOND_LOCK_FRAGMENTS} 碎片，进化成功后扣 ${BOND_LOCK_COST} 亲密）`, nowMs);
    return { ok: true, targetId, bond: care.bond };
  });

  const txBondUnlock = db.transaction((partnerId) => {
    const nowMs = Date.now();
    insertEvent(partnerId, "system", "bond-unlock", "取消定向进化锁定（碎片不退还，亲密度未扣除）", nowMs);
    return { ok: true };
  });

  // 收入受每日上限约束（勋章领奖可通过 bypassCap 跳过日上限）；花掉（delta < 0）不受影响。返回实际到手的数量。
  function addFragments(delta, nowMs = Date.now(), { bypassCap = false } = {}) {
    db.query(
      "INSERT INTO novadesk_pet_inventory (item_id, kind, quantity, equipped) VALUES ('fragments', 'currency', 0, 0) ON CONFLICT(item_id) DO NOTHING",
    ).run();
    let granted = delta;
    if (delta > 0 && !bypassCap) {
      const date = localDateString(nowMs);
      const remaining = Math.max(0, DAILY_FRAGMENT_CAP - fragmentsEarnedToday(date));
      granted = Math.min(delta, remaining);
      if (granted <= 0) return 0;
      db.query(
        "INSERT INTO novadesk_pet_fragment_daily (date, earned) VALUES (?, ?) ON CONFLICT(date) DO UPDATE SET earned = earned + excluded.earned",
      ).run(date, granted);
    }
    db.query("UPDATE novadesk_pet_inventory SET quantity = quantity + ? WHERE item_id = 'fragments'").run(granted);
    return granted;
  }

  function countEvolutions() {
    if (!tableExists("partners")) return 0;
    const row = db
      .query("SELECT COUNT(*) AS c FROM partners WHERE current_node_id NOT LIKE '0-%'")
      .get();
    return row.c;
  }

  function collectAchievementMetrics() {
    const counts = db
      .query(
        `SELECT
           COALESCE(SUM(CASE WHEN kind = 'care' THEN 1 ELSE 0 END), 0) AS total,
           COALESCE(SUM(CASE WHEN kind = 'care' AND action = 'clean' THEN 1 ELSE 0 END), 0) AS clean,
           COALESCE(SUM(CASE WHEN kind = 'expedition' THEN 1 ELSE 0 END), 0) AS expedition,
           COALESCE(SUM(CASE WHEN kind = 'system' AND action = 'bond-lock' THEN 1 ELSE 0 END), 0) AS bondLocks
         FROM novadesk_pet_care_events`,
      )
      .get();
    const decorationsUnlocked =
      db.query("SELECT COUNT(*) AS c FROM novadesk_pet_inventory WHERE kind = 'decoration'").get()?.c ?? 0;
    const maxBond =
      db.query("SELECT COALESCE(MAX(bond), 0) AS m FROM novadesk_pet_care_state").get()?.m ?? 0;

    let totalTokens = 0;
    if (tableExists("usage_receipts")) {
      totalTokens = Math.max(
        totalTokens,
        db.query("SELECT COALESCE(SUM(token_delta), 0) AS t FROM usage_receipts").get()?.t ?? 0,
      );
    }
    if (tableExists("trainer_state")) {
      totalTokens = Math.max(
        totalTokens,
        db.query("SELECT total_tokens AS t FROM trainer_state WHERE trainer_id = 1").get()?.t ?? 0,
      );
    }

    const visitedIds = new Set();
    if (tableExists("partners")) {
      for (const row of db.query("SELECT DISTINCT current_node_id AS id FROM partners WHERE current_node_id IS NOT NULL").all()) {
        visitedIds.add(row.id);
      }
    }
    if (tableExists("partner_events")) {
      for (const row of db.query("SELECT DISTINCT current_node_id AS id FROM partner_events WHERE current_node_id IS NOT NULL").all()) {
        visitedIds.add(row.id);
      }
    }
    let dexVisited = 0;
    let maxStage = 0;
    for (const id of visitedIds) {
      if (!String(id).startsWith("0-")) dexVisited += 1;
      const stage = parseInt(String(id).split("-")[0], 10);
      if (Number.isInteger(stage) && stage > maxStage) maxStage = stage;
    }

    return {
      careEventCount: {
        total: counts.total,
        clean: counts.clean,
        expedition: counts.expedition,
      },
      fragments: getFragments(),
      evolutionCount: countEvolutions(),
      totalTokens,
      dexVisited,
      maxStage,
      maxBond,
      decorationsUnlocked,
      bondLocks: counts.bondLocks ?? 0,
    };
  }

  function unlockAchievements(nowMs) {
    const unlocked = evaluateAchievements(collectAchievementMetrics());
    const newly = [];
    for (const id of unlocked) {
      const result = db
        .query("INSERT OR IGNORE INTO novadesk_pet_achievements (achievement_id, unlocked_at) VALUES (?, ?)")
        .run(id, nowMs);
      if (result.changes > 0) {
        newly.push(id);
        insertEvent("global", "achievement", id, null, nowMs);
      }
    }
    return newly;
  }

  function listAchievements() {
    return db
      .query("SELECT achievement_id FROM novadesk_pet_achievements ORDER BY unlocked_at, achievement_id")
      .all()
      .map((row) => row.achievement_id);
  }

  function listClaimedAchievements() {
    return db
      .query("SELECT DISTINCT action AS id FROM novadesk_pet_care_events WHERE kind = 'achievement-claim' AND action IS NOT NULL")
      .all()
      .map((row) => row.id);
  }

  function readPetName(partnerId) {
    const row = db
      .query("SELECT name FROM novadesk_pet_names WHERE partner_id = ?")
      .get(partnerId);
    return row ? row.name : null;
  }

  function writePetName(partnerId, name, nowMs) {
    db.query(
      `INSERT INTO novadesk_pet_names (partner_id, name, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(partner_id) DO UPDATE SET name = excluded.name, updated_at = excluded.updated_at`,
    ).run(partnerId, name, nowMs);
  }

  function countFedRequestsToday(partnerId, startMs, endMs) {
    if (!tableExists("usage_receipts")) return 0;
    // usage_receipts.created_at is a UTC ISO string; bracket the local day by
    // instant so the count matches the local calendar date.
    const row = db
      .query(
        "SELECT COUNT(*) AS c FROM usage_receipts WHERE partner_id = ? AND created_at >= ? AND created_at < ?",
      )
      .get(partnerId, new Date(startMs).toISOString(), new Date(endMs).toISOString());
    return row.c;
  }

  function computeDailyGoals(partnerId, nowMs) {
    const date = localDateString(nowMs);
    const { startMs, endMs } = localDayRangeMs(nowMs);
    const careEventsToday = db
      .query(
        "SELECT COUNT(*) AS c FROM novadesk_pet_care_events WHERE partner_id = ? AND kind = 'care' AND created_at >= ? AND created_at < ?",
      )
      .get(partnerId, startMs, endMs).c;
    const expeditionClaimsToday = db
      .query(
        "SELECT COUNT(*) AS c FROM novadesk_pet_care_events WHERE partner_id = ? AND kind = 'expedition' AND created_at >= ? AND created_at < ?",
      )
      .get(partnerId, startMs, endMs).c;
    const fedRequestsToday = countFedRequestsToday(partnerId, startMs, endMs);
    return evaluateDailyGoals({ careEventsToday, fedRequestsToday, expeditionClaimsToday }).map((goal) => {
      const stored = db
        .query("SELECT reward_claimed FROM novadesk_pet_daily WHERE date = ? AND goal_id = ?")
        .get(date, goal.id);
      return { ...goal, rewardClaimed: stored?.reward_claimed === 1 };
    });
  }

  // Recomputes today's goals and grants each done goal's reward at most once.
  function sweepDailyGoals(partnerId, nowMs) {
    const date = localDateString(nowMs);
    const goals = computeDailyGoals(partnerId, nowMs);
    return goals.map((goal) => {
      db.query(
        `INSERT INTO novadesk_pet_daily (date, goal_id, progress, done, reward_claimed, claimed_at)
         VALUES (?, ?, ?, ?, 0, NULL)
         ON CONFLICT(date, goal_id) DO UPDATE SET progress = excluded.progress, done = excluded.done`,
      ).run(date, goal.id, goal.progress, goal.done ? 1 : 0);
      let rewardClaimed = goal.rewardClaimed;
      if (goal.done && !rewardClaimed) {
        const reward = DAILY_GOAL_REWARDS[goal.id] ?? 0;
        if (reward > 0) addFragments(reward, nowMs);
        db.query(
          "UPDATE novadesk_pet_daily SET reward_claimed = 1, claimed_at = ? WHERE date = ? AND goal_id = ?",
        ).run(nowMs, date, goal.id);
        insertEvent(partnerId, "daily", goal.id, null, nowMs);
        rewardClaimed = true;
      }
      return { ...goal, rewardClaimed };
    });
  }

  function assertReadable() {
    if (closed) throw new Error("care store is closed");
  }

  const txPerformAction = db.transaction((partnerId, action, nowMs, context) => {
    const state = currentState(partnerId, nowMs);
    const placed = getPlacedGearSet();
    const playBondBonus =
      action === "play" && placed.has("gravity-chamber")
        ? DIGIVICE_GEAR["gravity-chamber"].passivePlayBondBonus
        : 0;
    const result = applyCareAction(state, action, nowMs, { ...(context ?? {}), playBondBonus });
    if (!result.ok) return { ok: false, reason: result.reason, message: result.message };
    writeCareState(result.state);
    insertEvent(partnerId, "care", action, result.message, nowMs);
    sweepDailyGoals(partnerId, nowMs);
    const achievements = unlockAchievements(nowMs);
    return { ok: true, message: result.message, state: result.state, achievements };
  });

  const txResetCareUses = db.transaction((partnerId, nowMs) => {
    const state = currentState(partnerId, nowMs);
    const hasUses = (state.burstUses?.snack ?? 0) > 0 || (state.burstUses?.play ?? 0) > 0;
    const hasCooldown =
      (state.cooldowns.snack ?? 0) > nowMs ||
      (state.cooldowns.play ?? 0) > nowMs ||
      (state.cooldowns.clean ?? 0) > nowMs ||
      (state.cooldowns.rest ?? 0) > nowMs;
    if (!hasUses && !hasCooldown) {
      return { ok: false, reason: "nothing-to-reset", message: "现在没有需要重置的照顾次数。" };
    }
    if (getFragments() < RESET_CARE_USES_COST) {
      return { ok: false, reason: "insufficient-fragments", message: "数据碎片不足，需要 2 个。" };
    }
    addFragments(-RESET_CARE_USES_COST, nowMs);
    const next = {
      ...state,
      cooldowns: { ...state.cooldowns, snack: 0, play: 0, clean: 0, rest: 0 },
      burstUses: { ...state.burstUses, snack: 0, play: 0 },
      updatedAt: nowMs,
    };
    writeCareState(next);
    const message = `消耗 ${RESET_CARE_USES_COST} 个数据碎片，点心、玩耍、清洁和休息的可用次数与冷却已重置。`;
    insertEvent(partnerId, "system", "reset-care-uses", message, nowMs);
    return {
      ok: true,
      message,
      state: next,
      cost: RESET_CARE_USES_COST,
      fragments: getFragments(),
    };
  });

  const txResetCareStats = db.transaction((partnerId, nowMs) => {
    if (runningExpedition(partnerId)) {
      return { ok: false, reason: "expedition-running", message: "伙伴正在探险，回来后再照顾它。" };
    }
    const state = currentState(partnerId, nowMs);
    const full = CARE_LIMITS.max;
    // Match the whole-number meters shown on the dashboard.
    const stats = [state.satiety, state.mood, state.energy, state.hygiene];
    if (stats.every((value) => Math.round(value) === full)) {
      return { ok: false, reason: "nothing-to-reset", message: "四项状态已满，无需重置。" };
    }
    if (getFragments() < RESET_CARE_STATS_COST) {
      return { ok: false, reason: "insufficient-fragments", message: `数据碎片不足，需要 ${RESET_CARE_STATS_COST} 个。` };
    }
    const next = { ...state, satiety: full, mood: full, energy: full, hygiene: full };
    addFragments(-RESET_CARE_STATS_COST, nowMs);
    writeCareState(next);
    const message = `消耗 ${RESET_CARE_STATS_COST} 个数据碎片，饱食、心情、精力和清洁已补满。`;
    insertEvent(partnerId, "system", "reset-care-stats", message, nowMs);
    return { ok: true, message };
  });

  const txStartExpedition = db.transaction((partnerId, kind, nowMs) => {
    const state = currentState(partnerId, nowMs);
    const placed = getPlacedGearSet();
    const energyDiscount = placed.has("brick-stand")
      ? DIGIVICE_GEAR["brick-stand"].passiveExpeditionEnergyDiscount
      : 0;
    const result = ruleStartExpedition({
      careState: state,
      activeExpedition: runningExpedition(partnerId),
      kind,
      nowMs,
      energyDiscount,
    });
    if (!result.ok) return { ok: false, reason: result.reason, message: result.message };
    writeCareState(result.careState);
    const expedition = result.expedition;
    db.query(
      `INSERT INTO novadesk_pet_expeditions (expedition_id, partner_id, kind, status, started_at, ends_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(
      expedition.expeditionId,
      expedition.partnerId,
      expedition.kind,
      expedition.status,
      expedition.startedAt,
      expedition.endsAt,
    );
    insertEvent(partnerId, "expedition-start", kind, null, nowMs);
    return { ok: true, expedition, state: result.careState };
  });

  function rowToBuff(row) {
    return {
      id: row.buff_id,
      label: row.label,
      tone: "buff",
      xpMultiplier: row.xp_multiplier ?? 1,
      expeditionBonus: row.expedition_bonus ?? 0,
      tip: row.tip ?? "",
      grantedAt: row.granted_at,
      expiresAt: row.expires_at,
    };
  }

  function getActiveBuffs(partnerId, nowMs) {
    return db
      .query("SELECT * FROM novadesk_pet_buffs WHERE partner_id = ? AND expires_at > ? ORDER BY granted_at DESC")
      .all(partnerId, nowMs)
      .map(rowToBuff);
  }

  function grantBuff(partnerId, buff, nowMs) {
    if (!buff?.id) return;
    db.query(
      `INSERT INTO novadesk_pet_buffs (partner_id, buff_id, label, xp_multiplier, expedition_bonus, tip, granted_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(partner_id, buff_id) DO UPDATE SET
         label = excluded.label,
         xp_multiplier = excluded.xp_multiplier,
         expedition_bonus = excluded.expedition_bonus,
         tip = excluded.tip,
         granted_at = excluded.granted_at,
         expires_at = excluded.expires_at`,
    ).run(
      partnerId,
      buff.id,
      buff.label ?? buff.id,
      Number(buff.xpMultiplier ?? 1),
      Number(buff.expeditionBonus ?? 0),
      buff.tip ?? "",
      buff.grantedAt ?? nowMs,
      buff.expiresAt,
    );
  }

  function consumeBuff(partnerId, buffId) {
    db.query("DELETE FROM novadesk_pet_buffs WHERE partner_id = ? AND buff_id = ?").run(partnerId, buffId);
  }

  function rowToExpeditionLog(row) {
    return {
      expeditionId: row.expedition_id,
      partnerId: row.partner_id,
      kind: row.kind,
      zoneName: row.zone_name,
      affinityKind: row.affinity_kind,
      affinityLabel: row.affinity_label,
      encounterId: row.encounter_id,
      encounterTitle: row.encounter_title,
      encounterRarity: row.encounter_rarity,
      wildNodeId: row.wild_node_id,
      wildNameEn: row.wild_name_en,
      wildAttribute: row.wild_attribute,
      wildSpriteDir: row.wild_sprite_dir,
      buffId: row.buff_id,
      buffLabel: row.buff_label,
      fragments: row.fragments,
      bond: row.bond,
      note: row.note,
      claimedAt: row.claimed_at,
    };
  }

  function getRecentExpeditionLogs(partnerId, limit = 6) {
    return db
      .query(
        "SELECT * FROM novadesk_pet_expedition_logs WHERE partner_id = ? ORDER BY claimed_at DESC LIMIT ?",
      )
      .all(partnerId, limit)
      .map(rowToExpeditionLog);
  }

  const txClaimExpedition = db.transaction((expeditionId, nowMs, partnerContext = null) => {
    const row = db
      .query("SELECT * FROM novadesk_pet_expeditions WHERE expedition_id = ?")
      .get(expeditionId);
    const expedition = row ? rowToExpedition(row) : null;
    const state = expedition ? currentState(expedition.partnerId, nowMs) : null;
    const activeBuffs = expedition ? getActiveBuffs(expedition.partnerId, nowMs) : [];
    const placed = getPlacedGearSet();
    const encounterRateBonus = placed.has("digi-monument")
      ? DIGIVICE_GEAR["digi-monument"].passiveEncounterRateBonus
      : 0;
    const ctx = partnerContext
      ? {
          ...partnerContext,
          activeBuffs,
          encounterRateBonus,
          eggsFoundToday: expeditionEggsFoundToday(nowMs),
        }
      : null;
    const result = ruleClaimExpedition({ expedition, nowMs, random: Math.random, careState: state, partnerContext: ctx });
    if (!result.ok) return { ok: false, reason: result.reason };
    const deltas = result.reward.statDeltas ?? {};
    const clampStat = (v) => Math.max(0, Math.min(100, v));
    const nextState = {
      ...state,
      satiety: clampStat(state.satiety + Number(deltas.satiety ?? 0)),
      mood: clampStat(state.mood + Number(deltas.mood ?? 0)),
      energy: clampStat(state.energy + Number(deltas.energy ?? 0)),
      hygiene: clampStat(state.hygiene + Number(deltas.hygiene ?? 0)),
      bond: clampStat(state.bond + result.reward.bond),
      updatedAt: nowMs,
    };
    writeCareState(nextState);
    if (result.reward.consumedBuffId) {
      consumeBuff(expedition.partnerId, result.reward.consumedBuffId);
    }
    if (result.reward.buff) {
      grantBuff(expedition.partnerId, result.reward.buff, nowMs);
    }
    const eggPartnerIds = [];
    if (result.reward.foundEgg) {
      const eggCount = Math.max(1, Number(result.reward.eggCount) || 1);
      const eventNote = result.reward.doubleEgg
        ? "探险归途幸运抱回了一颗双黄神秘数码蛋（+2 蛋）"
        : "探险归途抱回了一颗神秘数码蛋";
      insertEvent(expedition.partnerId, "expedition-egg", expedition.kind, eventNote, nowMs);
      if (tableExists("partners")) {
        const baseGen = db.query("SELECT COALESCE(MAX(generation), 0) AS g FROM partners").get()?.g ?? 0;
        const nowIso = new Date(nowMs).toISOString();
        for (let idx = 0; idx < eggCount; idx += 1) {
          const nextGen = baseGen + 1 + idx;
          const eggPartnerId = `egg-exp-${nextGen}-${randomUUID().slice(0, 8)}`;
          eggPartnerIds.push(eggPartnerId);
          db.query(
            `INSERT INTO partners (partner_id, generation, current_node_id, gauge, is_terminal, created_at, retired_at)
             VALUES (?, ?, '0-001', 0, 0, ?, ?)`,
          ).run(eggPartnerId, nextGen, nowIso, nowIso);
          if (tableExists("partner_events")) {
            db.query(
              `INSERT INTO partner_events (event_id, partner_id, kind, current_node_id, gauge, is_terminal, token_delta, receipt_key, created_at)
               VALUES (?, ?, 'expedition_egg', '0-001', 0, 0, NULL, NULL, ?)`,
            ).run(`event-exp-egg-${eggPartnerId}`, eggPartnerId, nowIso);
          }
        }
      }
    }
    // 每日上限：到手多少就记多少，界面和流水都按实发算
    const granted = addFragments(result.reward.fragments, nowMs);
    const reward = {
      ...result.reward,
      fragments: granted,
      capped: granted < result.reward.fragments,
      ...(eggPartnerIds.length > 0 ? { eggPartnerId: eggPartnerIds[0], eggPartnerIds } : {}),
    };
    db.query(
      "UPDATE novadesk_pet_expeditions SET status = 'claimed', claimed_at = ?, fragments = ?, bond = ?, note = ? WHERE expedition_id = ?",
    ).run(nowMs, reward.fragments, reward.bond, reward.note, expeditionId);
    db.query(
      `INSERT OR REPLACE INTO novadesk_pet_expedition_logs (
         expedition_id, partner_id, kind, zone_name, affinity_kind, affinity_label,
         encounter_id, encounter_title, encounter_rarity,
         wild_node_id, wild_name_en, wild_attribute, wild_sprite_dir,
         buff_id, buff_label, fragments, bond, note, claimed_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      expeditionId,
      expedition.partnerId,
      expedition.kind,
      reward.zone?.name ?? null,
      reward.affinity?.kind ?? null,
      reward.affinity?.label ?? null,
      reward.encounter?.id ?? null,
      reward.encounter?.title ?? null,
      reward.encounter?.rarity ?? null,
      reward.encounter?.wild?.nodeId ?? null,
      reward.encounter?.wild?.nameEn ?? null,
      reward.encounter?.wild?.attribute ?? null,
      reward.encounter?.wild?.spriteDir ?? null,
      reward.buff?.id ?? null,
      reward.buff?.label ?? null,
      reward.fragments,
      reward.bond,
      reward.note,
      nowMs,
    );
    insertEvent(expedition.partnerId, "expedition", expedition.kind, reward.note, nowMs);
    sweepDailyGoals(expedition.partnerId, nowMs);
    const achievements = unlockAchievements(nowMs);
    return { ok: true, expeditionId, reward, achievements };
  });

  const txClaimAchievementReward = db.transaction((achievementId, nowMs) => {
    const def = achievementById(achievementId);
    if (!def) {
      return { ok: false, reason: "unknown-achievement", message: "不认识这个勋章。" };
    }
    const stored = db
      .query("SELECT 1 FROM novadesk_pet_achievements WHERE achievement_id = ? LIMIT 1")
      .get(achievementId);
    if (!stored) {
      const prog = evaluateAchievementProgress(collectAchievementMetrics()).find((item) => item.id === achievementId);
      if (!prog?.unlocked) {
        return { ok: false, reason: "not-unlocked", message: "这个勋章还没达成条件。" };
      }
      db.query("INSERT OR IGNORE INTO novadesk_pet_achievements (achievement_id, unlocked_at) VALUES (?, ?)").run(
        achievementId,
        nowMs,
      );
      insertEvent("global", "achievement", achievementId, null, nowMs);
    }
    const alreadyClaimed = db
      .query("SELECT 1 FROM novadesk_pet_care_events WHERE kind = 'achievement-claim' AND action = ? LIMIT 1")
      .get(achievementId);
    if (alreadyClaimed) {
      return { ok: false, reason: "already-claimed", message: "这枚勋章的奖励已经领过了。" };
    }
    addFragments(def.reward, nowMs, { bypassCap: true });
    insertEvent("global", "achievement-claim", achievementId, `领取勋章「${def.title}」+${def.reward} 碎片`, nowMs);
    return {
      ok: true,
      achievementId,
      title: def.title,
      reward: def.reward,
      fragments: getFragments(),
      message: `领取勋章「${def.title}」奖励：+${def.reward} 碎片！`,
    };
  });

  const txEquipDecoration = db.transaction((decorationId, nowMs) => {
    const def = DECORATIONS[decorationId];
    if (!def) return { ok: false, reason: "unknown-decoration" };
    const owned = db
      .query("SELECT item_id FROM novadesk_pet_inventory WHERE item_id = ? AND kind = 'decoration'")
      .get(decorationId);
    if (!owned) {
      const fragments = getFragments();
      if (fragments < def.price) return { ok: false, reason: "insufficient-fragments" };
      addFragments(-def.price);
      db.query(
        "INSERT INTO novadesk_pet_inventory (item_id, kind, quantity, equipped) VALUES (?, 'decoration', 1, 0)",
      ).run(decorationId);
      insertEvent("global", "decoration", decorationId, null, nowMs);
    }
    db.query("UPDATE novadesk_pet_inventory SET equipped = 0 WHERE kind = 'decoration'").run();
    db.query("UPDATE novadesk_pet_inventory SET equipped = 1 WHERE item_id = ?").run(decorationId);
    const achievements = unlockAchievements(nowMs);
    return { ok: true, equippedTheme: decorationId, fragments: getFragments(), achievements };
  });

  const txToggleGear = db.transaction((gearId, nowMs) => {
    const def = DIGIVICE_GEAR[gearId];
    if (!def) return { ok: false, reason: "unknown-gear", message: "不认识这件暴龙机设施。" };
    const existing = db
      .query("SELECT item_id, equipped FROM novadesk_pet_inventory WHERE item_id = ? AND kind = 'gear'")
      .get(gearId);
    let purchased = false;
    let placed = false;
    if (!existing) {
      if (getFragments() < def.price) {
        return { ok: false, reason: "insufficient-fragments", message: `数据碎片不足，「${def.name}」需要 ${def.price} 个碎片。` };
      }
      addFragments(-def.price, nowMs);
      db.query("INSERT INTO novadesk_pet_inventory (item_id, kind, quantity, equipped) VALUES (?, 'gear', 1, 1)").run(gearId);
      purchased = true;
      placed = true;
      insertEvent("global", "gear-buy", gearId, `购买并摆放暴龙机设施「${def.name}」（-${def.price} 碎片）`, nowMs);
    } else {
      placed = existing.equipped ? false : true;
      db.query("UPDATE novadesk_pet_inventory SET equipped = ? WHERE item_id = ? AND kind = 'gear'").run(placed ? 1 : 0, gearId);
    }
    const message = purchased
      ? `已解锁并摆出「${def.name}」！`
      : placed
        ? `已在栖息地摆出「${def.name}」。`
        : `已将「${def.name}」收进仓库。`;
    return {
      ok: true,
      gearId,
      owned: true,
      placed,
      purchased,
      fragments: getFragments(),
      message,
    };
  });

  const txInteractGear = db.transaction((partnerId, gearId, nowMs, context = {}) => {
    const def = DIGIVICE_GEAR[gearId];
    if (!def) return { ok: false, reason: "unknown-gear", message: "不认识这件暴龙机设施。" };
    const existing = db
      .query("SELECT equipped FROM novadesk_pet_inventory WHERE item_id = ? AND kind = 'gear'")
      .get(gearId);
    if (!existing || existing.equipped !== 1) {
      return { ok: false, reason: "gear-not-placed", message: `请先在收藏页解锁并摆出「${def.name}」。` };
    }
    const activeExp = runningExpedition(partnerId);
    if (activeExp) {
      return { ok: false, reason: "expedition-active", message: "它出门探险了，等回来再使用特训设施吧。" };
    }
    const lastRow = db
      .query("SELECT MAX(created_at) AS last_at FROM novadesk_pet_care_events WHERE partner_id = ? AND kind = 'gear' AND action = ?")
      .get(partnerId, gearId);
    const state = currentState(partnerId, nowMs);
    const result = applyGearInteraction(state, gearId, nowMs, {
      stage: context?.stage ?? 1,
      lastUsedAt: lastRow?.last_at ?? 0,
    });
    if (!result.ok) {
      return { ok: false, reason: result.reason, message: result.message };
    }
    writeCareState(result.state);
    if (result.buff) {
      grantBuff(partnerId, result.buff, nowMs);
    }
    insertEvent(partnerId, "gear", gearId, result.message, nowMs);
    const achievements = unlockAchievements(nowMs);
    return {
      ok: true,
      gearId,
      message: result.message,
      state: result.state,
      buff: result.buff,
      achievements,
    };
  });

  return {
    getCareSnapshot(partnerId, nowMs) {
      assertReadable();
      // Read path only: decay is computed in memory, rewards/achievements are
      // granted by the write paths (actions, expedition claims), not by GET.
      const state = currentState(partnerId, nowMs);
      const activeBuffs = getActiveBuffs(partnerId, nowMs);
      return {
        partnerId,
        petName: readPetName(partnerId),
        state,
        summary: careSummary(state, activeBuffs, nowMs),
        activeBuffs,
        gearCooldowns: getGearCooldowns(partnerId, nowMs),
        activeExpedition: runningExpedition(partnerId),
        recentExpeditions: getRecentExpeditionLogs(partnerId, 6),
        daily: { date: localDateString(nowMs), goals: computeDailyGoals(partnerId, nowMs) },
        achievements: listAchievements(),
      };
    },

    getExpeditionById(expeditionId) {
      assertReadable();
      const row = db
        .query("SELECT * FROM novadesk_pet_expeditions WHERE expedition_id = ?")
        .get(expeditionId);
      return row ? rowToExpedition(row) : null;
    },

    grantBuff(partnerId, buff, nowMs = Date.now()) {
      if (closed) return { ok: false, reason: "closed" };
      grantBuff(partnerId, buff, nowMs);
      return { ok: true };
    },

    lockBondEvolution(partnerId, targetId) {
      if (closed) return { ok: false, reason: "closed" };
      return txBondLock(partnerId, targetId);
    },

    unlockBondEvolution(partnerId) {
      if (closed) return { ok: false, reason: "closed" };
      return txBondUnlock(partnerId);
    },

    getPartnerStatuses(partnerIds, nowMs) {
      assertReadable();
      const careMap = new Map();
      for (const row of db.query("SELECT * FROM novadesk_pet_care_state").all()) {
        careMap.set(row.partner_id, rowToCareState(row));
      }
      const expMap = new Map();
      for (const row of db.query("SELECT * FROM novadesk_pet_expeditions WHERE status = 'running'").all()) {
        expMap.set(row.partner_id, rowToExpedition(row));
      }
      const buffMap = new Map();
      for (const row of db.query("SELECT * FROM novadesk_pet_buffs WHERE expires_at > ? ORDER BY granted_at DESC").all(nowMs)) {
        const list = buffMap.get(row.partner_id) ?? [];
        list.push(rowToBuff(row));
        buffMap.set(row.partner_id, list);
      }
      const placed = getPlacedGearSet();
      const energyRegenMultiplier = placed.has("charge-dock")
        ? DIGIVICE_GEAR["charge-dock"].passiveEnergyRegenMultiplier
        : 1;
      const result = new Map();
      for (const id of partnerIds) {
        if (!id || result.has(id)) continue;
        const stored = careMap.get(id) ?? createDefaultCareState(id, nowMs);
        const state = decayCareState(stored, nowMs, { energyRegenMultiplier });
        const buffs = buffMap.get(id) ?? [];
        result.set(id, {
          state,
          summary: careSummary(state, buffs, nowMs),
          activeBuffs: buffs,
          activeExpedition: expMap.get(id) ?? null,
        });
      }
      return result;
    },

    performAction(partnerId, action, nowMs, context) {
      if (closed) return { ok: false, reason: "closed" };
      return txPerformAction(partnerId, action, nowMs, context);
    },

    resetCareUses(partnerId, nowMs) {
      if (closed) return { ok: false, reason: "closed" };
      return txResetCareUses(partnerId, nowMs);
    },

    resetCareStats(partnerId, nowMs) {
      if (closed) return { ok: false, reason: "closed" };
      return txResetCareStats.immediate(partnerId, nowMs);
    },

    startExpedition(partnerId, kind, nowMs) {
      if (closed) return { ok: false, reason: "closed" };
      return txStartExpedition(partnerId, kind, nowMs);
    },

    claimExpedition(expeditionId, nowMs, partnerContext = null) {
      if (closed) return { ok: false, reason: "closed" };
      return txClaimExpedition(expeditionId, nowMs, partnerContext);
    },

    equipDecoration(decorationId) {
      if (closed) return { ok: false, reason: "closed" };
      return txEquipDecoration(decorationId, Date.now());
    },

    toggleGear(gearId, nowMs = Date.now()) {
      if (closed) return { ok: false, reason: "closed" };
      return txToggleGear(gearId, nowMs);
    },

    interactGear(partnerId, gearId, nowMs = Date.now(), context = {}) {
      if (closed) return { ok: false, reason: "closed" };
      return txInteractGear(partnerId, gearId, nowMs, context);
    },

    claimAchievementReward(achievementId, nowMs = Date.now()) {
      if (closed) return { ok: false, reason: "closed" };
      return txClaimAchievementReward(achievementId, nowMs);
    },

    getSetting(key, fallback = null) {
      assertReadable();
      const row = db.query("SELECT value FROM novadesk_pet_settings WHERE key = ?").get(String(key));
      return row ? row.value : fallback;
    },

    setSetting(key, value) {
      if (closed) return { ok: false, reason: "closed" };
      db.query(
        "INSERT INTO novadesk_pet_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      ).run(String(key), String(value));
      return { ok: true };
    },

    getPetName(partnerId) {
      assertReadable();
      return readPetName(partnerId);
    },

    renamePet(partnerId, name, nowMs) {
      if (closed) return { ok: false, reason: "closed" };
      const clean = String(name ?? "").trim().replace(/\s+/g, " ");
      if (clean.length < 1 || clean.length > 20) return { ok: false, reason: "invalid-name" };
      const run = db.transaction(() => {
        writePetName(partnerId, clean, nowMs);
        insertEvent(partnerId, "system", "rename", `给它取名为「${clean}」`, nowMs);
      });
      run();
      return { ok: true, name: clean };
    },

    getCollection() {
      assertReadable();
      const decorations = db
        .query("SELECT item_id, equipped FROM novadesk_pet_inventory WHERE kind = 'decoration' ORDER BY item_id")
        .all();
      const equipped = decorations.find((row) => row.equipped === 1);
      const today = localDateString(Date.now());
      const stored = new Set(listAchievements());
      const claimed = new Set(listClaimedAchievements());
      const achievementList = evaluateAchievementProgress(collectAchievementMetrics()).map((item) => ({
        ...item,
        unlocked: stored.has(item.id) || item.unlocked,
        claimed: claimed.has(item.id),
      }));
      const achievements = achievementList.filter((item) => item.unlocked).map((item) => item.id);
      const unclaimedAchievements = achievementList.filter((item) => item.unlocked && !item.claimed).length;
      return {
        fragments: getFragments(),
        unlocked: decorations.map((row) => row.item_id),
        equippedTheme: equipped ? equipped.item_id : null,
        gear: getGearCatalog(),
        achievements,
        achievementList,
        achievementTotal: ACHIEVEMENT_CATALOG.length,
        unclaimedAchievements,
        earnedToday: fragmentsEarnedToday(today),
        dailyCap: DAILY_FRAGMENT_CAP,
      };
    },

    close() {
      if (closed) return;
      closed = true;
      db.close();
    },
  };
}
