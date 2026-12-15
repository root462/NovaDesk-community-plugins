/**
 * 连接管理测试：新增、脱敏、密码保留与清除、删除钩子。
 *
 * 每个用例注入内存存储，避免读写真实的 ~/.config/sqlens。
 */

import assert from "node:assert/strict";
import test from "node:test";
import { importTs } from "./helpers/ts-import.mjs";

/**
 * 创建使用内存存储的管理服务。
 *
 * @param {Array<object>} [initial] 初始连接配置
 * @returns {Promise<{service:any,store:{items:Array<object>},deleted:Array<string>}>}
 *   服务、存储与删除钩子记录
 */
async function createService(initial = []) {
  const { ConnectionAdminService } = await importTs("daemon/src/services/connectionAdmin.ts");
  const store = {
    items: structuredClone(initial),
    load() {
      return structuredClone(this.items);
    },
    save(connections) {
      this.items = structuredClone(connections);
    },
  };
  const deleted = [];
  const service = new ConnectionAdminService(store, async id => {
    deleted.push(id);
  });
  return { service, store, deleted };
}

/** 新增连接应生成 id、补齐默认端口，且响应不含密码。 */
test("新增连接生成 id 与默认端口并脱敏", async () => {
  const { service, store } = await createService();
  const created = await service.create({
    name: "本地库",
    type: "mysql",
    host: "127.0.0.1",
    username: "root",
    password: "secret",
  });

  assert.match(created.id, /^[0-9a-f-]{36}$/);
  assert.equal(created.port, 3306);
  assert.equal(created.hasPassword, true);
  assert.equal("password" in created, false);
  assert.equal(store.items.length, 1);
  assert.equal(store.items[0].password, "secret");
});

/** 新增连接允许使用空密码。 */
test("新增连接允许空密码", async () => {
  const { service, store } = await createService();
  const created = await service.create({
    name: "无密码库",
    type: "mysql",
    host: "127.0.0.1",
    password: "",
  });

  assert.equal(created.hasPassword, false);
  assert.equal(store.items[0].password, "");
});

/** 编辑时留空密码应保留原值，显式 null 才清空。 */
test("编辑时空密码保留原值，null 清空", async () => {
  const { service, store } = await createService([{
    id: "conn-1",
    name: "旧名称",
    type: "mysql",
    host: "127.0.0.1",
    port: 3306,
    username: "root",
    password: "saved",
    database: "",
    ssl: { mode: "preferred" },
    ssh: {
      enabled: false,
      host: "",
      port: 22,
      username: "",
      authMethod: "password",
      password: "ssh-saved",
      passphrase: "phrase-saved",
    },
    options: {},
    tags: [],
    createdAt: 1,
    updatedAt: 1,
  }]);

  await service.update("conn-1", { name: "新名称", password: "" });
  assert.equal(store.items[0].password, "saved");
  assert.equal(store.items[0].ssh.password, "ssh-saved");
  assert.equal(store.items[0].ssh.passphrase, "phrase-saved");
  assert.equal(store.items[0].name, "新名称");

  await service.update("conn-1", { password: null, ssh: { password: null, passphrase: null } });
  assert.equal(store.items[0].password, undefined);
  assert.equal(store.items[0].ssh.password, undefined);
  assert.equal(store.items[0].ssh.passphrase, undefined);
});

/** 编辑时修改端口等字段应同步更新 updatedAt。 */
test("编辑连接更新端口与时间戳", async () => {
  const { service, store } = await createService([{
    id: "conn-1",
    name: "库",
    type: "postgresql",
    host: "127.0.0.1",
    port: 5432,
    username: "postgres",
    ssl: { mode: "preferred" },
    ssh: { enabled: false, host: "", port: 22, username: "", authMethod: "password" },
    options: {},
    tags: [],
    createdAt: 1,
    updatedAt: 1,
  }]);

  const updated = await service.update("conn-1", { port: "6432" });
  assert.equal(updated.port, 6432);
  assert.ok(store.items[0].updatedAt > 1);
});

/** SQLite 缺少文件路径时应给出明确错误。 */
test("SQLite 缺少文件路径时报错", async () => {
  const { service } = await createService();
  await assert.rejects(
    service.create({ name: "本地文件", type: "sqlite" }),
    /SQLite 连接需要填写数据库文件路径/,
  );
});

/** SQLite 应把 filepath 同步到 database。 */
test("SQLite 同步 filepath 与 database", async () => {
  const { service } = await createService();
  const created = await service.create({
    name: "本地文件",
    type: "sqlite",
    filepath: "/tmp/demo.db",
  });
  assert.equal(created.filepath, "/tmp/demo.db");
  assert.equal(created.database, "/tmp/demo.db");
});

/** 删除连接前应调用断开钩子，并从存储中移除。 */
test("删除连接调用断开钩子", async () => {
  const { service, store, deleted } = await createService([{
    id: "conn-1",
    name: "库",
    type: "mysql",
    host: "127.0.0.1",
    port: 3306,
    username: "root",
    ssl: { mode: "preferred" },
    ssh: { enabled: false, host: "", port: 22, username: "", authMethod: "password" },
    options: {},
    tags: [],
    createdAt: 1,
    updatedAt: 1,
  }]);

  await service.remove("conn-1");
  assert.deepEqual(deleted, ["conn-1"]);
  assert.equal(store.items.length, 0);
});

/** 不存在的连接应返回明确错误。 */
test("读取与删除不存在的连接报错", async () => {
  const { service } = await createService();
  assert.throws(() => service.get("missing"), /Connection not found/);
  await assert.rejects(service.remove("missing"), /Connection not found/);
});

/** 公共配置不得泄露任何密码或口令字段。 */
test("列表与单条配置不返回凭据", async () => {
  const { service } = await createService([{
    id: "conn-1",
    name: "库",
    type: "mysql",
    host: "127.0.0.1",
    port: 3306,
    username: "root",
    password: "secret",
    ssl: { mode: "preferred" },
    ssh: {
      enabled: true,
      host: "jump",
      port: 22,
      username: "ops",
      authMethod: "password",
      password: "ssh-secret",
      passphrase: "phrase",
    },
    options: {},
    tags: [],
    createdAt: 1,
    updatedAt: 1,
  }]);

  const listed = service.list()[0];
  const single = service.get("conn-1");
  for (const item of [listed, single]) {
    assert.equal("password" in item, false);
    assert.equal("password" in item.ssh, false);
    assert.equal("passphrase" in item.ssh, false);
    assert.equal(item.hasPassword, true);
    assert.equal(item.ssh.hasPassword, true);
    assert.equal(item.ssh.hasPassphrase, true);
  }
});
