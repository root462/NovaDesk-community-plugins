/**
 * 仪表盘服务测试：创建、追加、删除、持久化与损坏文件回退。
 */

import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { importTs } from "./helpers/ts-import.mjs";

/**
 * 创建使用临时文件的 DashboardService。
 *
 * @returns {Promise<{dashboards:any,file:string}>} 服务实例与仪表盘文件
 */
async function createService() {
  const { DashboardService } = await importTs("daemon/src/services/dashboard.ts");
  const dir = mkdtempSync(join(tmpdir(), "sqlens-dashboard-"));
  const file = join(dir, "dashboards.json");
  return { dashboards: new DashboardService(file), file };
}

/** 文件缺失时应返回空列表。 */
test("仪表盘文件缺失时返回空列表", async () => {
  const { dashboards } = await createService();
  assert.deepEqual(dashboards.list(), []);
});

/** 新建仪表盘后应立即落盘，并可被新实例读取。 */
test("新建仪表盘并持久化", async () => {
  const { dashboards, file } = await createService();
  const dashboard = dashboards.create("运营概览");

  assert.equal(dashboard.name, "运营概览");
  assert.deepEqual(dashboard.widgets, []);

  const raw = JSON.parse(readFileSync(file, "utf8"));
  assert.equal(raw.version, 1);
  assert.equal(raw.dashboards.length, 1);
  assert.equal(raw.dashboards[0].id, dashboard.id);

  const { DashboardService } = await importTs("daemon/src/services/dashboard.ts");
  assert.deepEqual(new DashboardService(file).list(), [dashboard]);
});

/** 空名称应回退为默认名称。 */
test("新建仪表盘时名称留空使用默认值", async () => {
  const { dashboards } = await createService();
  assert.equal(dashboards.create("   ").name, "Dashboard");
});

/** 追加卡片不应覆盖已有内容，且保留图表配置。 */
test("追加卡片保留已有内容与图表配置", async () => {
  const { dashboards, file } = await createService();
  const dashboard = dashboards.create("销售");
  dashboards.addWidget(dashboard.id, {
    title: "订单表",
    connectionId: "c1",
    sql: "select * from orders",
    kind: "table",
  });
  const updated = dashboards.addWidget(dashboard.id, {
    title: "订单趋势",
    connectionId: "c1",
    sql: "select day, amount from orders",
    kind: "line",
    x: "day",
    y: ["amount"],
  });

  assert.equal(updated.widgets.length, 2);
  assert.equal(updated.widgets[0].title, "订单表");
  assert.equal(updated.widgets[1].kind, "line");
  assert.equal(updated.widgets[1].x, "day");
  assert.deepEqual(updated.widgets[1].y, ["amount"]);
  assert.equal(JSON.parse(readFileSync(file, "utf8")).dashboards[0].widgets.length, 2);
});

/** 未知卡片类型应回退为表格，缺少 SQL 的卡片应被丢弃。 */
test("卡片字段归一化", async () => {
  const { dashboards } = await createService();
  const dashboard = dashboards.create("归一化");
  const updated = dashboards.addWidget(dashboard.id, {
    title: "",
    connectionId: "c1",
    sql: "select 1",
    kind: "radar",
  });
  assert.equal(updated.widgets[0].kind, "table");
  assert.equal(updated.widgets[0].title, "Query");
});

/** 删除卡片后应落盘，刷新后仍然生效。 */
test("删除卡片并持久化", async () => {
  const { dashboards, file } = await createService();
  const dashboard = dashboards.create("删除");
  const added = dashboards.addWidget(dashboard.id, {
    title: "卡片",
    connectionId: "c1",
    sql: "select 1",
    kind: "table",
  });
  const widgetId = added.widgets[0].id;

  const removed = dashboards.removeWidget(dashboard.id, widgetId);
  assert.equal(removed.widgets.length, 0);

  const { DashboardService } = await importTs("daemon/src/services/dashboard.ts");
  assert.equal(new DashboardService(file).get(dashboard.id).widgets.length, 0);
});

/** 删除不存在的卡片应保持原状。 */
test("删除不存在的卡片保持原状", async () => {
  const { dashboards } = await createService();
  const dashboard = dashboards.create("幂等");
  dashboards.addWidget(dashboard.id, {
    title: "卡片",
    connectionId: "c1",
    sql: "select 1",
    kind: "table",
  });
  const updated = dashboards.removeWidget(dashboard.id, "missing");
  assert.equal(updated.widgets.length, 1);
});

/** 仪表盘不存在时追加与删除均返回 undefined。 */
test("仪表盘不存在时返回 undefined", async () => {
  const { dashboards } = await createService();
  assert.equal(dashboards.addWidget("missing", { sql: "select 1" }), undefined);
  assert.equal(dashboards.removeWidget("missing", "w1"), undefined);
  assert.equal(dashboards.remove("missing"), false);
});

/** 文件损坏时应回退为空列表，且不影响后续写入。 */
test("损坏文件回退为空列表", async () => {
  const { dashboards, file } = await createService();
  writeFileSync(file, "{ not json");
  assert.deepEqual(dashboards.list(), []);

  const dashboard = dashboards.create("恢复");
  assert.equal(dashboard.name, "恢复");
  assert.equal(JSON.parse(readFileSync(file, "utf8")).dashboards.length, 1);
});
