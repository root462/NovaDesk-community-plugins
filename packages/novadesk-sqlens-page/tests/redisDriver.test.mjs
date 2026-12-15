/**
 * Redis 驱动回复映射测试：状态消息、批量字符串、SCAN/XINFO 结构与分词。
 */

import assert from "node:assert/strict";
import test from "node:test";
import { importTs } from "./helpers/ts-import.mjs";

/**
 * 创建驱动实例并暴露私有方法用于单元测试。
 *
 * @returns {Promise<any>} RedisDriver 实例
 */
async function createDriver() {
  const { RedisDriver } = await importTs("daemon/src/core/drivers/RedisDriver.ts");
  return new RedisDriver();
}

/** 状态类命令返回消息，批量字符串命令返回表格行。 */
test("区分状态回复与批量字符串回复", async () => {
  const driver = await createDriver();
  const set = driver.formatReply("SET", ["k", "v"], "OK");
  assert.deepEqual(set.messages, ["OK"]);
  assert.deepEqual(set.rows, []);

  const get = driver.formatReply("GET", ["k"], "v1");
  assert.deepEqual(get.messages, []);
  assert.deepEqual(get.rows, [["v1"]]);
  assert.equal(get.columns[0].normalizedType, "string");

  const type = driver.formatReply("TYPE", ["k"], "hash");
  assert.deepEqual(type.rows, [["hash"]]);

  const xadd = driver.formatReply("XADD", ["s", "*", "a", "1"], "1700000000000-0");
  assert.deepEqual(xadd.rows, [["1700000000000-0"]]);
});

/** 数字字符串必须保持字符串类型，避免数据失真。 */
test("数字字符串不转整数", async () => {
  const driver = await createDriver();
  const res = driver.formatReply("HGET", ["h", "a"], "1");
  assert.deepEqual(res.rows, [["1"]]);
  assert.equal(typeof res.rows[0][0], "string");
  assert.equal(res.columns[0].normalizedType, "string");
});

/** SET ... GET 返回旧值，应作为数据行而非状态消息。 */
test("SET GET 返回旧值", async () => {
  const driver = await createDriver();
  const res = driver.formatReply("SET", ["k", "v2", "GET"], "v1");
  assert.deepEqual(res.rows, [["v1"]]);
  assert.deepEqual(res.messages, []);
});

/** INFO 文本解析为字段/值两列。 */
test("INFO 解析为字段值行", async () => {
  const driver = await createDriver();
  const res = driver.formatReply("INFO", ["server"], "# Server\r\nredis_version:7.4.12\r\nuptime_in_days:3\r\n");
  assert.deepEqual(res.columns.map(c => c.name), ["field", "value"]);
  assert.deepEqual(res.rows, [["redis_version", "7.4.12"], ["uptime_in_days", "3"]]);
});

/** SCAN 返回游标与 key 两列，不把数组序列化为字符串。 */
test("SCAN 返回游标与 key", async () => {
  const driver = await createDriver();
  const res = driver.formatReply("SCAN", ["0"], ["6", ["a", "b"]]);
  assert.deepEqual(res.columns.map(c => c.name), ["cursor", "key"]);
  assert.deepEqual(res.rows, [["6", "a"], ["6", "b"]]);
});

/** HSCAN 返回游标、字段、值三列。 */
test("HSCAN 返回字段值对", async () => {
  const driver = await createDriver();
  const res = driver.formatReply("HSCAN", ["h", "0"], ["0", ["f1", "v1", "f2", "v2"]]);
  assert.deepEqual(res.columns.map(c => c.name), ["cursor", "field", "value"]);
  assert.deepEqual(res.rows, [["0", "f1", "v1"], ["0", "f2", "v2"]]);
});

/** XINFO STREAM 为扁平数组，应展开为字段/值两列。 */
test("XINFO STREAM 展开字段值", async () => {
  const driver = await createDriver();
  const raw = ["length", 1, "radix-tree-keys", 1, "groups", 0];
  const res = driver.formatReply("XINFO", ["STREAM", "s"], raw);
  assert.deepEqual(res.columns.map(c => c.name), ["field", "value"]);
  assert.deepEqual(res.rows, [["length", "1"], ["radix-tree-keys", "1"], ["groups", "0"]]);
});

/** XINFO GROUPS 每个条目是扁平数组，应展开为组名/字段/值。 */
test("XINFO GROUPS 展开条目", async () => {
  const driver = await createDriver();
  const raw = [["name", "g1", "consumers", 0, "pending", 0], ["name", "g2", "consumers", 1]];
  const res = driver.formatReply("XINFO", ["GROUPS", "s"], raw);
  assert.deepEqual(res.columns.map(c => c.name), ["name", "field", "value"]);
  assert.deepEqual(res.rows, [
    ["g1", "name", "g1"],
    ["g1", "consumers", "0"],
    ["g1", "pending", "0"],
    ["g2", "name", "g2"],
    ["g2", "consumers", "1"],
  ]);
});

/** XRANGE 返回 id 与字段 JSON，嵌套数组不直接进表格。 */
test("XRANGE 返回 id 与字段", async () => {
  const driver = await createDriver();
  const raw = [["1-0", ["a", "1", "b", "2"]]];
  const res = driver.formatReply("XRANGE", ["s", "-", "+"], raw);
  assert.deepEqual(res.columns.map(c => c.name), ["id", "fields"]);
  assert.deepEqual(res.rows, [["1-0", '{"a":"1","b":"2"}']]);
});

/** WITHSCORES 大小写不敏感，仍成对输出。 */
test("ZRANGE WITHSCORES 成对", async () => {
  const driver = await createDriver();
  const res = driver.formatReply("ZRANGE", ["z", "0", "-1", "withscores"], ["m1", "1.5", "m2", "2.5"]);
  assert.deepEqual(res.columns.map(c => c.name), ["member", "score"]);
  assert.deepEqual(res.rows, [["m1", "1.5"], ["m2", "2.5"]]);
});

/** 分词保留显式空字符串与引号内空格。 */
test("分词保留空字符串与引号内容", async () => {
  const driver = await createDriver();
  assert.deepEqual(driver.tokenize('SET k ""'), ["SET", "k", ""]);
  assert.deepEqual(driver.tokenize('SET k "hello world"'), ["SET", "k", "hello world"]);
  assert.deepEqual(driver.tokenize("SET k 'a b'"), ["SET", "k", "a b"]);
  assert.deepEqual(driver.tokenize('SET k "a\\"b"'), ["SET", "k", 'a"b']);
  assert.deepEqual(driver.tokenize("  GET   k  "), ["GET", "k"]);
  assert.deepEqual(driver.tokenize(""), []);
});

/** PING 是状态回复，CLIENT 数据类子命令按数据返回。 */
test("PING 与 CLIENT 子命令分类", async () => {
  const driver = await createDriver();
  assert.deepEqual(driver.formatReply("PING", [], "PONG").messages, ["PONG"]);
  assert.deepEqual(driver.formatReply("CLIENT", ["GETNAME"], "sqlens").rows, [["sqlens"]]);
  assert.deepEqual(driver.formatReply("CLIENT", ["SETNAME", "x"], "OK").messages, ["OK"]);
});

/** 脚本与函数类命令必须归入危险类别，避免绕过命令检查。 */
test("EVAL/SCRIPT/FUNCTION 归为危险命令", async () => {
  const { classifyRedisCommand } = await importTs("daemon/src/core/redisCommands.ts");
  for (const cmd of ["EVAL", "EVALSHA", "EVAL_RO", "EVALSHA_RO", "SCRIPT", "FUNCTION", "FCALL", "FCALL_RO"]) {
    assert.equal(classifyRedisCommand(cmd.toLowerCase()), "danger", cmd);
  }
  assert.equal(classifyRedisCommand("GET k"), "read");
  assert.equal(classifyRedisCommand("SET k v"), "write");
});

/** 键列表视图只生成删除与 TTL 命令，不生成 SQL。 */
test("键列表编辑生成 UNLINK 与 EXPIRE", async () => {
  const driver = await createDriver();
  const plan = driver.planRedisEdits({ kind: "keys" }, [
    { status: "deleted", data: ["gone", "string", -1, 1], original: ["gone", "string", -1, 1], changedCols: [] },
    { status: "modified", data: ["stay", "string", 60, 1], original: ["stay", "string", -1, 1], changedCols: [2] },
    { status: "modified", data: ["keep", "string", -1, 1], original: ["keep", "string", 60, 1], changedCols: [2] },
  ], ["key", "type", "ttl", "size"]);
  assert.deepEqual(plan.commands, [
    ["UNLINK", "gone"],
    ["EXPIRE", "stay", "60"],
    ["PERSIST", "keep"],
  ]);
  assert.equal(plan.applied, 3);
});

/** 编码表名应还原为单键条目目标。 */
test("rk 表名还原键与类型", async () => {
  const driver = await createDriver();
  const { encodeRedisKeyTable } = await importTs("daemon/src/core/drivers/redisTableEncoding.ts");
  const target = driver.resolveEditTarget(encodeRedisKeyTable("hash", "h:1"));
  assert.deepEqual(target, { kind: "entries", type: "hash", key: "h:1" });
});

/** 前端以 schema=分组、table=键名提交时也应识别类型。 */
test("分组 schema 与键名解析为条目目标", async () => {
  const driver = await createDriver();
  assert.deepEqual(driver.resolveEditTarget("h:1", "Hashes"), { kind: "entries", type: "hash", key: "h:1" });
  assert.deepEqual(driver.resolveEditTarget("Lists", "Lists"), { kind: "keys" });
});

/** 哈希字段改名应写入新字段并删除旧字段。 */
test("哈希字段改名与删除", async () => {
  const driver = await createDriver();
  const plan = driver.planRedisEdits({ kind: "entries", type: "hash", key: "h" }, [
    { status: "modified", data: ["new", "v", -1], original: ["old", "v", -1], changedCols: [0] },
    { status: "deleted", data: ["gone", "v", -1], original: ["gone", "v", -1], changedCols: [] },
  ], ["field", "value", "ttl"]);
  assert.deepEqual(plan.commands, [
    ["HSET", "h", "new", "v"],
    ["HDEL", "h", "old"],
    ["HDEL", "h", "gone"],
  ]);
  assert.equal(plan.applied, 2);
});

/** 列表删除按索引使用占位值，避免重复元素被误删。 */
test("列表按索引精确删除", async () => {
  const driver = await createDriver();
  const plan = driver.planRedisEdits({ kind: "entries", type: "list", key: "l" }, [
    { status: "deleted", data: [1, "dup", -1], original: [1, "dup", -1], changedCols: [] },
  ], ["index", "value", "ttl"]);
  assert.equal(plan.commands.length, 2);
  assert.deepEqual(plan.commands[0].slice(0, 3), ["LSET", "l", "1"]);
  assert.deepEqual(plan.commands[1].slice(0, 3), ["LREM", "l", "1"]);
  assert.equal(plan.commands[0][3], plan.commands[1][3]);
});

/** 集合与有序集合支持成员改名、分数修改与删除。 */
test("集合与有序集合编辑", async () => {
  const driver = await createDriver();
  const setPlan = driver.planRedisEdits({ kind: "entries", type: "set", key: "s" }, [
    { status: "modified", data: ["y2", -1], original: ["y", -1], changedCols: [0] },
    { status: "deleted", data: ["x", -1], original: ["x", -1], changedCols: [] },
  ], ["member", "ttl"]);
  assert.deepEqual(setPlan.commands, [
    ["SADD", "s", "y2"],
    ["SREM", "s", "y"],
    ["SREM", "s", "x"],
  ]);

  const zsetPlan = driver.planRedisEdits({ kind: "entries", type: "zset", key: "z" }, [
    { status: "modified", data: ["m1", "9", -1], original: ["m1", "1.5", -1], changedCols: [1] },
    { status: "deleted", data: ["m2", "2.5", -1], original: ["m2", "2.5", -1], changedCols: [] },
  ], ["member", "score", "ttl"]);
  assert.deepEqual(zsetPlan.commands, [
    ["ZADD", "z", "9", "m1"],
    ["ZREM", "z", "m2"],
  ]);
});

/** 流条目支持新增与按 ID 删除。 */
test("流条目新增与删除", async () => {
  const driver = await createDriver();
  const plan = driver.planRedisEdits({ kind: "entries", type: "stream", key: "st" }, [
    { status: "added", data: ["*", '{"name":"bob"}', -1], original: [], changedCols: [] },
    { status: "deleted", data: ["1-0", "{}", -1], original: ["1-0", "{}", -1], changedCols: [] },
  ], ["id", "fields", "ttl"]);
  assert.deepEqual(plan.commands, [
    ["XADD", "st", "*", "name", "bob"],
    ["XDEL", "st", "1-0"],
  ]);
});

/** 预览文本与执行共用规划结果，且不生成 SQL 语句。 */
test("预览输出 Redis 命令", async () => {
  const driver = await createDriver();
  const preview = driver.previewRowEdits(
    "rk:" + Buffer.from("hash\u0000h:1").toString("base64url"),
    [{ status: "modified", data: ["f", "a b", -1], original: ["f", "a", -1], changedCols: [1] }],
    ["field", "value", "ttl"],
    ["field"],
  );
  assert.equal(preview.count, 1);
  assert.match(preview.text, /HSET h:1 f "a b"/);
  assert.doesNotMatch(preview.text, /UPDATE/);
});

/** 页面传入 dbN 名称或纯数字时都能解析为 Redis 库索引。 */
test("数据库名称解析为库索引", async () => {
  const driver = await createDriver();
  assert.equal(driver.parseDbIndex("db1"), 1);
  assert.equal(driver.parseDbIndex("3"), 3);
  assert.equal(driver.parseDbIndex("DB2"), 2);
  assert.equal(driver.parseDbIndex(""), 0);
  assert.equal(driver.parseDbIndex("abc"), 0);
});

/** 流条目视图必须返回 ioredis 数组中的真实 ID，供网格删除使用。 */
test("流条目 ID 取数组首元素", async () => {
  const driver = await createDriver();
  driver.ensureConnected = () => {};
  driver.client = {
    ttl: async () => -1,
    xrange: async () => [["1700000000000-0", ["name", "alice"]]],
  };
  const data = await driver.getEntryList("stream", "s:1", 0, 100);
  assert.equal(data.result.rows[0][0], "1700000000000-0");
  assert.equal(data.result.rows[0][1], JSON.stringify({ name: "alice" }));
});
