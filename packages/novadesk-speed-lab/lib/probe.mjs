import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { rankProbeCandidates, WORKLOAD_PROFILES } from "./ranking.mjs";

export const DEFAULT_GATEWAY = "http://127.0.0.1:3425";

export const PROBE_MODES = {
  code_stream: {
    id: "code_stream",
    name: "流式代码生成探针 ( ~180 tok 稳定测速 )",
    description: "要求模型输出一段确定性的 TypeScript 滑动窗口限流器类，同时测量首动作等待 (TTFT)、思考耗时与真实的流式输出速率 (Decode tok/s)。",
    prompt:
      "Write a compact TypeScript class `SlidingWindowLimiter` with `allow(key: string, nowMs: number): boolean` and `cleanup(nowMs: number): void`. Output ONLY the code block, no prose.",
    maxTokens: 360,
  },
  bug_reasoning: {
    id: "bug_reasoning",
    name: "边界推理 + 极速诊断探针 ( 测不同 Effort 思考开销与智商 )",
    description: "给出一道带并发竞态与负数溢出隐患的 8 行函数，测试模型在各推理档位 (low/medium/high/xhigh) 下的思考 Token 消耗、TTFT 增幅以及能否一次抓准 2 个隐藏 Bug。",
    prompt:
      "Inspect this JS function:\n```js\nasync function transfer(db, from, to, amount) {\n  const a = await db.getBalance(from);\n  if (a >= amount) {\n    await db.setBalance(from, a - amount);\n    await db.setBalance(to, (await db.getBalance(to)) + amount);\n    return true;\n  }\n  return false;\n}\n```\nList the 2 critical bugs (1. race condition / non-atomic read-modify-write, 2. negative or NaN `amount` bypass) in 4 concise bullet lines, then output a 6-line fixed SQL transaction snippet.",
    maxTokens: 320,
  },
};

export function callerKey(env = process.env) {
  if (env.NOVADESK_API_KEY || env.NOVADESK_GATEWAY_KEY) {
    return env.NOVADESK_API_KEY || env.NOVADESK_GATEWAY_KEY;
  }
  try {
    const root = env.XDG_CONFIG_HOME
      ? join(env.XDG_CONFIG_HOME, "novadesk")
      : join(homedir(), ".config", "novadesk");
    const keys = JSON.parse(readFileSync(join(root, "caller-keys.json"), "utf8"));
    const match = Array.isArray(keys)
      ? keys.find((item) => item?.secret && item.name) || keys.find((item) => item?.secret)
      : null;
    if (match?.secret) return String(match.secret);
  } catch {
    // Desktop loopback requests normally don't need a caller key
  }
  return "";
}

export function gatewayHeaders(extra = {}) {
  const headers = {
    "content-type": "application/json",
    "user-agent": "novadesk-speed-lab/0.1.0",
    ...extra,
  };
  const key = callerKey();
  if (key) headers.authorization = `Bearer ${key}`;
  return headers;
}

export async function listGatewayModels(gateway = DEFAULT_GATEWAY) {
  const base = String(gateway || DEFAULT_GATEWAY).replace(/\/+$/, "");
  const res = await fetch(`${base}/v1/models`, {
    headers: gatewayHeaders(),
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => "");
    throw new Error(`无法从 NovaDesk 网关获取模型列表 (HTTP ${res.status}): ${txt.slice(0, 160)}`);
  }
  const body = await res.json();
  const raw = Array.isArray(body?.data) ? body.data : Array.isArray(body) ? body : [];
  return raw
    .map((m) => {
      const id = String(m?.id || "");
      const levels = Array.isArray(m?.reasoning_levels)
        ? m.reasoning_levels.map(String)
        : Array.isArray(m?.supported_reasoning_levels)
        ? m.supported_reasoning_levels.map((x) => String(x?.effort || x)).filter(Boolean)
        : [];
      const endpoints = Array.isArray(m?.native_endpoints) ? m.native_endpoints.map(String) : ["/v1/chat/completions"];
      return {
        id,
        name: String(m?.display_name || m?.novadesk_label || m?.name || id),
        label: String(m?.novadesk_label || m?.display_name || id),
        provider: id.includes("/") ? id.slice(0, id.indexOf("/")) : String(m?.owned_by || "auto"),
        reasoning: Boolean(m?.reasoning),
        efforts: levels.length ? levels : m?.reasoning ? ["low", "medium", "high"] : ["default"],
        endpoints,
        prefersResponses: endpoints.includes("/v1/responses"),
        pricing: m?.pricing || null,
      };
    })
    .filter((m) => m.id);
}

/**
 * Run a single streaming probe against NovaDesk Gateway.
 * Supports both `/v1/responses` (for native OpenAI/Codex models like gpt-6.1-sol/terra)
 * and `/v1/chat/completions` (for all models), capturing:
 * - firstEventMs (TTFT: first reasoning or content event)
 * - firstTextMs (First visible answer token)
 * - flowMs (Middle 80% byte flow window, scaled to 100%, matching NovaDesk's internal ttft.go)
 * - decodeTps (Streamed output tokens per second)
 * - inputTokens, outputTokens, reasoningTokens, cachedTokens
 */
export async function probeSingleTarget(
  target,
  {
    mode = "code_stream",
    protocol = "auto", // "auto" | "responses" | "chat"
    timeoutMs = 60_000,
    gateway = DEFAULT_GATEWAY,
    signal,
    onProgress,
  } = {}
) {
  const { model, effort = "default", prefersResponses = false } = target;
  const spec = PROBE_MODES[mode] || PROBE_MODES.code_stream;
  const useResponses =
    protocol === "responses" ||
    (protocol === "auto" && (prefersResponses || model.includes("gpt-")));

  const base = String(gateway || DEFAULT_GATEWAY).replace(/\/+$/, "");
  const started = performance.now();

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error("timeout")), timeoutMs);
  const onAbort = () => controller.abort(signal?.reason || new Error("cancelled"));
  if (signal?.aborted) onAbort();
  else signal?.addEventListener("abort", onAbort, { once: true });

  let firstEventMs = null;
  let firstTextMs = null;
  let lastTextMs = null;
  let text = "";
  let reasoningText = "";
  let usageInfo = null;
  const flowMarks = []; // { atMs, bytes }
  let totalContentBytes = 0;

  const markFlow = (atMs, byteLen) => {
    totalContentBytes += byteLen;
    if (flowMarks.length && Math.round(flowMarks[flowMarks.length - 1].atMs) === Math.round(atMs)) {
      flowMarks[flowMarks.length - 1].sum = totalContentBytes;
    } else {
      flowMarks.push({ atMs, sum: totalContentBytes });
    }
  };

  try {
    const endpoint = useResponses ? "/v1/responses" : "/v1/chat/completions";
    const reqBody = useResponses
      ? {
          model,
          input: spec.prompt,
          stream: true,
          max_output_tokens: spec.maxTokens,
          ...(effort && effort !== "default" ? { reasoning: { effort } } : {}),
        }
      : {
          model,
          messages: [{ role: "user", content: spec.prompt }],
          stream: true,
          stream_options: { include_usage: true },
          max_tokens: spec.maxTokens,
          temperature: 0.2,
          ...(effort && effort !== "default" ? { reasoning_effort: effort } : {}),
        };

    const res = await fetch(`${base}${endpoint}`, {
      method: "POST",
      headers: gatewayHeaders(),
      body: JSON.stringify(reqBody),
      signal: controller.signal,
    });

    if (!res.ok) {
      const errText = (await res.text().catch(() => "")).slice(0, 400);
      const err = new Error(`HTTP ${res.status}: ${errText || res.statusText}`);
      err.status = res.status;
      throw err;
    }
    if (!res.body) throw new Error("网关未返回可读流 (No response body)");

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let done = false;

    const processLine = (line) => {
      const clean = line.replace(/\r$/, "");
      if (!clean.startsWith("data:")) return;
      const dataStr = clean.slice(5).trim();
      if (!dataStr) return;
      if (dataStr === "[DONE]") {
        done = true;
        return;
      }
      let ev;
      try {
        ev = JSON.parse(dataStr);
      } catch {
        return;
      }

      if (ev?.error) {
        throw new Error(ev.error.message || JSON.stringify(ev.error));
      }

      const nowElapsed = performance.now() - started;

      if (useResponses) {
        // OpenAI /v1/responses SSE events
        const type = String(ev?.type || "");
        if (
          type.includes("reasoning") ||
          type === "response.output_item.added" ||
          type === "response.content_part.added"
        ) {
          if (firstEventMs === null) firstEventMs = nowElapsed;
          if (typeof ev.delta === "string") reasoningText += ev.delta;
        }
        if (type === "response.output_text.delta" && typeof ev.delta === "string" && ev.delta.length > 0) {
          if (firstEventMs === null) firstEventMs = nowElapsed;
          if (firstTextMs === null) firstTextMs = nowElapsed;
          lastTextMs = nowElapsed;
          text += ev.delta;
          markFlow(nowElapsed, Buffer.byteLength(ev.delta));
          onProgress?.({
            firstEventMs: Math.round(firstEventMs),
            firstTextMs: Math.round(firstTextMs),
            elapsedMs: Math.round(nowElapsed),
            chars: text.length,
            preview: text.slice(-100),
          });
        }
        if (type === "response.completed" && ev.response?.usage) {
          const u = ev.response.usage;
          usageInfo = {
            inputTokens: Number(u.input_tokens || 0),
            cachedTokens: Number(u.input_tokens_details?.cached_tokens || 0),
            outputTokens: Number(u.output_tokens || 0),
            reasoningTokens: Number(u.output_tokens_details?.reasoning_tokens || 0),
          };
        }
      } else {
        // OpenAI /v1/chat/completions SSE events
        const choice = ev?.choices?.[0];
        const delta = choice?.delta || {};
        const rPiece = delta.reasoning_content || delta.reasoning || "";
        const cPiece =
          typeof delta.content === "string"
            ? delta.content
            : Array.isArray(delta.content)
            ? delta.content.map((p) => p?.text || "").join("")
            : "";

        if (rPiece) {
          if (firstEventMs === null) firstEventMs = nowElapsed;
          reasoningText += rPiece;
        }
        if (cPiece) {
          if (firstEventMs === null) firstEventMs = nowElapsed;
          if (firstTextMs === null) firstTextMs = nowElapsed;
          lastTextMs = nowElapsed;
          text += cPiece;
          markFlow(nowElapsed, Buffer.byteLength(cPiece));
          onProgress?.({
            firstEventMs: Math.round(firstEventMs),
            firstTextMs: Math.round(firstTextMs),
            elapsedMs: Math.round(nowElapsed),
            chars: text.length,
            preview: text.slice(-100),
          });
        }
        if (ev?.usage) {
          const u = ev.usage;
          usageInfo = {
            inputTokens: Number(u.prompt_tokens || u.input_tokens || 0),
            cachedTokens: Number(
              u.prompt_tokens_details?.cached_tokens || u.cache_read_input_tokens || 0
            ),
            outputTokens: Number(u.completion_tokens || u.output_tokens || 0),
            reasoningTokens: Number(
              u.completion_tokens_details?.reasoning_tokens || u.reasoning_tokens || 0
            ),
          };
        }
      }
    };

    while (!done) {
      const { value, done: streamDone } = await reader.read();
      if (streamDone) break;
      buffer += decoder.decode(value, { stream: true });
      let nl;
      while ((nl = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, nl);
        buffer = buffer.slice(nl + 1);
        processLine(line);
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) {
      for (const line of buffer.split("\n")) processLine(line);
    }

    const totalMs = Math.round(performance.now() - started);
    const ttftMs = Math.round(firstEventMs ?? firstTextMs ?? totalMs);
    const fTextMs = Math.round(firstTextMs ?? ttftMs);
    const thinkMs = Math.max(0, fTextMs - ttftMs);

    // Estimate answer tokens if usage was not returned by relay
    const estAnswerTokens = Math.max(1, Math.round(Buffer.byteLength(text) / 3.6));
    const estReasoningTokens = reasoningText
      ? Math.round(Buffer.byteLength(reasoningText) / 3.6)
      : 0;

    const reasoningTokens = usageInfo?.reasoningTokens ?? estReasoningTokens;
    const rawOutTokens = usageInfo?.outputTokens ?? estAnswerTokens + reasoningTokens;
    // In OpenAI /v1/responses, output_tokens includes reasoning_tokens
    const answerTokens =
      rawOutTokens > reasoningTokens ? rawOutTokens - reasoningTokens : estAnswerTokens;

    // Compute middle 80% flowMs (matching NovaDesk ttft.go flowMs)
    let flowMs = 0;
    if (flowMarks.length >= 2 && totalContentBytes > 0) {
      const atShare = (share) => {
        for (const m of flowMarks) {
          if (m.sum * 100 >= totalContentBytes * share) return m.atMs;
        }
        return flowMarks[flowMarks.length - 1].atMs;
      };
      const span = atShare(90) - atShare(10);
      if (span > 20) flowMs = Math.round((span * 10) / 8);
    }

    const decodeWindowMs = Math.max(
      1,
      flowMs > 80 ? flowMs : Math.round((lastTextMs ?? totalMs) - fTextMs)
    );
    const decodeTps =
      decodeWindowMs >= 60
        ? Math.round(((answerTokens * 1000) / decodeWindowMs) * 10) / 10
        : 0;
    const e2eTps =
      totalMs > 0 ? Math.round((((answerTokens + reasoningTokens) * 1000) / totalMs) * 10) / 10 : 0;

    // Quality check for bug_reasoning mode
    let qualityNote = "输出正常";
    if (mode === "bug_reasoning") {
      const lower = text.toLowerCase();
      const hitRace = /race|atomic|transaction|lock|concurrent|for update|竞态|原子|事务/.test(lower);
      const hitNeg = /negative|nan|<= 0|< 0|amount|正数|负数|校验/.test(lower);
      if (hitRace && hitNeg) qualityNote = "✅ 满分命中 (竞态+负数边界全检出)";
      else if (hitRace || hitNeg) qualityNote = "⚠️ 仅检出 1 个漏洞 (漏边界)";
      else qualityNote = "❌ 未检出核心漏洞";
    }

    return {
      status: "ok",
      protocol: endpoint,
      ttftMs,
      firstTextMs: fTextMs,
      thinkMs,
      decodeWindowMs,
      totalMs,
      decodeTps,
      e2eTps,
      inputTokens: usageInfo?.inputTokens || 0,
      cachedTokens: usageInfo?.cachedTokens || 0,
      answerTokens,
      reasoningTokens,
      qualityNote,
      preview: text.trim().slice(0, 260),
    };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
}

export function createProbeRunner({ historyPath } = {}) {
  const storePath =
    historyPath ||
    join(homedir(), ".config", "novadesk", "speed-lab-history.json");

  let current = null;
  let controller = null;

  function loadHistory() {
    try {
      if (!existsSync(storePath)) return [];
      const data = JSON.parse(readFileSync(storePath, "utf8"));
      return Array.isArray(data) ? data.slice(0, 30) : [];
    } catch {
      return [];
    }
  }

  function saveRunToHistory(run) {
    try {
      const list = loadHistory();
      list.unshift(run);
      mkdirSync(dirname(storePath), { recursive: true });
      writeFileSync(storePath, JSON.stringify(list.slice(0, 25), null, 2), "utf8");
    } catch {
      // ignore storage errors
    }
  }

  function snapshot() {
    if (!current) return null;
    return {
      ...current,
      items: current.items.map((x) => ({ ...x })),
    };
  }

  return {
    snapshot,
    history: loadHistory,
    start({ targets, mode = "code_stream", protocol = "auto", concurrency = 4, timeoutMs = 60_000, gateway = DEFAULT_GATEWAY }) {
      if (current && current.status === "running") {
        const err = new Error("已有探针测试正在运行中，请等待完成或点击停止");
        err.code = "RUNNING";
        throw err;
      }
      if (!Array.isArray(targets) || !targets.length) {
        throw new Error("请至少选择一组 [模型 × 推理强度] 目标");
      }

      controller = new AbortController();
      const run = {
        id: randomUUID(),
        mode,
        modeName: PROBE_MODES[mode]?.name || mode,
        protocol,
        status: "running",
        startedAt: new Date().toISOString(),
        finishedAt: null,
        total: targets.length,
        completed: 0,
        recommendation: null,
        items: targets.map((t, idx) => ({
          id: `${t.model}#${t.effort || "default"}#${idx}`,
          model: t.model,
          name: t.name || t.model,
          effort: t.effort || "default",
          prefersResponses: Boolean(t.prefersResponses),
          status: "queued",
          ttftMs: null,
          firstTextMs: null,
          thinkMs: null,
          decodeWindowMs: null,
          totalMs: null,
          decodeTps: null,
          e2eTps: null,
          answerTokens: null,
          reasoningTokens: null,
          qualityNote: "",
          preview: "",
          error: "",
        })),
      };
      current = run;

      let nextIdx = 0;
      const workers = Array.from({ length: Math.min(concurrency, run.items.length) }, async () => {
        while (!controller.signal.aborted) {
          const idx = nextIdx++;
          if (idx >= run.items.length) return;
          const item = run.items[idx];
          item.status = "running";
          const itemStart = Date.now();
          try {
            const res = await probeSingleTarget(item, {
              mode,
              protocol,
              timeoutMs,
              gateway,
              signal: controller.signal,
              onProgress(prog) {
                item.ttftMs = prog.firstEventMs;
                item.firstTextMs = prog.firstTextMs;
                item.totalMs = prog.elapsedMs;
                item.preview = prog.preview;
              },
            });
            Object.assign(item, res);
          } catch (err) {
            item.status = controller.signal.aborted ? "cancelled" : "error";
            item.totalMs = Date.now() - itemStart;
            item.error = controller.signal.aborted
              ? "已手动取消"
              : String(err?.message || err).slice(0, 240);
          } finally {
            run.completed = run.items.filter((x) => !["queued", "running"].includes(x.status)).length;
          }
        }
      });

      Promise.all(workers)
        .then(() => {
          run.status = controller?.signal.aborted ? "cancelled" : "completed";
          run.finishedAt = new Date().toISOString();
          run.recommendation = computeRecommendation(run.items);
          saveRunToHistory(snapshot());
        })
        .finally(() => {
          controller = null;
        });

      return snapshot();
    },
    stop() {
      if (!controller || !current || current.status !== "running") return false;
      controller.abort(new Error("cancelled"));
      return true;
    },
  };
}

function computeRecommendation(items) {
  const okItems = items.filter((x) => x.status === "ok" && x.totalMs > 0);
  if (!okItems.length) return null;

  const rankingsByProfile = {};
  for (const [pid, prof] of Object.entries(WORKLOAD_PROFILES)) {
    rankingsByProfile[pid] = rankProbeCandidates(okItems, prof.weights, { profileId: pid });
  }

  // Default sweet spot uses agent_loop profile
  const rankedAgent = rankingsByProfile.agent_loop || [];
  const best = rankedAgent[0] || okItems[0];
  const fastestTtft = [...okItems].sort((a, b) => a.ttftMs - b.ttftMs)[0];
  const fastestTps = [...okItems].sort((a, b) => (b.decodeTps || 0) - (a.decodeTps || 0))[0];

  return {
    sweetSpot: {
      model: best.model,
      effort: best.effort,
      totalMs: best.totalMs,
      ttftMs: best.ttftMs,
      decodeTps: best.decodeTps,
      qualityNote: best.qualityNote,
      score: best.scores?.composite || 0,
      grade: best.scores?.grade || "A",
    },
    fastestTtft: {
      model: fastestTtft.model,
      effort: fastestTtft.effort,
      ttftMs: fastestTtft.ttftMs,
    },
    fastestTps: {
      model: fastestTps.model,
      effort: fastestTps.effort,
      decodeTps: fastestTps.decodeTps,
    },
    byProfile: Object.fromEntries(
      Object.entries(rankingsByProfile).map(([pid, list]) => [
        pid,
        list.slice(0, 3).map((x) => ({
          rank: x.rank,
          model: x.model,
          effort: x.effort,
          score: x.scores.composite,
          grade: x.scores.grade,
          ttftMs: x.ttftMs,
          totalMs: x.totalMs,
          decodeTps: x.decodeTps,
        })),
      ])
    ),
  };
}
