/**
 * AI 活动服务测试：记录字段、截断、环形淘汰、清空与订阅通知。
 */

import assert from "node:assert/strict";
import test from "node:test";
import { importTs } from "./helpers/ts-import.mjs";

/**
 * 创建一个内存态的 AI 活动服务实例。
 *
 * @returns {Promise<any>} 服务实例
 */
async function createService() {
  const { AiActivityService } = await importTs("daemon/src/services/aiActivity.ts");
  return new AiActivityService();
}

/** 成功调用应写入完整字段，并按时间从新到旧排列。 */
test("记录成功的工具调用", async () => {
  const activity = await createService();
  const entry = activity.add({
    tool: "run_query",
    client: "Trae",
    argsSummary: "select 1",
    sql: "select 1",
    connectionName: "本地数据库",
    durationMs: 12,
    rowCount: 1,
    success: true,
  });

  assert.equal(entry.tool, "run_query");
  assert.equal(entry.client, "Trae");
  assert.equal(entry.rowCount, 1);
  assert.equal(entry.success, true);

  activity.add({ tool: "list_tables", success: true });
  const list = activity.list();
  assert.equal(list.length, 2);
  assert.equal(list[0].tool, "list_tables");
});

/** 缺少客户端与工具名时应回退为可读默认值，避免页面出现空列。 */
test("缺失字段回退默认值", async () => {
  const activity = await createService();
  const entry = activity.add({ tool: "", success: false, error: "blocked" });

  assert.equal(entry.client, "MCP");
  assert.equal(entry.tool, "unknown");
  assert.equal(entry.durationMs, 0);
  assert.equal(entry.success, false);
  assert.equal(entry.error, "blocked");
});

/** 超长 SQL 与参数摘要应截断，避免单条记录占用过多内存。 */
test("超长 SQL 截断保存", async () => {
  const activity = await createService();
  const entry = activity.add({
    tool: "run_query",
    argsSummary: "x".repeat(1000),
    sql: "y".repeat(20_000),
    success: true,
  });

  assert.equal(entry.argsSummary.length, 401);
  assert.equal(entry.sql.length, 10_001);
});

/** 超过上限时应丢弃最旧的记录，保持环形缓冲。 */
test("超过上限淘汰最旧记录", async () => {
  const activity = await createService();
  const { MAX_AI_ACTIVITY } = await importTs("daemon/src/services/aiActivity.ts");
  for (let index = 0; index < MAX_AI_ACTIVITY + 5; index += 1) {
    activity.add({ tool: `tool-${index}`, success: true });
  }

  const list = activity.list();
  assert.equal(list.length, MAX_AI_ACTIVITY);
  assert.equal(list[0].tool, `tool-${MAX_AI_ACTIVITY + 4}`);
  assert.equal(list.at(-1).tool, "tool-5");
});

/** 清空后快照应为空，且仍保持可继续写入。 */
test("清空活动记录", async () => {
  const activity = await createService();
  activity.add({ tool: "run_query", success: true });
  activity.clear();

  assert.deepEqual(activity.snapshot(), { entries: [], pending: [] });

  activity.add({ tool: "list_tables", success: true });
  assert.equal(activity.list().length, 1);
});

/** 每次写入都应通知订阅者，取消订阅后不再收到通知。 */
test("订阅变更并取消订阅", async () => {
  const activity = await createService();
  const seen = [];
  const off = activity.onDidChange(snapshot => { seen.push(snapshot.entries.length); });

  activity.add({ tool: "run_query", success: true });
  activity.add({ tool: "list_tables", success: true });
  assert.deepEqual(seen, [1, 2]);

  off();
  activity.add({ tool: "list_schemas", success: true });
  assert.deepEqual(seen, [1, 2]);
});

/** 单个订阅者抛错不应影响其他订阅者，也不应中断写入。 */
test("订阅者异常隔离", async () => {
  const activity = await createService();
  let received = 0;
  activity.onDidChange(() => { throw new Error("listener failed"); });
  activity.onDidChange(() => { received += 1; });

  assert.doesNotThrow(() => { activity.add({ tool: "run_query", success: true }); });
  assert.equal(received, 1);
});

/** 记录只保存在内存中，新建实例应为空，符合不持久化的约定。 */
test("记录不跨实例保留", async () => {
  const activity = await createService();
  activity.add({ tool: "run_query", success: true });
  assert.equal(activity.list().length, 1);

  const fresh = await createService();
  assert.deepEqual(fresh.list(), []);
});
