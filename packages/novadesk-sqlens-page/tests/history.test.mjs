/**
 * 执行历史服务测试：持久化、合并、截断与删除。
 */

import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { importTs } from './helpers/ts-import.mjs';

/**
 * 创建使用临时文件的 HistoryService。
 *
 * @returns {Promise<{history:any,file:string}>} 服务实例与历史文件
 */
async function createHistory() {
  const { HistoryService } = await importTs("daemon/src/services/history.ts");
  const dir = mkdtempSync(join(tmpdir(), "sqlens-history-"));
  const file = join(dir, "history.json");
  return { history: new HistoryService(file), file };
}

/** 文件不存在时应返回空列表，不创建目录。 */
test("历史文件缺失时返回空列表", async () => {
  const { history } = await createHistory();
  assert.deepEqual(history.list(), []);
});

/** 追加记录后应写入文件，并按时间从新到旧排列。 */
test("追加历史并持久化", async () => {
  const { history, file } = await createHistory();
  const first = history.add({ sql: "select 1", at: 1000, rows: 1 });
  const second = history.add({ sql: "select 2", at: 2000, rows: 2 });

  assert.equal(first.length, 1);
  assert.equal(second[0].sql, "select 2");
  assert.equal(second[1].sql, "select 1");
  assert.equal(JSON.parse(readFileSync(file, "utf8")).length, 2);
});

/** 连续相同 SQL 应合并为一条，并更新统计字段。 */
test("连续相同 SQL 合并为一条", async () => {
  const { history } = await createHistory();
  history.add({ sql: "select 1", at: 1000, ms: 10 });
  const items = history.add({ sql: "select 1", at: 2000, ms: 30, rows: 5 });

  assert.equal(items.length, 1);
  assert.equal(items[0].at, 2000);
  assert.equal(items[0].ms, 30);
  assert.equal(items[0].rows, 5);
});

/** 超长 SQL 应截断到上限，避免历史文件无限增长。 */
test("超长 SQL 截断保存", async () => {
  const { history } = await createHistory();
  const { MAX_HISTORY_SQL_LENGTH } = await importTs("daemon/src/services/history.ts");
  const items = history.add({ sql: "x".repeat(MAX_HISTORY_SQL_LENGTH + 50) });
  assert.equal(items[0].sql.length, MAX_HISTORY_SQL_LENGTH);
});

/** 替换与删除应按 id 生效。 */
test("替换与删除历史", async () => {
  const { history } = await createHistory();
  history.replace([
    { id: "a", sql: "select 1", at: 1000 },
    { id: "b", sql: "select 2", at: 2000 },
  ]);
  assert.deepEqual(history.list().map(item => item.id), ["b", "a"]);

  const afterRemove = history.remove("b");
  assert.deepEqual(afterRemove.map(item => item.id), ["a"]);

  history.clear();
  assert.deepEqual(history.list(), []);
});
