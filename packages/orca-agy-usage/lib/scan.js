import fs from "node:fs";
import { discoverSlots, oldConversationIds, transcriptsIn } from "./discover.js";
import { officialFixMessage } from "./fix.js";
import { gatewayBase } from "./novadesk-home.js";
import { readStepModels } from "./model.js";
import { isStopped } from "./purge.js";
import { makeRid, RID_RE, stepKey } from "./rid.js";
import { parseTranscript, stepReady, stepTimeOk } from "./transcript.js";

const BATCH = 5000;

function clean(value) {
  if (typeof value !== "string") return "";
  const text = value.trim();
  if (!text || [...text].length > 256) return "";
  if (/[\u0000-\u001f\u007f]/.test(text)) return "";
  return text;
}

export function recordFrom(conversationId, row, model, times) {
  const modelId = clean(model);
  if (!modelId) return null;
  const rid = makeRid(conversationId, row.step_index);
  if (!RID_RE.test(rid)) return null;
  const rec = {
    t: row.created_at,
    agent: "agy",
    provider: "session-unknown",
    model: modelId,
    // 用量表的「请求模型」「实际模型」读 req / served，不会从 model 填。
    // agy 只在会话库里留下这一个模型名。
    req: modelId,
    served: modelId,
    in: row.input_tokens,
    out: row.output_tokens,
    status: 200,
    rid,
  };
  if (Number.isInteger(row.cache_read_tokens) && row.cache_read_tokens > 0) rec.cache_read = row.cache_read_tokens;
  const session = clean(conversationId);
  if (session) rec.session = session;
  if (times?.ms > 0) rec.ms = times.ms;
  if (times?.ttft > 0 && (!rec.ms || times.ttft <= rec.ms)) rec.ttft_ms = times.ttft;
  return rec;
}

export async function postUsage(base, records, fetchImpl = globalThis.fetch) {
  const res = await fetchImpl(`${base}/v1/novadesk/usage/requests`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(records),
  });
  const text = await res.text();
  if (!res.ok) {
    const err = new Error(`POST /v1/novadesk/usage/requests 失败：${res.status} ${text.slice(0, 400)}`);
    err.status = res.status;
    throw err;
  }
  return JSON.parse(text);
}

async function modelsFor(file, readModels, cache) {
  if (cache.has(file)) return cache.get(file);
  let found = { models: new Map(), times: new Map() };
  if (fs.existsSync(file)) {
    try {
      found = await readModels(file);
    } catch {
      found = { models: new Map(), times: new Map() };
    }
  }
  cache.set(file, found);
  return found;
}

// 新目录里、旧读取目录没有的步骤全部上报，包括插件启动前已经写完的。
// 不记启动水位。同一 rid 已写入的，由 NovaDesk 回 skipped。
export async function scanOnce(opts) {
  const env = opts.env ?? process.env;
  const platform = opts.platform ?? process.platform;
  const log = opts.log ?? (() => {});
  const seen = opts.seen ?? new Set();
  const now = opts.now ? opts.now() : Date.now();
  if (isStopped(env)) {
    log("info", "已停止提交：执行过 --purge，不再 POST。reported 行需由那次剔除删除；本轮不会改 usage.jsonl。");
    return { stopped: true, reason: "purged", records: [] };
  }
  const found = opts.detectFix ? opts.detectFix() : { covered: false, missing: true, bin: "" };
  if (found.covered) {
    log("error", officialFixMessage(found));
    return { stopped: true, reason: "official-fix", records: [] };
  }
  if (found.missing && !opts.warnedMissing) {
    log("info", "没有找到 novadesk 可执行文件，无法确认官方修复是否已经覆盖 agy-sessions，继续提交。可设置 NOVADESK_BIN。");
    opts.warnedMissing = true;
  }
  const skip = oldConversationIds(env, platform);
  const slots = discoverSlots(env, platform, opts.cmdlines);
  const readModels = opts.readModels ?? readStepModels;
  const cache = new Map();
  const records = [];
  const queued = new Set();
  for (const slot of slots) {
    for (const transcript of transcriptsIn(slot.dir)) {
      if (skip.has(transcript.id)) continue;
      if (fs.existsSync(transcript.migrating)) continue;
      let text = "";
      try {
        text = fs.readFileSync(transcript.file, "utf8");
      } catch {
        continue;
      }
      const steps = parseTranscript(text).filter(stepReady);
      if (!steps.length) continue;
      const { models, times } = await modelsFor(transcript.db, readModels, cache);
      for (const step of steps) {
        if (!stepTimeOk(step.created_at, now)) continue;
        const model = models.get(step.step_index) || "";
        if (!model) continue;
        const key = stepKey(transcript.id, step.step_index);
        if (queued.has(key)) continue;
        const rec = recordFrom(transcript.id, step, model, times.get(step.step_index));
        if (!rec || seen.has(rec.rid)) continue;
        queued.add(key);
        if (Object.prototype.hasOwnProperty.call(rec, "content")) delete rec.content;
        records.push(rec);
      }
    }
  }
  if (!records.length) return { stopped: false, records: [], accepted: 0, skipped: 0 };
  const base = opts.base ?? gatewayBase(env, env.NOVADESK_BIN || "");
  const post = opts.post ?? ((batch) => postUsage(base, batch, opts.fetchImpl));
  let accepted = 0;
  let skipped = 0;
  for (let i = 0; i < records.length; i += BATCH) {
    const batch = records.slice(i, i + BATCH);
    const reply = await post(batch);
    const rows = Array.isArray(reply?.records) ? reply.records : [];
    for (const row of rows) {
      if ((row.status === "accepted" || row.status === "skipped") && typeof row.rid === "string") {
        seen.add(row.rid);
        if (row.status === "accepted") accepted += 1;
        else skipped += 1;
      }
    }
  }
  if (accepted || skipped) log("info", `上报 ${accepted} 条，跳过已有 rid ${skipped} 条。`);
  return { stopped: false, records, accepted, skipped };
}

export function startWatcher(opts = {}) {
  const env = opts.env ?? process.env;
  const log = opts.log ?? (() => {});
  const seen = new Set();
  const state = { warnedMissing: false };
  let timer = null;
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const result = await scanOnce({
        env,
        platform: opts.platform,
        log,
        seen,
        cmdlines: opts.cmdlines,
        detectFix: opts.detectFix,
        readModels: opts.readModels,
        post: opts.post,
        base: opts.base,
        fetchImpl: opts.fetchImpl,
        warnedMissing: state.warnedMissing,
      });
      if (result && state) state.warnedMissing = true;
      if (result?.stopped) {
        if (timer) clearInterval(timer);
        timer = null;
        if (opts.exitOnStop) process.exit(0);
      }
      return result;
    } catch (err) {
      log("error", err?.message || String(err));
      if (opts.once) throw err;
      return null;
    } finally {
      running = false;
    }
  };
  if (opts.once) return tick();
  const ms = Number(env.ORCA_AGY_USAGE_INTERVAL_MS) || 5000;
  timer = setInterval(() => {
    tick().catch((err) => log("error", err?.message || String(err)));
  }, ms);
  return tick();
}
