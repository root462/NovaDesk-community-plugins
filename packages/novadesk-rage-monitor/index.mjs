// NovaDesk plugin backend: page snapshot, tools and real-time hooks.
// The page never talks to the network; it reads page/data.js written here.

import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { api, writeSnapshot } from "./daemon.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const pageFile = join(here, "page", "data.js");
const sourceIds = ["claude_code", "codex", "antigravity", "qoder", "deepseek_harness", "pi", "gemini_cli", "opencode", "claude_ai", "chatgpt", "novadesk"];

let timer = null;

async function publish() {
  try {
    const [summary, status] = await Promise.all([
      api("/api/summary", { query: { period: "90d", top_cases: 3, redact: "1" } }),
      api("/api/status"),
    ]);
    for (const item of summary.top_cases || []) delete item.text;
    writeSnapshot(pageFile, {
      generated: new Date().toISOString(),
      ok: true,
      data: summary,
      status: { last_scan: status.last_scan },
    });
  } catch (error) {
    writeSnapshot(pageFile, {
      generated: new Date().toISOString(),
      ok: false,
      fault: {
        state: "后台未连接",
        notice: String(error?.message || error).slice(0, 300),
      },
    });
  }
}

const args = (properties, required = []) => ({
  type: "object",
  properties,
  ...(required.length ? { required } : {}),
  additionalProperties: false,
});

export const RageMonitorPlugin = async (input, options) => {
  const seconds = Number(options?.refreshSeconds);
  const interval = Number.isFinite(seconds) ? Math.min(300, Math.max(5, seconds)) : 15;
  publish();
  timer = setInterval(publish, interval * 1000);
  timer.unref?.();

  return {
    tool: {
      rage_status: {
        description:
          "AI Rage Monitor 的破防指数、事件数、模型榜、来源和最近一次案发。默认近 7 天，可按 period（today/7d/30d/90d/all）和 sources 筛选。数据来自本机 SQLite，不上传。",
        args: args({
          period: { type: "string", description: "today / 7d / 30d / 90d / all，默认 7d" },
          sources: { type: "string", description: "逗号分隔来源，留空表示全部来源" },
        }),
        execute: (value = {}) =>
          api("/api/summary", {
            query: {
              compact: "1",
              range: value?.period || "7d",
              sources: value?.sources,
              top_cases: 5,
            },
          }),
      },
      rage_search: {
        description:
          "按关键词搜索本机 AI 对话和案发，返回片段、模型、时间、分数和消息 id。多个词用空格分隔表示同时包含；semantic=true 时按本地相似度排序。",
        args: args(
          {
            query: { type: "string", minLength: 1 },
            period: { type: "string", description: "7d / 30d / 90d / all，默认 all" },
            source: {
              type: "string",
              enum: sourceIds,
            },
            events_only: { type: "boolean", default: false },
            semantic: { type: "boolean", default: false },
            limit: { type: "integer", minimum: 1, maximum: 30, default: 10 },
          },
          ["query"],
        ),
        execute: (value) =>
          api("/api/search", {
            query: {
              q: value.query,
              period: value.period || "all",
              source: value.source,
              events_only: value.events_only ? 1 : 0,
              semantic: value.semantic ? 1 : 0,
              limit: value.limit || 10,
            },
          }),
      },
      rage_case: {
        description:
          "按消息 id 取案发上下文。默认遮蔽邮箱、电话、链接和本地路径；用户明确要原文才传 raw=true。",
        args: args(
          {
            id: { type: "string", minLength: 1 },
            context: { type: "integer", minimum: 0, maximum: 6, default: 2 },
            raw: { type: "boolean", default: false },
          },
          ["id"],
        ),
        execute: (value) =>
          api("/api/case", {
            query: {
              id: value.id,
              context: value.context ?? 2,
              redact: value.raw ? 0 : 1,
            },
          }),
      },
      rage_compare: {
        description:
          "模型/来源破防率对比，带样本量和 95% 区间；也可看 AI 认错/防御后下一轮的破防率。不要只看排名，要同时看 n。",
        args: args({
          period: { type: "string", default: "30d", description: "today / 7d / 30d / 90d / all" },
          date_from: { type: "string", description: "自定义开始日期 YYYY-MM-DD" },
          date_to: { type: "string", description: "自定义结束日期 YYYY-MM-DD" },
          source: {
            type: "string",
            enum: sourceIds,
          },
          sources: { type: "string", description: "逗号分隔多来源筛选" },
          min_model_n: { type: "integer", minimum: 1, default: 50 },
        }),
        async execute(value) {
          const data = await api("/api/summary", {
            query: {
              range: value.date_from || value.date_to ? "custom" : (value.period || "30d"),
              from: value.date_from,
              to: value.date_to,
              sources: value.sources || value.source,
              top_cases: 0,
            },
          });
          return {
            period: data.period_label,
            human_messages: data.human_messages,
            events: data.events,
            rate: data.rate,
            models: (data.models || []).filter(
              (item) => item.messages >= (value.min_model_n || 50) || !item.min_met,
            ),
            sources: data.sources,
            transition: data.transition,
          };
        },
      },
      rage_scan: {
        description:
          "显式扫描已适配的本地会话。只在用户要求刷新数据时调用；会写本机 SQLite。",
        args: args({
          sources: { type: "string", description: "逗号分隔；留空使用本地服务的默认来源" },
          reset: { type: "boolean", default: false },
        }),
        async execute(value = {}) {
          const result = await api("/api/scan", {
            method: "POST",
            body: {
              sources: value.sources,
              reset: Boolean(value.reset),
            },
            timeout: 120000,
          });
          await publish();
          return result;
        },
      },
    },
  };
};
