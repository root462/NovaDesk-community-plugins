// novadesk-digital-pet · engine adapter
//
// The upstream @jcendal/opencode-digital-pet 0.18.0 bundle (external dependency,
// Apache-2.0) exports an OpenCode plugin factory `plugin(input, options)` that
// returns server hooks. We drive that engine from novadesk's gateway middleware:
//
//   - a fake `input.client` whose tui.showToast logs to the plugin log channel
//     and whose session.messages never returns anything (we never emit
//     "session.idle" events);
//   - usage is fed by synthesizing the OpenCode "message.updated" event shape
//     the engine already knows how to parse;
//   - commands (spawn/freeze/unfreeze/set) go through the engine's
//     "command.execute.before" hook, the same path OpenCode's TUI uses.
//
// Everything below this comment is adapter code; all game logic, SQLite schema
// and migrations are the upstream engine. Local new species and evolution
// routes ("攘外" external catalog overlay) are merged declaratively via
// ./pet.catalog.mjs at runtime, never by patching upstream files.

import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Database } from "bun:sqlite";
import { createOpenCodePetPlugin, DIGIMON_DATA } from "./pet.engine.mjs";
import { DIFFICULTY_KNOWN } from "./pet.care-store.mjs";
import { createDefaultCareState, decayCareState, evaluatePetStatuses } from "./pet.care-rules.mjs";

export { DIGIMON_DATA };

const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.min(Math.round(n), Number.MAX_SAFE_INTEGER) : 0;
};

export function userDataDir() {
  if (process.platform === "win32") {
    const appData = process.env.APPDATA || join(homedir(), "AppData", "Roaming");
    return join(appData, "novadesk-digital-pet");
  }
  return join(homedir(), ".config", "novadesk-digital-pet");
}

export function legacyDatabasePath() {
  const here = dirname(fileURLToPath(import.meta.url)); // .../lib
  return join(dirname(here), "data", "pet.db");
}

// 进化槽：引擎自己从 %APPDATA%\opencode-digital-pet.json（非 Windows 为
// ~/.config/opencode-digital-pet.json）读 stageThresholds，没配就用默认值。
// 页面和 CLI 的进度条必须用同一份数字，否则显示会和真实阈值对不上。
const DEFAULT_STAGE_THRESHOLDS = [5e6, 1e7, 2e7, 4e7, 75e6, 125e6, 2e8, 3e8];
const STAGE_THRESHOLD_KEYS = ["egg", "babyI", "babyII", "child", "adult", "perfect", "ultimate", "superUltimate"];

export function stageThresholds() {
  const dir = process.platform === "win32"
    ? process.env.APPDATA || join(homedir(), "AppData", "Roaming")
    : join(homedir(), ".config");
  for (const name of ["opencode-digital-pet.json", "opencode-vpet.json"]) {
    try {
      const parsed = JSON.parse(readFileSync(join(dir, name), "utf8"));
      const values = STAGE_THRESHOLD_KEYS.map((key) => Number(parsed?.stageThresholds?.[key]));
      if (values.every((value) => Number.isFinite(value) && value > 0)) return values;
    } catch {
      // missing or malformed: fall through to the engine defaults
    }
  }
  return [...DEFAULT_STAGE_THRESHOLDS];
}

export function defaultDatabasePath() {
  // Personal progress lives outside the plugin package, so updating the game
  // code never touches the save. dbPath remains an explicit override.
  return join(userDataDir(), "pet.db");
}

export function migrateLegacyDatabase(target = defaultDatabasePath()) {
  if (existsSync(target)) return false;
  const legacy = legacyDatabasePath();
  if (!existsSync(legacy)) return false;
  mkdirSync(dirname(target), { recursive: true });
  const src = new Database(legacy, { readonly: true });
  try {
    src.exec(`VACUUM INTO ${JSON.stringify(target)}`);
  } finally {
    src.close();
  }
  const legacyWatcher = join(dirname(legacy), "watcher-state.json");
  const targetWatcher = join(dirname(target), "watcher-state.json");
  if (existsSync(legacyWatcher) && !existsSync(targetWatcher)) copyFileSync(legacyWatcher, targetWatcher);
  return true;
}

// name lookup for status output (raw catalog data, engine-shaped)
export function nodeById(id) {
  if (typeof id !== "string") return undefined;
  return DIGIMON_DATA.find((entry) => entry.id === id);
}

export function createPetAdapter({ databasePath, dbPath, notifyGate } = {}) {
  const explicit = (typeof databasePath === "string" && databasePath.trim())
    || (typeof dbPath === "string" && dbPath.trim());
  const raw = explicit
    ? (typeof databasePath === "string" && databasePath.trim() ? databasePath.trim() : dbPath.trim())
    : defaultDatabasePath();
  const db = raw;
  mkdirSync(dirname(db), { recursive: true });
  if (!explicit) migrateLegacyDatabase(db);

  const toasts = [];
  const gate = typeof notifyGate === "function" ? notifyGate : () => true;

  const fakeClient = {
    tui: {
      // OpenCode's toast channel; novadesk has none for gateway middleware, so
      // the toast text is mirrored to the plugin log instead.
      showToast: async (payload) => {
        if (gate()) {
          const source = payload && typeof payload.body === "object" && payload.body !== null ? payload.body : payload;
          toasts.push(source);
          try {
            const title = typeof source?.title === "string" ? source.title : "";
            const message = typeof source?.message === "string" ? source.message : typeof source?.body === "string" ? source.body : "";
            const line = `[novadesk-digital-pet] ${[title, message].filter(Boolean).join(" — ")}`.trim();
            if (line.length > "[novadesk-digital-pet] ".length) console.log(line);
          } catch {}
        }
        return { data: true };
      },
    },
    session: {
      // never reached: we never emit session.idle events
      messages: async () => ({ data: [] }),
    },
  };

  const ready = createOpenCodePetPlugin({ client: fakeClient }, { databasePath: db }).then((hooks) => {
    if (typeof hooks?.event !== "function" || typeof hooks?.["command.execute.before"] !== "function") {
      throw new Error("upstream engine returned unexpected hooks");
    }
    return hooks;
  });
  // the engine's migrations run before this resolves; make sure the singleton
  // control row exists so feeds are not rejected on a save that lost it
  ready.then(() => ensureControlState()).catch(() => {});

  // read-only mirror connection for receipt lookups (the engine keeps its
  // own read-write handle; WAL makes concurrent readers safe)
  let roDb = null;
  // 养成难度：经验槽 ×mult ⇒ 实际喂给引擎的 token 除以 mult。
  // 只影响经验槽；喂完之后把 receipt / event / trainer 统计改回真实用量，
  // 免得上限放大 100 倍之后「累计已喂」变成假数。
  function difficultyMultiplier() {
    try {
      if (!roDb) {
        if (!existsSync(db)) return 1;
        roDb = new Database(db, { readonly: true });
        roDb.run("PRAGMA busy_timeout = 5000");
      }
      const row = roDb.query("SELECT value FROM novadesk_pet_settings WHERE key = 'difficulty'").get();
      // 只认代码里真实存在的档位（六档 + 三级菜单的「作弊」×0.01）；别的值按
      // 普通处理，免得菜单显示「普通 ×1」而实际还在按别的倍数喂
      const known = DIFFICULTY_KNOWN.find((l) => l.value === String(row?.value));
      return known ? Number(known.value) : 1;
    } catch {
      return 1;
    }
  }

  function careXpMultiplier() {
    try {
      if (!roDb) {
        if (!existsSync(db)) return 1;
        roDb = new Database(db, { readonly: true });
        roDb.run("PRAGMA busy_timeout = 5000");
      }
      const partner = roDb
        .query(
          `SELECT partner_id FROM partners
           WHERE partner_id = (SELECT principal_id FROM partner_team WHERE team_id = 1)
             AND retired_at IS NULL LIMIT 1`,
        )
        .get();
      if (!partner) return 1;
      const row = roDb
        .query("SELECT * FROM novadesk_pet_care_state WHERE partner_id = ?")
        .get(partner.partner_id);
      const nowMs = Date.now();
      const decayed = row
        ? decayCareState(
            {
              partnerId: row.partner_id,
              satiety: row.satiety,
              mood: row.mood,
              energy: row.energy,
              hygiene: row.hygiene,
              bond: row.bond,
              cooldowns: {
                snack: row.cooldown_snack ?? 0,
                play: row.cooldown_play ?? 0,
                clean: row.cooldown_clean ?? 0,
                rest: row.cooldown_rest ?? 0,
                petEgg: row.cooldown_pet_egg ?? 0,
                pet: row.cooldown_pet ?? 0,
              },
              burstUses: {
                snack: row.snack_burst_used ?? 0,
                play: row.play_burst_used ?? 0,
              },
              lastDecayAt: row.last_decay_at,
              updatedAt: row.updated_at,
            },
            nowMs,
          )
        : createDefaultCareState(partner.partner_id, nowMs);
      let activeBuffs = [];
      try {
        activeBuffs = roDb
          .query(
            `SELECT buff_id AS id, label, xp_multiplier AS xpMultiplier,
                    expedition_bonus AS expeditionBonus, tip, granted_at AS grantedAt, expires_at AS expiresAt
             FROM novadesk_pet_buffs
             WHERE partner_id = ? AND expires_at > ?`,
          )
          .all(partner.partner_id, nowMs);
      } catch {
        activeBuffs = [];
      }
      return evaluatePetStatuses(decayed, activeBuffs, nowMs).xpMultiplier;
    } catch {
      return 1;
    }
  }

  function restoreTrueTotals(receiptKey, scaledTotal, trueTotal) {
    if (scaledTotal === trueTotal) return;
    let rw = null;
    try {
      rw = new Database(db);
      rw.run("PRAGMA busy_timeout = 5000");
      rw.query("UPDATE usage_receipts SET token_delta = ? WHERE receipt_key = ?").run(trueTotal, receiptKey);
      rw.query("UPDATE partner_events SET token_delta = ? WHERE receipt_key = ? AND kind = 'usage_applied'").run(
        trueTotal,
        receiptKey,
      );
      rw.query("UPDATE trainer_state SET total_tokens = total_tokens - ? + ? WHERE trainer_id = 1").run(
        scaledTotal,
        trueTotal,
      );
    } catch {
      // 统计修正失败不影响养成；经验槽已经按难度记过了
    } finally {
      try {
        rw?.close();
      } catch {
        /* ignore */
      }
    }
  }

  function receiptSeen(receiptKey) {
    try {
      if (!roDb) {
        if (!existsSync(db)) return false;
        roDb = new Database(db, { readonly: true });
        roDb.run("PRAGMA busy_timeout = 5000");
      }
      const a = roDb.query("SELECT 1 FROM usage_receipts WHERE receipt_key = ? LIMIT 1").get(receiptKey);
      if (a) return true;
      const b = roDb.query("SELECT 1 FROM vpet_control_receipts WHERE receipt_key = ? LIMIT 1").get(receiptKey);
      return !!b;
    } catch {
      return false; // fail-open: let the engine's own dedupe decide
    }
  }

  // The engine's migration v3 inserts the single vpet_control_state row once,
  // when the database is created. If that row goes missing afterwards (seen in
  // the wild: gauge stuck at 0, every feed rejected with
  // "Digital Pet control state row is missing"), nothing ever recreates it —
  // migrations already ran. Re-assert it; the insert is idempotent.
  function migrateLegacyFrozen(rw) {
    rw.run(
      "CREATE TABLE IF NOT EXISTS novadesk_pet_frozen (partner_id TEXT PRIMARY KEY, frozen_at INTEGER NOT NULL)",
    );
    const control = rw.query("SELECT frozen FROM vpet_control_state WHERE control_id = 1").get();
    if (control?.frozen === 1) {
      const principal = rw
        .query(
          `SELECT partner_id FROM partners
           WHERE partner_id = (SELECT principal_id FROM partner_team WHERE team_id = 1)
             AND retired_at IS NULL LIMIT 1`,
        )
        .get();
      if (principal?.partner_id) {
        rw.run(
          "INSERT OR IGNORE INTO novadesk_pet_frozen (partner_id, frozen_at) VALUES (?, ?)",
          [principal.partner_id, Date.now()],
        );
      }
      rw.run("UPDATE vpet_control_state SET frozen = 0 WHERE control_id = 1");
    }
  }

  function ensureControlState() {
    try {
      const rw = new Database(db);
      rw.run("PRAGMA busy_timeout = 5000");
      try {
        rw.run(
          "INSERT INTO vpet_control_state (control_id, frozen, cheat_node_id) VALUES (1, 0, NULL) ON CONFLICT (control_id) DO NOTHING",
        );
        migrateLegacyFrozen(rw);
        return rw.query("SELECT 1 FROM vpet_control_state WHERE control_id = 1").get() !== null;
      } finally {
        rw.close();
      }
    } catch {
      return false;
    }
  }

  // 图鉴「见过」的集合：伙伴当前形态 + 进化史里出现过的每一个形态
  function lineageSet() {
    try {
      const rd = new Database(db, { readonly: true });
      try {
        return new Set(
          rd
            .query(
              `SELECT current_node_id AS id FROM partner_events WHERE current_node_id IS NOT NULL
               UNION
               SELECT current_node_id AS id FROM partners`,
            )
            .all()
            .map((row) => row.id),
        );
      } finally {
        rd.close();
      }
    } catch {
      return new Set();
    }
  }

  // 蛋孵化池：引擎从蛋进化时随机挑一条 baby 分支，孵出之后纠一次——
  // 如果挑中的这只在孵化前就养过，换成第一只没养过的；整池都养过就保留。
  function preferUnseenBaby(seenBefore) {
    try {
      const rw = new Database(db);
      rw.run("PRAGMA busy_timeout = 5000");
      try {
        const active = rw
          .query(
            `SELECT partner_id, current_node_id FROM partners
             WHERE partner_id = (SELECT principal_id FROM partner_team WHERE team_id = 1)
               AND retired_at IS NULL LIMIT 1`,
          )
          .get();
        if (!active) return null;
        const stageOf = (id) => DIGIMON_DATA.find((entry) => entry.id === id)?.stage ?? 0;
        if (stageOf(active.current_node_id) !== 1) return null;
        if (!seenBefore.has(active.current_node_id)) return null; // 全新物种，保持

        const picked = DIGIMON_DATA.find((entry) => entry.stage === 1 && !seenBefore.has(entry.id));
        if (!picked || picked.id === active.current_node_id) return null;

        rw.run("UPDATE partners SET current_node_id = ? WHERE partner_id = ?", [picked.id, active.partner_id]);
        const lastEvent = rw
          .query(
            "SELECT event_id FROM partner_events WHERE partner_id = ? ORDER BY created_at DESC, event_id DESC LIMIT 1",
          )
          .get(active.partner_id);
        if (lastEvent) {
          rw.run("UPDATE partner_events SET current_node_id = ? WHERE event_id = ?", [picked.id, lastEvent.event_id]);
        }
        return picked.id;
      } finally {
        rw.close();
      }
    } catch {
      return null;
    }
  }

  function activePartner() {
    try {
      const rd = new Database(db, { readonly: true });
      rd.run("PRAGMA busy_timeout = 5000");
      try {
        const row = rd
          .query(
            `SELECT partner_id, current_node_id FROM partners
             WHERE partner_id = (SELECT principal_id FROM partner_team WHERE team_id = 1)
               AND retired_at IS NULL LIMIT 1`,
          )
          .get();
        return row ? { partnerId: row.partner_id, nodeId: row.current_node_id } : null;
      } finally {
        rd.close();
      }
    } catch {
      return null;
    }
  }

  function isPartnerFrozen(partnerId) {
    if (!partnerId) return false;
    try {
      const rd = new Database(db, { readonly: true });
      rd.run("PRAGMA busy_timeout = 5000");
      try {
        const row = rd
          .query("SELECT 1 FROM novadesk_pet_frozen WHERE partner_id = ? LIMIT 1")
          .get(partnerId);
        if (row) return true;
        // 兜底：尚未触发迁移前若旧全局标志仍为 1，按当前出战冻结处理
        const control = rd.query("SELECT frozen FROM vpet_control_state WHERE control_id = 1").get();
        if (control?.frozen === 1) {
          const active = rd
            .query("SELECT principal_id FROM partner_team WHERE team_id = 1")
            .get();
          return active?.principal_id === partnerId;
        }
        return false;
      } finally {
        rd.close();
      }
    } catch {
      return false;
    }
  }

  function resolveFreezeTarget(arg) {
    const raw = typeof arg === "string" ? arg.trim() : "";
    if (!raw) return activePartner();
    try {
      const rd = new Database(db, { readonly: true });
      rd.run("PRAGMA busy_timeout = 5000");
      try {
        const byPartner = rd
          .query("SELECT partner_id, current_node_id FROM partners WHERE partner_id = ? LIMIT 1")
          .get(raw);
        if (byPartner) return { partnerId: byPartner.partner_id, nodeId: byPartner.current_node_id };
        const byNode = rd
          .query(
            `SELECT partner_id, current_node_id FROM partners
             WHERE current_node_id = ?
             ORDER BY (retired_at IS NULL) DESC, generation DESC LIMIT 1`,
          )
          .get(raw);
        return byNode ? { partnerId: byNode.partner_id, nodeId: byNode.current_node_id } : null;
      } finally {
        rd.close();
      }
    } catch {
      return null;
    }
  }

  function setPartnerFrozen(partnerId, frozen) {
    if (!partnerId) return false;
    const rw = new Database(db);
    rw.run("PRAGMA busy_timeout = 5000");
    try {
      migrateLegacyFrozen(rw);
      if (frozen) {
        rw.run(
          "INSERT OR IGNORE INTO novadesk_pet_frozen (partner_id, frozen_at) VALUES (?, ?)",
          [partnerId, Date.now()],
        );
      } else {
        rw.run("DELETE FROM novadesk_pet_frozen WHERE partner_id = ?", [partnerId]);
      }
      rw.run("UPDATE vpet_control_state SET frozen = 0 WHERE control_id = 1");
      return true;
    } finally {
      rw.close();
    }
  }

  const adapter = {
    databasePath: db,
    lastToasts(n = 5) {
      return toasts.slice(-n);
    },

    // Feed one completed request's token usage into the engine.
    // tokens: { input, output, reasoning, cacheRead, cacheWrite } (already
    // filtered by the includeCacheTokens option upstream of this call).
    async feedUsage({ id, tokens = {}, cost, completedAt } = {}) {
      const input = num(tokens.input);
      const output = num(tokens.output);
      const reasoning = num(tokens.reasoning);
      const cacheRead = num(tokens.cacheRead);
      const cacheWrite = num(tokens.cacheWrite);
      const total = input + output + reasoning + cacheRead + cacheWrite;
      if (total <= 0) return { kind: "skipped" };

      const messageId = typeof id === "string" && id.length > 0 ? id.slice(0, 200) : `magpet-${randomUUID()}`;
      const receiptKey = `message:${messageId}`;
      if (receiptSeen(receiptKey)) return { kind: "duplicate", tokenDelta: total };
      const mult = difficultyMultiplier();
      const xpMult = careXpMultiplier();
      const factor = xpMult / mult;
      const scaledOf = (v) => (factor === 1 ? v : Math.max(0, Math.round(v * factor)));
      let sInput = scaledOf(input);
      let sOutput = scaledOf(output);
      const sReasoning = scaledOf(reasoning);
      const sCacheRead = scaledOf(cacheRead);
      const sCacheWrite = scaledOf(cacheWrite);
      let scaledTotal = sInput + sOutput + sReasoning + sCacheRead + sCacheWrite;
      // 「漫长」下小请求会被取整成 0：至少记 1 个 token，否则永远不涨
      if (scaledTotal === 0 && total > 0) {
        sInput = 1;
        scaledTotal = 1;
      }
      const info = {
        role: "assistant",
        id: messageId,
        time: { completed: Number.isFinite(completedAt) ? completedAt : Date.now() },
        tokens: {
          input: sInput,
          output: sOutput,
          reasoning: sReasoning,
          cache: { read: sCacheRead, write: sCacheWrite },
        },
        cost: Number.isFinite(cost) && cost > 0 ? cost : 0,
      };

      const hooks = await ready;
      const before = toasts.length;
      const active = activePartner();
      if (active && isPartnerFrozen(active.partnerId)) {
        return { kind: "frozen", tokenDelta: total, toasts: [] };
      }
      const nodeBefore = active?.nodeId ?? null;
      // 蛋期把「孵之前养过什么」先记下来，孵化后再决定要不要换分支
      const seenBefore = nodeBefore === "0-001" ? lineageSet() : null;
      const deliver = () => hooks.event({ event: { type: "message.updated", properties: { info } } });
      try {
        await deliver();
      } catch (error) {
        // A missing control-state row rejects every feed forever. Repair it and
        // retry once — the engine dedupes by receipt key, so a retry after a
        // partial failure cannot double count.
        if (!/control state/i.test(String(error?.message ?? error)) || !ensureControlState()) throw error;
        await deliver();
      }
      // 蛋刚孵成 baby：引擎是随机挑分支的，这里按「没养过优先」纠一次
      if (seenBefore) preferUnseenBaby(seenBefore);
      // the engine tells us nothing back — verify the receipt landed to tell
      // "fed" apart from "no active partner" (usage before the first spawn
      // is not recorded by the engine, by design)
      const stored = receiptSeen(receiptKey);
      if (stored) restoreTrueTotals(receiptKey, scaledTotal, total);
      return {
        kind: stored ? "fed" : "no_partner",
        tokenDelta: total,
        toasts: toasts.slice(before),
      };
    },

    // true when the engine has an active partner (a fresh install has none,
    // and usage without one is not recorded)
    hasActivePartner() {
      try {
        if (!existsSync(db)) return false;
        if (!roDb) {
          roDb = new Database(db, { readonly: true });
          roDb.run("PRAGMA busy_timeout = 5000");
        }
        const row = roDb
          .query(
            "SELECT 1 FROM partners WHERE partner_id = (SELECT principal_id FROM partner_team WHERE team_id = 1) AND retired_at IS NULL LIMIT 1",
          )
          .get();
        return !!row;
      } catch {
        return false;
      }
    },

    isPartnerFrozen,
    setPartnerFrozen,

    // Run one of the engine's slash commands: digital-pet-spawn,
    // digital-pet-freeze, digital-pet-unfreeze, digital-pet-set <id>.
    async runCommand(name, args) {
      const hooks = await ready;
      if (name === "digital-pet-freeze" || name === "digital-pet-unfreeze") {
        const freeze = name === "digital-pet-freeze";
        const target = resolveFreezeTarget(args);
        if (!target) {
          return { text: "还没有可用的搭档，无法操作冻结状态。", toasts: [] };
        }
        setPartnerFrozen(target.partnerId, freeze);
        const label = nodeById(target.nodeId)?.name_en ?? target.nodeId ?? target.partnerId;
        return {
          text: freeze
            ? `已冻结 ${label} 的生长：它不会再吸收 token 经验，其他宠物不受影响。`
            : `已恢复 ${label} 的生长。`,
          toasts: [],
        };
      }
      const messageID = `digital-pet-${name}-novadesk-${randomUUID()}`;
      const output = { parts: [] };
      const before = toasts.length;
      await hooks["command.execute.before"](
        { command: name, sessionID: "novadesk-cli", arguments: args },
        output,
      );
      let text = output.parts.map((p) => (typeof p?.text === "string" ? p.text : "")).join("\n").trim();
      return {
        text,
        toasts: toasts.slice(before),
      };
    },
  };

  // surface init errors to the first caller instead of dead-ending
  const wrap = (fn) => async (...a) => {
    await ready;
    return fn(...a);
  };
  adapter.feedUsage = wrap(adapter.feedUsage);
  adapter.runCommand = wrap(adapter.runCommand);
  return adapter;
}
