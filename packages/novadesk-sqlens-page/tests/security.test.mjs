/**
 * AI 查询安全策略测试：只读、单语句、写操作范围与危险语句拦截。
 */

import assert from "node:assert/strict";
import test from "node:test";
import { importTs } from "./helpers/ts-import.mjs";

/**
 * 创建安全策略实例。
 *
 * @returns {Promise<object>} SecurityGuard 实例
 */
async function createGuard() {
  const { SecurityGuard } = await importTs("daemon/src/core/mcp/SecurityGuard.ts");
  return new SecurityGuard();
}

/** 只读模式允许 SELECT，拒绝任何写语句。 */
test("只读模式只放行查询", async () => {
  const guard = await createGuard();
  assert.equal(guard.validate("select * from users", { readOnly: true, allowWrite: false }).ok, true);
  assert.equal(guard.validate("show tables", { readOnly: true, allowWrite: false }).ok, true);

  const update = guard.validate("update users set name = 'a' where id = 1", { readOnly: true, allowWrite: false });
  assert.equal(update.ok, false);
  assert.match(update.reason, /Read-only mode/);
});

/** SQL 工具一次只允许一条语句。 */
test("拒绝多条 SQL 语句", async () => {
  const guard = await createGuard();
  const result = guard.validate("select 1; select 2", { readOnly: true, allowWrite: false });
  assert.equal(result.ok, false);
  assert.match(result.reason, /Multiple statements/);
});

/** UPDATE/DELETE 缺少 WHERE 时即使开启写权限也拒绝。 */
test("写操作必须带 WHERE 条件", async () => {
  const guard = await createGuard();
  const unbounded = guard.validate("delete from users", { readOnly: false, allowWrite: true });
  assert.equal(unbounded.ok, false);
  assert.match(unbounded.reason, /without a WHERE clause/);

  const bounded = guard.validate("delete from users where id = 1", { readOnly: false, allowWrite: true });
  assert.equal(bounded.ok, true);
});

/** 未开启写权限时 INSERT/UPDATE 均被拒绝。 */
test("写权限关闭时拒绝写语句", async () => {
  const guard = await createGuard();
  const result = guard.validate("insert into users (id) values (1)", { readOnly: false, allowWrite: false });
  assert.equal(result.ok, false);
  assert.match(result.reason, /Write statements are not allowed/);
});

/** DROP/TRUNCATE 等危险语句无论开关如何都拒绝。 */
test("危险语句无条件拒绝", async () => {
  const guard = await createGuard();
  for (const sql of ["drop table users", "truncate table users", "select * from users into outfile '/tmp/a'"]) {
    const result = guard.validate(sql, { readOnly: false, allowWrite: true, allowDdl: true });
    assert.equal(result.ok, false, sql);
  }
});

/** DDL 由 allowDdl 独立控制，不要求同时开启 allowWrite。 */
test("DDL 受 allowDdl 控制", async () => {
  const guard = await createGuard();
  const denied = guard.validate("create table t (id int)", { readOnly: false, allowWrite: true, allowDdl: false });
  assert.equal(denied.ok, false);

  const allowed = guard.validate("create table t (id int)", { readOnly: false, allowWrite: false, allowDdl: true });
  assert.equal(allowed.ok, true);
});

/** 非 SQL 驱动应使用各自的分类器：Redis 写命令在只读模式下被拒绝。 */
test("Redis 命令按驱动分类", async () => {
  const guard = await createGuard();
  assert.equal(guard.validate("GET user:1", { readOnly: true, allowWrite: false, driverType: "redis" }).ok, true);
  const result = guard.validate("SET user:1 name", { readOnly: true, allowWrite: false, driverType: "redis" });
  assert.equal(result.ok, false);
});

/** 敏感列掩码应保留列名，只替换值。 */
test("敏感列掩码", async () => {
  const guard = await createGuard();
  const result = guard.maskRows(
    ["id", "password", "api_key"],
    [[1, "secret", "abc"], [2, null, ""]],
  );
  assert.deepEqual(result.rows, [[1, "***", "***"], [2, null, ""]]);
  assert.equal(result.maskedCount, 2);
});
