/**
 * 收藏 SQL 服务测试：读写位置、文件格式、重名规则、重命名与删除。
 *
 * 每个用例都注入临时根目录，避免触碰真实的 ~/.config/sqlens。
 */

import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { importTs } from "./helpers/ts-import.mjs";

const roots = [];

/**
 * 创建使用临时目录的收藏服务。
 *
 * @returns {Promise<{service:any,root:string}>} 服务实例与收藏根目录
 */
async function createService() {
  const { SavedQueryService } = await importTs("daemon/src/services/savedQueries.ts");
  const root = mkdtempSync(join(tmpdir(), "sqlens-saved-queries-"));
  roots.push(root);
  return { service: new SavedQueryService(root), root };
}

/** 收藏目录不存在时应返回空列表，而不是创建目录或报错。 */
test("收藏目录缺失时返回空列表", async () => {
  const { service } = await createService();
  assert.deepEqual(await service.list(), []);
  assert.deepEqual(await service.listQueries("missing"), []);
});

/** 新建收藏应写入连接子目录，并保留 sqlens-vscode 的头部格式。 */
test("新建收藏写入连接目录与标准头部", async () => {
  const { service, root } = await createService();
  const query = await service.create("conn-1", "测试连接", "日常查询", "SELECT 1;");

  assert.equal(query.connectionId, "conn-1");
  assert.equal(query.name, "日常查询");
  assert.equal(query.sql.trim(), "SELECT 1;");
  assert.ok(query.updatedAt > 0);

  const file = join(root, "conn-1", "日常查询.sql");
  assert.equal(
    readFileSync(file, "utf8"),
    "-- 日常查询\n-- Connection: 测试连接\n\nSELECT 1;\n",
  );

  const groups = await service.list();
  assert.equal(groups.length, 1);
  assert.equal(groups[0].connectionId, "conn-1");
  assert.equal(groups[0].queries[0].name, "日常查询");
  assert.equal(groups[0].queries[0].sql.trim(), "SELECT 1;");
});

/** 同名收藏应自动追加序号，不能覆盖已有文件。 */
test("同名收藏自动追加序号", async () => {
  const { service, root } = await createService();
  const first = await service.create("conn-1", "测试连接", "日报", "SELECT 1;");
  const second = await service.create("conn-1", "测试连接", "日报", "SELECT 2;");

  assert.equal(first.name, "日报");
  assert.equal(second.name, "日报 2");
  assert.equal(readFileSync(join(root, "conn-1", "日报.sql"), "utf8").includes("SELECT 1;"), true);
  assert.equal(readFileSync(join(root, "conn-1", "日报 2.sql"), "utf8").includes("SELECT 2;"), true);
});

/** 列表应按文件名排序，并忽略非 .sql 文件。 */
test("列表按名称排序并忽略非 SQL 文件", async () => {
  const { service, root } = await createService();
  await service.create("conn-1", "测试连接", "beta", "SELECT 2;");
  await service.create("conn-1", "测试连接", "alpha", "SELECT 1;");
  writeFileSync(join(root, "conn-1", "notes.txt"), "ignore", "utf8");

  const queries = await service.listQueries("conn-1");
  assert.deepEqual(queries.map(query => query.name), ["alpha", "beta"]);
});

/** 历史收藏可能没有头部注释，读取时应原样返回正文。 */
test("兼容没有头部注释的历史收藏", async () => {
  const { service, root } = await createService();
  mkdirSync(join(root, "legacy"), { recursive: true });
  writeFileSync(join(root, "legacy", "旧查询.sql"), "SELECT 2;\n", "utf8");

  const queries = await service.listQueries("legacy");
  assert.equal(queries.length, 1);
  assert.equal(queries[0].name, "旧查询");
  assert.equal(queries[0].sql.trim(), "SELECT 2;");
});

/** 重命名应移动文件，覆盖正文应保留连接头部。 */
test("重命名与覆盖正文", async () => {
  const { service, root } = await createService();
  await service.create("conn-1", "测试连接", "old", "SELECT 1;");
  const updated = await service.update("conn-1", "old", "SELECT 3;");
  assert.equal(updated.sql.trim(), "SELECT 3;");

  const renamed = await service.rename("conn-1", "old", "new");
  assert.equal(renamed.name, "new");
  assert.equal(existsSync(join(root, "conn-1", "old.sql")), false);
  assert.equal(existsSync(join(root, "conn-1", "new.sql")), true);

  const content = readFileSync(join(root, "conn-1", "new.sql"), "utf8");
  assert.match(content, /^-- old\n-- Connection: 测试连接\n\nSELECT 3;\n$/);
  assert.equal((await service.read("conn-1", "new")).sql.trim(), "SELECT 3;");
});

/** 删除应只移除目标文件。 */
test("删除收藏文件", async () => {
  const { service, root } = await createService();
  await service.create("conn-1", "测试连接", "临时", "SELECT 1;");
  await service.remove("conn-1", "临时");

  assert.equal(existsSync(join(root, "conn-1", "临时.sql")), false);
  assert.deepEqual(await service.listQueries("conn-1"), []);
});

/** 连接 ID 与已存在的文件名不得越出收藏根目录。 */
test("拒绝越出收藏根目录的路径", async () => {
  const { service, root } = await createService();

  await assert.rejects(() => service.listQueries("../escape"), /非法的连接 ID/);
  await assert.rejects(() => service.create("../escape", "测试连接", "query", "SELECT 1;"), /非法的连接 ID/);
  await assert.rejects(() => service.read("conn-1", "../escape"), /非法的收藏名称/);
  await assert.rejects(() => service.remove("conn-1", "../../escape"), /非法的收藏名称/);

  const sanitized = await service.create("conn-1", "测试连接", "../escape", "SELECT 1;");
  assert.equal(sanitized.name, "..-escape");
  assert.equal(readFileSync(join(root, "conn-1", "..-escape.sql"), "utf8").includes("SELECT 1;"), true);
  assert.equal(existsSync(join(root, "..", "escape.sql")), false);
});

/** 删除临时目录，避免测试残留。 */
test.after(() => {
  for (const root of roots) {
    rmSync(root, { recursive: true, force: true });
  }
});
