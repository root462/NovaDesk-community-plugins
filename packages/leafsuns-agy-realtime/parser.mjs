import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export function resolveDataDir(explicitDir = "") {
  if (typeof explicitDir === "string" && explicitDir.trim()) {
    return explicitDir.trim();
  }
  if (process.env.AGY_DATA_DIR && process.env.AGY_DATA_DIR.trim()) {
    return process.env.AGY_DATA_DIR.trim();
  }
  return path.join(os.homedir(), ".gemini", "antigravity");
}

export function decodeWorkspaceUris(raw) {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return "";
  try {
    const parsed = JSON.parse(trimmed);
    if (Array.isArray(parsed) && parsed.length > 0) {
      return cleanFileUri(parsed[0]);
    }
    return "";
  } catch {
    return cleanFileUri(trimmed);
  }
}

function cleanFileUri(uri) {
  let s = String(uri || "");
  if (s.startsWith("file:///")) s = s.slice(8);
  else if (s.startsWith("file://")) s = s.slice(7);
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

let sqliteLoaderPromise = null;
async function getSqliteOpener() {
  if (!sqliteLoaderPromise) {
    sqliteLoaderPromise = (async () => {
      try {
        const mod = await import("bun:sqlite");
        const Database = mod.Database || mod.default;
        if (Database) {
          return (dbPath) => new Database(dbPath, { readonly: true });
        }
      } catch {
        // Not running under Bun.
      }
      try {
        const mod = await import("node:sqlite");
        if (mod?.DatabaseSync) {
          return (dbPath) => new mod.DatabaseSync(dbPath, { readOnly: true });
        }
      } catch {
        // node:sqlite unavailable on older Node versions (e.g. Node 20).
      }
      return null;
    })();
  }
  return sqliteLoaderPromise;
}

export async function loadConversationMetadata(dataDir) {
  const map = new Map();
  const dbPath = path.join(dataDir, "conversation_summaries.db");
  if (!fs.existsSync(dbPath)) return map;

  const openDb = await getSqliteOpener();
  if (!openDb) return map;

  let db = null;
  try {
    db = openDb(dbPath);
    const rows = db
      .prepare(
        "SELECT conversation_id, title, workspace_uris, last_modified_time, parent_conversation_id, nesting_depth, status, not_fully_idle FROM conversation_summaries"
      )
      .all();
    for (const r of rows) {
      map.set(r.conversation_id, {
        conversation_id: r.conversation_id || "",
        title: r.title || "",
        workspace: decodeWorkspaceUris(r.workspace_uris || ""),
        last_modified_at: r.last_modified_time || "",
        parent_conversation_id: r.parent_conversation_id || "",
        nesting_depth: Number(r.nesting_depth || 0),
        status: r.status || "",
        not_fully_idle: Boolean(r.not_fully_idle),
      });
    }
  } catch {
    // Gracefully fall back to transcript-derived metadata if SQLite is locked/unavailable.
  } finally {
    try {
      db?.close?.();
    } catch {}
  }
  return map;
}

export function parseIsoMs(raw) {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  let ts = Date.parse(trimmed);
  if (!Number.isNaN(ts)) return ts;
  // Handle SQLite format: "2026-11-23 02:21:32.6736252+00:00"
  const normalized = trimmed.replace(" ", "T");
  ts = Date.parse(normalized);
  return Number.isNaN(ts) ? null : ts;
}

function cleanUserPreview(raw) {
  let s = String(raw || "").trim();
  if (s.startsWith("<USER_REQUEST>")) {
    s = s.slice("<USER_REQUEST>".length).trimStart();
  }
  const endIdx = s.indexOf("</USER_REQUEST>");
  if (endIdx !== -1) {
    s = s.slice(0, endIdx).trim();
  }
  const normalized = s.replace(/\s+/g, " ").trim();
  return truncateChars(normalized, 140);
}

function truncateChars(s, maxChars) {
  const chars = Array.from(String(s || ""));
  if (chars.length <= maxChars) return chars.join("");
  return chars.slice(0, maxChars).join("") + "…";
}

function deriveTitleFromTurns(turns, fallbackId) {
  if (turns.length > 0 && turns[0].user_preview && turns[0].user_preview !== "(会话起始)") {
    return truncateChars(turns[0].user_preview, 48);
  }
  return `Session ${truncateChars(fallbackId, 8)}`;
}

export function parseTranscriptLines(
  conversationId,
  lines,
  meta = null,
  fallbackMtimeMs = 0,
  liveDurations = new Map()
) {
  const rawSteps = [];
  let prevWasPlanner = false;
  const totalLines = lines.length;

  for (let i = 0; i < totalLines; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed) continue;

    const isUser = trimmed.includes('"USER_INPUT"');
    const isPlanner = !isUser && trimmed.includes('"PLANNER_RESPONSE"');

    if (isPlanner || isUser || prevWasPlanner || i + 1 === totalLines) {
      let obj = null;
      try {
        obj = JSON.parse(trimmed);
      } catch {
        prevWasPlanner = false;
        continue;
      }
      const stype = obj?.type || "";
      if (stype === "PLANNER_RESPONSE") {
        prevWasPlanner = true;
        rawSteps.push({
          kind: "planner",
          step_index: obj.step_index,
          step_type: stype,
          status: obj.status || "",
          created_at: obj.created_at || "",
          model: obj.model || "",
          input_tokens: obj.input_tokens,
          cache_read_tokens: obj.cache_read_tokens,
          output_tokens: obj.output_tokens,
          tool_calls: Array.isArray(obj.tool_calls) ? obj.tool_calls : [],
        });
      } else if (stype === "USER_INPUT") {
        prevWasPlanner = false;
        rawSteps.push({
          kind: "user",
          step_index: obj.step_index,
          step_type: stype,
          created_at: obj.created_at || "",
          content: obj.content || "",
        });
      } else {
        prevWasPlanner = false;
        rawSteps.push({
          kind: "other",
          step_index: obj.step_index,
          step_type: stype,
          created_at: obj.created_at || "",
        });
      }
    } else {
      prevWasPlanner = false;
    }
  }

  const turns = [];
  const events = [];
  let currentTurnIdx = 0;
  const modelCounts = new Map();
  let lastTsMs = fallbackMtimeMs;
  let lastTsStr = "";
  let lastPlannerTools = [];

  for (let idx = 0; idx < rawSteps.length; idx++) {
    const step = rawSteps[idx];
    const createdAt = step.created_at || "";
    const tsMs = parseIsoMs(createdAt) ?? lastTsMs;
    if (tsMs > 0) lastTsMs = tsMs;
    if (createdAt) lastTsStr = createdAt;

    if (step.kind === "user") {
      currentTurnIdx += 1;
      lastPlannerTools = [];
      const preview = cleanUserPreview(step.content);
      events.push({
        step_index: step.step_index ?? idx,
        kind: "user",
        label: `第 ${currentTurnIdx} 轮输入`,
        created_at: createdAt,
        timestamp_ms: tsMs,
        duration_secs: null,
        output_tokens: null,
        tokens_per_sec: null,
        tools: [],
      });
      turns.push({
        turn_index: currentTurnIdx,
        user_preview: preview,
        started_at: createdAt,
        request_count: 0,
        sum_input_tokens: 0,
        sum_cache_read_tokens: 0,
        sum_output_tokens: 0,
        peak_context_tokens: 0,
        avg_cache_hit_rate: 0,
        measured_output_tokens: 0,
        measured_duration_secs: 0,
        avg_tokens_per_sec: null,
        steps: [],
      });
    } else if (step.kind === "planner") {
      const hasTokens =
        step.input_tokens !== undefined ||
        step.cache_read_tokens !== undefined ||
        step.output_tokens !== undefined;
      if (!hasTokens) continue;

      if (turns.length === 0) {
        currentTurnIdx = 1;
        turns.push({
          turn_index: 1,
          user_preview: "(会话起始)",
          started_at: createdAt,
          request_count: 0,
          sum_input_tokens: 0,
          sum_cache_read_tokens: 0,
          sum_output_tokens: 0,
          peak_context_tokens: 0,
          avg_cache_hit_rate: 0,
          measured_output_tokens: 0,
          measured_duration_secs: 0,
          avg_tokens_per_sec: null,
          steps: [],
        });
      }

      const stepIndex = step.step_index ?? idx;
      const inputTokens = Number(step.input_tokens || 0);
      const cacheReadTokens = Number(step.cache_read_tokens || 0);
      const outputTokens = Number(step.output_tokens || 0);
      const totalContext = inputTokens + cacheReadTokens;
      const cacheHitRate = totalContext > 0 ? cacheReadTokens / totalContext : 0;

      const model = step.model || "";
      if (model) modelCounts.set(model, (modelCounts.get(model) || 0) + 1);

      const toolNames = step.tool_calls
        .map((tc) => tc?.name)
        .filter((n) => typeof n === "string" && n.length > 0);
      lastPlannerTools = toolNames;

      let durationSecs = null;
      const nextStep = rawSteps[idx + 1];
      if (nextStep && (nextStep.step_type === "GENERIC" || nextStep.step_type === "SYSTEM_MESSAGE")) {
        const nextMs = parseIsoMs(nextStep.created_at);
        if (nextMs !== null) {
          const delta = (nextMs - tsMs) / 1000;
          if (delta >= 1 && delta <= 600) {
            durationSecs = delta;
          }
        }
      }
      if (durationSecs === null) {
        const liveKey = `${conversationId}:${stepIndex}`;
        if (liveDurations.has(liveKey)) {
          durationSecs = liveDurations.get(liveKey);
        }
      }

      const tokensPerSec =
        durationSecs !== null && durationSecs > 0 && outputTokens > 0
          ? outputTokens / durationSecs
          : null;

      events.push({
        step_index: stepIndex,
        kind: "model",
        label: toolNames.length === 0 ? "模型回复" : "模型调度",
        created_at: createdAt,
        timestamp_ms: tsMs,
        duration_secs: durationSecs,
        output_tokens: outputTokens,
        tokens_per_sec: tokensPerSec,
        tools: [...toolNames],
      });

      const turn = turns[turns.length - 1];
      turn.request_count += 1;
      turn.sum_input_tokens += inputTokens;
      turn.sum_cache_read_tokens += cacheReadTokens;
      turn.sum_output_tokens += outputTokens;
      if (totalContext > turn.peak_context_tokens) {
        turn.peak_context_tokens = totalContext;
      }
      if (durationSecs !== null && outputTokens > 0) {
        turn.measured_output_tokens += outputTokens;
        turn.measured_duration_secs += durationSecs;
      }

      turn.steps.push({
        step_index: stepIndex,
        turn_index: turn.turn_index,
        created_at: createdAt,
        timestamp_ms: tsMs,
        model,
        status: step.status,
        input_tokens: inputTokens,
        cache_read_tokens: cacheReadTokens,
        output_tokens: outputTokens,
        total_context: totalContext,
        cache_hit_rate: cacheHitRate,
        duration_secs: durationSecs,
        tokens_per_sec: tokensPerSec,
        tool_names: toolNames,
      });
    } else if (step.step_type === "GENERIC") {
      const tools = lastPlannerTools;
      lastPlannerTools = [];
      events.push({
        step_index: step.step_index ?? idx,
        kind: "tool",
        label: tools.length ? tools.join(", ") : "工具返回",
        created_at: createdAt,
        timestamp_ms: tsMs,
        duration_secs: null,
        output_tokens: null,
        tokens_per_sec: null,
        tools,
      });
    } else if (step.step_type === "SYSTEM_MESSAGE") {
      events.push({
        step_index: step.step_index ?? idx,
        kind: "system",
        label: "系统通知",
        created_at: createdAt,
        timestamp_ms: tsMs,
        duration_secs: null,
        output_tokens: null,
        tokens_per_sec: null,
        tools: [],
      });
    }
  }

  let totalRequests = 0;
  let totalInputTokens = 0;
  let totalCacheReadTokens = 0;
  let totalOutputTokens = 0;
  let latestContextTokens = 0;
  let peakContextTokens = 0;
  let measuredOutSum = 0;
  let measuredDurSum = 0;
  let latestTokensPerSec = null;
  let peakTokensPerSec = null;

  for (const turn of turns) {
    const turnCtx = turn.sum_input_tokens + turn.sum_cache_read_tokens;
    turn.avg_cache_hit_rate = turnCtx > 0 ? turn.sum_cache_read_tokens / turnCtx : 0;
    turn.avg_tokens_per_sec =
      turn.measured_duration_secs > 0 && turn.measured_output_tokens > 0
        ? turn.measured_output_tokens / turn.measured_duration_secs
        : null;

    totalRequests += turn.request_count;
    totalInputTokens += turn.sum_input_tokens;
    totalCacheReadTokens += turn.sum_cache_read_tokens;
    totalOutputTokens += turn.sum_output_tokens;
    if (turn.peak_context_tokens > peakContextTokens) {
      peakContextTokens = turn.peak_context_tokens;
    }
    measuredOutSum += turn.measured_output_tokens;
    measuredDurSum += turn.measured_duration_secs;

    for (const st of turn.steps) {
      latestContextTokens = st.total_context;
      if (st.tokens_per_sec !== null) {
        latestTokensPerSec = st.tokens_per_sec;
        peakTokensPerSec =
          peakTokensPerSec === null ? st.tokens_per_sec : Math.max(peakTokensPerSec, st.tokens_per_sec);
      }
    }
  }

  const totalCtxSum = totalInputTokens + totalCacheReadTokens;
  const cacheHitRate = totalCtxSum > 0 ? totalCacheReadTokens / totalCtxSum : 0;
  const avgTokensPerSec =
    measuredDurSum > 0 && measuredOutSum > 0 ? measuredOutSum / measuredDurSum : null;

  let primaryModel = "";
  let primaryCnt = 0;
  for (const [m, cnt] of modelCounts.entries()) {
    if (cnt > primaryCnt) {
      primaryCnt = cnt;
      primaryModel = m;
    }
  }

  const recentEvents = events.slice(-16);

  const recentMeasured = [];
  for (let ti = turns.length - 1; ti >= 0 && recentMeasured.length < 5; ti--) {
    const steps = turns[ti].steps;
    for (let si = steps.length - 1; si >= 0 && recentMeasured.length < 5; si--) {
      const s = steps[si];
      if (s.duration_secs !== null && s.duration_secs > 0 && s.output_tokens > 0) {
        recentMeasured.push([s.output_tokens, s.duration_secs]);
      }
    }
  }
  let estimatedTps = avgTokensPerSec ?? 65.0;
  if (recentMeasured.length > 0) {
    const oSum = recentMeasured.reduce((acc, [o]) => acc + o, 0);
    const dSum = recentMeasured.reduce((acc, [, d]) => acc + d, 0);
    if (dSum > 0) estimatedTps = oSum / dSum;
  }

  const lastRaw = rawSteps[rawSteps.length - 1];
  const trailingStepType = lastRaw ? lastRaw.step_type : "";
  const trailingStepMs = (lastRaw && parseIsoMs(lastRaw.created_at)) ?? lastTsMs;
  const trailingTools =
    lastRaw && lastRaw.kind === "planner"
      ? lastRaw.tool_calls.map((tc) => tc?.name).filter((n) => typeof n === "string" && n.length > 0)
      : [];

  const title =
    meta && meta.title && meta.title.trim()
      ? meta.title
      : deriveTitleFromTurns(turns, conversationId);

  const overview = {
    conversation_id: conversationId,
    title,
    workspace: meta ? meta.workspace : "",
    parent_conversation_id: meta ? meta.parent_conversation_id : "",
    nesting_depth: meta ? meta.nesting_depth : 0,
    status: meta ? meta.status : "",
    last_modified_at: lastTsStr || (meta ? meta.last_modified_at : ""),
    last_modified_ms: lastTsMs,
    turn_count: turns.length,
    request_count: totalRequests,
    total_input_tokens: totalInputTokens,
    total_cache_read_tokens: totalCacheReadTokens,
    total_output_tokens: totalOutputTokens,
    latest_context_tokens: latestContextTokens,
    peak_context_tokens: peakContextTokens,
    cache_hit_rate: cacheHitRate,
    avg_tokens_per_sec: avgTokensPerSec,
    latest_tokens_per_sec: latestTokensPerSec,
    peak_tokens_per_sec: peakTokensPerSec,
    primary_model: primaryModel,
  };

  return {
    detail: {
      overview,
      turns,
      dispatch: {
        phase: "idle",
        phase_label: "等待用户输入",
        active_tools: [],
        phase_started_ms: trailingStepMs,
        estimated_tps: estimatedTps,
        recent_events: recentEvents,
        child_subagents: [],
      },
    },
    trailingStepType,
    trailingStepMs,
    trailingTools,
  };
}

export function inspectTrailingPlannerStep(filePath) {
  try {
    const raw = fs.readFileSync(filePath, "utf8");
    const lines = raw.split(/\r?\n/);
    for (let i = lines.length - 1; i >= 0; i--) {
      const t = lines[i].trim();
      if (!t) continue;
      const obj = JSON.parse(t);
      if (obj?.type === "PLANNER_RESPONSE" && Number(obj.output_tokens || 0) > 0) {
        const tsMs = parseIsoMs(obj.created_at);
        if (typeof obj.step_index === "number" && tsMs !== null) {
          return { stepIndex: obj.step_index, createdMs: tsMs };
        }
      }
      return null;
    }
  } catch {
    return null;
  }
  return null;
}

export class DashboardStore {
  constructor(dataDir) {
    this.dataDir = resolveDataDir(dataDir);
    this.cache = new Map();
    this.liveDurations = new Map();
  }

  transcriptPath(convId) {
    return path.join(this.dataDir, "brain", convId, ".system_generated", "logs", "transcript.jsonl");
  }

  recordLiveTrailingStep(convId) {
    const p = this.transcriptPath(convId);
    try {
      const st = fs.statSync(p);
      const nowMs = Date.now();
      if (Math.abs(nowMs - st.mtimeMs) > 15_000) return;
      const trailing = inspectTrailingPlannerStep(p);
      if (!trailing) return;
      const delta = Math.max(1, Math.min(600, (nowMs - trailing.createdMs) / 1000));
      const key = `${convId}:${trailing.stepIndex}`;
      if (!this.liveDurations.has(key)) {
        this.liveDurations.set(key, delta);
      }
    } catch {}
  }

  getOrParse(convId, filePath, meta) {
    let st;
    try {
      st = fs.statSync(filePath);
    } catch {
      return null;
    }
    const mtimeMs = Math.round(st.mtimeMs);
    const fileLen = st.size;
    const metaTitle = meta?.title || "";
    const metaStatus = meta?.status || "";

    const cached = this.cache.get(convId);
    if (
      cached &&
      cached.mtimeMs === mtimeMs &&
      cached.fileLen === fileLen &&
      cached.title === metaTitle &&
      cached.status === metaStatus
    ) {
      return cached.parsed;
    }

    let raw;
    try {
      raw = fs.readFileSync(filePath, "utf8");
    } catch {
      return null;
    }
    const parsed = parseTranscriptLines(convId, raw.split(/\r?\n/), meta, mtimeMs, this.liveDurations);
    this.cache.set(convId, { mtimeMs, fileLen, title: metaTitle, status: metaStatus, parsed });
    return parsed;
  }

  async loadAll(dbMeta) {
    const brainDir = path.join(this.dataDir, "brain");
    const results = [];
    let entries = [];
    try {
      entries = fs.readdirSync(brainDir, { withFileTypes: true });
    } catch {
      return results;
    }
    for (const ent of entries) {
      if (!ent.isDirectory()) continue;
      const convId = ent.name;
      const p = this.transcriptPath(convId);
      if (!fs.existsSync(p)) continue;
      const parsed = this.getOrParse(convId, p, dbMeta.get(convId) || null);
      if (parsed && parsed.detail.overview.request_count > 0) {
        results.push(parsed);
      }
    }
    results.sort((a, b) => b.detail.overview.last_modified_ms - a.detail.overview.last_modified_ms);
    return results;
  }

  async getOverview(periodStr = "all") {
    const period = ["24h", "7d", "30d"].includes(periodStr) ? periodStr : "all";
    const maxAgeSec =
      period === "24h" ? 86400 : period === "7d" ? 7 * 86400 : period === "30d" ? 30 * 86400 : null;
    const nowMs = Date.now();
    const cutoffMs = maxAgeSec !== null ? nowMs - maxAgeSec * 1000 : null;

    const dbMeta = await loadConversationMetadata(this.dataDir);
    const all = await this.loadAll(dbMeta);

    const conversations = [];
    const allSpeedPoints = [];

    let totalTurns = 0;
    let totalRequests = 0;
    let measuredRequestCount = 0;
    let totalInput = 0;
    let totalCache = 0;
    let totalOutput = 0;
    let measuredOutSum = 0;
    let measuredDurSum = 0;
    let peakTps = null;

    for (const parsed of all) {
      const ov = parsed.detail.overview;
      if (cutoffMs !== null && ov.last_modified_ms < cutoffMs) continue;

      let convIn = 0;
      let convCache = 0;
      let convOut = 0;
      let convReq = 0;
      let convTurns = 0;
      let convMOut = 0;
      let convMDur = 0;

      for (const turn of parsed.detail.turns) {
        let hasStep = false;
        for (const st of turn.steps) {
          if (cutoffMs !== null && st.timestamp_ms < cutoffMs) continue;
          hasStep = true;
          convReq += 1;
          convIn += st.input_tokens;
          convCache += st.cache_read_tokens;
          convOut += st.output_tokens;
          if (st.duration_secs !== null && st.tokens_per_sec !== null) {
            measuredRequestCount += 1;
            convMOut += st.output_tokens;
            convMDur += st.duration_secs;
            peakTps = peakTps === null ? st.tokens_per_sec : Math.max(peakTps, st.tokens_per_sec);
            allSpeedPoints.push({
              ts: st.timestamp_ms,
              point: {
                conversation_id: ov.conversation_id,
                conversation_title: ov.title,
                step_index: st.step_index,
                created_at: st.created_at,
                model: st.model,
                output_tokens: st.output_tokens,
                duration_secs: st.duration_secs,
                tokens_per_sec: st.tokens_per_sec,
              },
            });
          }
        }
        if (hasStep) convTurns += 1;
      }
      if (convReq === 0) continue;

      totalTurns += convTurns;
      totalRequests += convReq;
      totalInput += convIn;
      totalCache += convCache;
      totalOutput += convOut;
      measuredOutSum += convMOut;
      measuredDurSum += convMDur;
      conversations.push(ov);
    }

    allSpeedPoints.sort((a, b) => a.ts - b.ts);
    const latestTps =
      allSpeedPoints.length > 0 ? allSpeedPoints[allSpeedPoints.length - 1].point.tokens_per_sec : null;
    const recentSpeeds = allSpeedPoints.slice(-48).map((x) => x.point);

    const totalCtx = totalInput + totalCache;
    const cacheHitRate = totalCtx > 0 ? totalCache / totalCtx : 0;
    const avgTokensPerSec = measuredDurSum > 0 && measuredOutSum > 0 ? measuredOutSum / measuredDurSum : null;

    return {
      period,
      generated_at: new Date().toISOString(),
      data_dir: this.dataDir,
      global: {
        conversation_count: conversations.length,
        turn_count: totalTurns,
        request_count: totalRequests,
        measured_request_count: measuredRequestCount,
        total_input_tokens: totalInput,
        total_cache_read_tokens: totalCache,
        total_output_tokens: totalOutput,
        cache_hit_rate: cacheHitRate,
        avg_tokens_per_sec: avgTokensPerSec,
        latest_tokens_per_sec: latestTps,
        peak_tokens_per_sec: peakTps,
      },
      recent_speeds: recentSpeeds,
      conversations,
    };
  }

  async getConversation(convId) {
    if (!/^[A-Za-z0-9_-]+$/.test(convId)) return null;
    const p = this.transcriptPath(convId);
    if (!fs.existsSync(p)) return null;

    const dbMeta = await loadConversationMetadata(this.dataDir);
    const meta = dbMeta.get(convId) || null;
    const parsed = this.getOrParse(convId, p, meta);
    if (!parsed) return null;

    const childSubagents = [];
    for (const [cid, m] of dbMeta.entries()) {
      if (m.parent_conversation_id === convId) {
        const cp = this.transcriptPath(cid);
        const parsedChild = fs.existsSync(cp) ? this.getOrParse(cid, cp, m) : null;
        childSubagents.push({
          conversation_id: cid,
          title: m.title && m.title.trim() ? m.title : `Subagent ${cid.slice(0, 8)}`,
          status: m.status,
          not_fully_idle: m.not_fully_idle,
          request_count: parsedChild ? parsedChild.detail.overview.request_count : 0,
          total_output_tokens: parsedChild ? parsedChild.detail.overview.total_output_tokens : 0,
          latest_context_tokens: parsedChild ? parsedChild.detail.overview.latest_context_tokens : 0,
          avg_tokens_per_sec: parsedChild ? parsedChild.detail.overview.avg_tokens_per_sec : null,
          last_modified_at: m.last_modified_at,
        });
      }
    }
    childSubagents.sort((a, b) => b.last_modified_at.localeCompare(a.last_modified_at));

    const runningSubagent = childSubagents.some(
      (s) => s.status === "CASCADE_RUN_STATUS_RUNNING" || s.not_fully_idle
    );
    const isRunning = meta ? meta.status === "CASCADE_RUN_STATUS_RUNNING" || meta.not_fully_idle : false;
    const nowMs = Date.now();
    const recentlyActive =
      nowMs - parsed.trailingStepMs < 10_000 && parsed.trailingStepType !== "PLANNER_RESPONSE";

    let phase = "idle";
    let phaseLabel = "等待用户输入";
    let activeTools = [];

    if (isRunning || recentlyActive) {
      if (runningSubagent) {
        phase = "subagent";
        phaseLabel = "子 Agent 调度中";
        activeTools = [...parsed.trailingTools];
      } else if (parsed.trailingStepType === "PLANNER_RESPONSE" && parsed.trailingTools.length > 0) {
        phase = "running_tool";
        phaseLabel = "工具执行调度中";
        activeTools = [...parsed.trailingTools];
      } else {
        phase = "generating";
        phaseLabel = "模型流式生成中";
      }
    } else if (runningSubagent) {
      phase = "subagent";
      phaseLabel = "子 Agent 调度中";
    }

    return {
      overview: parsed.detail.overview,
      turns: parsed.detail.turns,
      dispatch: {
        ...parsed.detail.dispatch,
        phase,
        phase_label: phaseLabel,
        active_tools: activeTools,
        phase_started_ms: parsed.trailingStepMs,
        child_subagents: childSubagents,
      },
    };
  }
}
