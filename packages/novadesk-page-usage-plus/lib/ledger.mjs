// novadesk 的本机账本 ~/.config/novadesk/usage.jsonl。
//
// 用账本补齐请求耗时和生图（operation=generate_content）。
// 原因：
//   1. 网关的 requests 接口没有 operation 过滤，generate_content 的行落在
//      purpose=unmarked（数万行），翻页不可行；
//   2. 账本里 generate_content 的行没有重复（每行一个 route_id），计数可信；
//   3. 汇总的次数和费用仍走网关，账本只计算未汇总的计时项。
import { createReadStream } from "node:fs";
import { readFile, stat } from "node:fs/promises";

const cache = new Map(); // path -> { mtimeMs, size, rows }

export async function imageGenerations(file) {
  let st;
  try {
    st = await stat(file);
  } catch {
    return { rows: [], error: "没有找到 novadesk 的用量账本" };
  }
  const hit = cache.get(file);
  if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) return { rows: hit.rows };

  let text;
  try {
    text = await readFile(file, "utf8");
  } catch (err) {
    return { rows: [], error: `读不了用量账本：${err?.message || err}` };
  }

  const rows = [];
  for (const line of text.split("\n")) {
    // 先做字符串筛，省掉 5 万多行的 JSON.parse
    if (!line || line.indexOf('"generate_content"') < 0) continue;
    let o;
    try {
      o = JSON.parse(line);
    } catch {
      continue;
    }
    if (o?.operation !== "generate_content") continue;
    rows.push({
      t: o.t,
      model: o.model || "",
      provider: o.provider || "",
      agent: o.agent || "",
      ms: Number(o.ms) || 0,
      status: Number(o.status) || 0,
      err: o.err || "",
      kind: o.model && /video/i.test(o.model) ? "video" : "image",
    });
  }
  cache.set(file, { mtimeMs: st.mtimeMs, size: st.size, rows });
  return { rows };
}

function outputTiming(row) {
  const { ms, out, ttft_ms: first, first_text_ms: text = 0, first_reasoning_ms: thinking = 0, reasoning = 0, flow_ms: flow = 0 } = row;
  if (!(first > 0 && out > 0) || reasoning > out || (row.reasoning_hidden && !text && !thinking)) return null;

  // 流式推理从较早的首个输出开始计时。推理过程不可见时，只统计可计时的正文。
  const answerOnly = reasoning > 0 && !(thinking > 0);
  const tokens = answerOnly ? out - reasoning : out;
  const start = answerOnly ? text : thinking > 0 ? Math.min(thinking, first) : first;
  const answerMs = ms - (reasoning > 0 && text > 0 ? text : first);
  const elapsed = ms - start;
  if (!(start > 0 && tokens > 0 && elapsed >= 100)) return null;

  // 与 NovaDesk 的速度判定一致，排除聚合后一次发出的内容。
  const rate = tokens * 1000 / elapsed;
  const held = (flow > 0 && flow * 4 < answerMs) || (elapsed < 1000 && start > elapsed * 4);
  const burstAfterReasoning = reasoning > 0 && text > first &&
    (out - reasoning) * (text - first) > 20 * reasoning * answerMs;
  return rate > 10_000 || held || burstAfterReasoning ? null : { tokens, elapsed, rate };
}

export async function requestTiming(file, { from, to }, cleared = []) {
  let durationMs = 0;
  let timedOutput = 0;
  let outputMs = 0;
  let fastest = 0;
  let slowest = Infinity;
  const pendingFailures = new Map();
  const skipSources = new Set(["probe", "mcp", "search"]);

  function includeLine(line) {
    let row;
    try { row = JSON.parse(line); } catch { return; }
    if (!row || row.handed_on || skipSources.has(row.source)) return;
    const at = Date.parse(row.t);
    if (!(at >= from && at <= to)) return;
    const route = Number.isSafeInteger(row.route_id) && row.route_id > 0 ? row.route_id : null;
    // 老账本的失败尝试可能没有 handed_on。后续行接手后，整条调用只计一次。
    if (route !== null) pendingFailures.delete(route);
    if (!(Number.isFinite(row.ms) && row.ms > 0) || cleared.some((mark) => at <= mark.at &&
        (mark.model ? mark.provider === row.provider && mark.model === row.model : !mark.provider))) return;

    const failed = Boolean(row.err) || row.status >= 400;
    if (failed && route !== null) {
      pendingFailures.set(route, row.ms);
      return;
    }
    durationMs += row.ms;
    if (failed || row.canceled) return;
    const sample = outputTiming(row);
    if (!sample) return;
    timedOutput += sample.tokens;
    outputMs += sample.elapsed;
    fastest = Math.max(fastest, sample.rate);
    slowest = Math.min(slowest, sample.rate);
  }

  try {
    let tail = "";
    for await (const chunk of createReadStream(file, { encoding: "utf8" })) {
      const lines = (tail + chunk).split("\n");
      tail = lines.pop();
      for (const line of lines) if (line) includeLine(line);
    }
  } catch {
    return null;
  }
  for (const ms of pendingFailures.values()) durationMs += ms;

  return {
    durationMs: durationMs || null,
    fastest: outputMs ? fastest : null,
    slowest: outputMs ? slowest : null,
    average: outputMs ? timedOutput * 1000 / outputMs : null,
  };
}

export function clearLedgerCache() {
  cache.clear();
}
