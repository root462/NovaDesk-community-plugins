/**
 * 连接导入导出测试：导出脱敏、导入预览、重名与重复 id 处理、URI 生成。
 *
 * 使用内存存储，避免读写真实的 ~/.config/sqlens/connections.json。
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import { importTs } from './helpers/ts-import.mjs';

/** 构造一条完整的连接配置，便于各用例复用。 */
function connection(overrides = {}) {
  return {
    id: 'conn-1',
    name: '生产订单库',
    type: 'mysql',
    host: '10.0.0.8',
    port: 3306,
    username: 'root',
    password: 'secret',
    database: 'orders',
    ssl: { mode: 'preferred' },
    ssh: {
      enabled: false,
      host: '',
      port: 22,
      username: '',
      authMethod: 'password',
      password: 'ssh-secret',
      passphrase: 'phrase-secret',
    },
    options: {
      charset: 'utf8mb4',
      sqlensProjectConfig: '/tmp/project/.sqlens.json',
      sqlensWorkspaceRoot: '/tmp/project',
      sqlensSourceFile: '/tmp/project/.env',
    },
    tags: ['prod'],
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

/** 创建使用内存存储的导入导出服务。 */
async function createService(initial = []) {
  const { ConnectionTransferService } = await importTs('daemon/src/services/connectionTransfer.ts');
  const store = {
    items: structuredClone(initial),
    load() {
      return structuredClone(this.items);
    },
    save(connections) {
      this.items = structuredClone(connections);
    },
  };
  return { service: new ConnectionTransferService(store), store };
}

/** 默认导出应剥离全部凭据与工作区绑定字段。 */
test('导出默认剥离密码与工作区字段', async () => {
  const { service } = await createService([connection()]);
  const result = service.exportConnections([], false);
  const payload = JSON.parse(result.content);

  assert.equal(result.count, 1);
  assert.equal(payload.includePasswords, false);
  assert.equal(payload.connections[0].password, undefined);
  assert.equal(payload.connections[0].ssh.password, undefined);
  assert.equal(payload.connections[0].ssh.passphrase, undefined);
  assert.equal(payload.connections[0].options.sqlensProjectConfig, undefined);
  assert.equal(payload.connections[0].options.sqlensWorkspaceRoot, undefined);
  assert.equal(payload.connections[0].options.sqlensSourceFile, undefined);
  assert.equal(payload.connections[0].options.charset, 'utf8mb4');
});

/** 明确要求时才导出明文密码。 */
test('显式包含密码时保留明文', async () => {
  const { service } = await createService([connection()]);
  const payload = JSON.parse(service.exportConnections(['conn-1'], true).content);

  assert.equal(payload.includePasswords, true);
  assert.equal(payload.connections[0].password, 'secret');
  assert.equal(payload.connections[0].ssh.password, 'ssh-secret');
  assert.equal(payload.connections[0].ssh.passphrase, 'phrase-secret');
});

/** 没有连接或指定 id 不存在时应拒绝导出。 */
test('空列表导出报错', async () => {
  const { service } = await createService();
  assert.throws(() => service.exportConnections([], false), /没有可导出的连接/);
  assert.throws(() => service.exportConnections(['missing'], false), /没有可导出的连接/);
});

/** 导入预览只返回 hasPassword，不返回任何密码文本。 */
test('导入预览不泄露密码', async () => {
  const { service } = await createService();
  const text = JSON.stringify({
    version: 1,
    source: 'sqlens',
    connections: [connection()],
  });
  const preview = service.previewImport(text);

  assert.equal(preview.error, undefined);
  assert.equal(preview.items.length, 1);
  assert.equal(preview.items[0].hasPassword, true);
  assert.equal(JSON.stringify(preview).includes('secret'), false);
  assert.equal('password' in preview.items[0], false);
});

/** 无法识别的文本应返回明确错误。 */
test('无法识别的导入文本返回错误', async () => {
  const { service } = await createService();
  const preview = service.previewImport('not a connection');
  assert.ok(preview.error);
  assert.equal(preview.items.length, 0);
});

/** 导入时应丢弃 enc: 凭据、重新生成重复 id，并给重名连接追加序号。 */
test('导入处理加密凭据、重复 id 与重名', async () => {
  const { service, store } = await createService([
    connection({ id: 'existing', name: '生产订单库' }),
  ]);
  const text = JSON.stringify({
    version: 1,
    source: 'sqlens',
    connections: [
      connection({ id: 'existing', name: '生产订单库', password: 'enc:v1:abc' }),
    ],
  });

  const count = service.commitImport(text, [{ index: 0, group: '新分组' }]);
  assert.equal(count, 1);
  assert.equal(store.items.length, 2);

  const imported = store.items[1];
  assert.notEqual(imported.id, 'existing');
  assert.equal(imported.name, '生产订单库 (2)');
  assert.equal(imported.group, '新分组');
  assert.equal(imported.password, undefined);
});

/** 提交时允许覆盖名称，并跳过不存在的索引。 */
test('导入支持改名并跳过无效索引', async () => {
  const { service, store } = await createService();
  const text = JSON.stringify({
    connections: [connection({ id: 'incoming', name: '旧名称' })],
  });

  const count = service.commitImport(text, [
    { index: 0, name: '新名称' },
    { index: 9, name: '不存在' },
  ]);
  assert.equal(count, 1);
  assert.equal(store.items[0].name, '新名称');
});

/** 导入后的连接应带上新的时间戳。 */
test('导入写入新的创建与更新时间', async () => {
  const { service, store } = await createService();
  const text = JSON.stringify({ connections: [connection({ createdAt: 1, updatedAt: 1 })] });
  service.commitImport(text, [{ index: 0 }]);

  assert.ok(store.items[0].createdAt > 1);
  assert.ok(store.items[0].updatedAt > 1);
});

/** URI 默认不含密码，显式要求时才包含。 */
test('生成连接 URI 默认不含密码', async () => {
  const { service } = await createService([connection()]);
  assert.equal(
    service.connectionUri('conn-1'),
    'mysql://root@10.0.0.8/orders',
  );
  assert.equal(
    service.connectionUri('conn-1', true),
    'mysql://root:secret@10.0.0.8/orders',
  );
});

/** SQLite URI 使用文件路径，IPv6 主机自动加方括号。 */
test('SQLite 与 IPv6 URI 格式正确', async () => {
  const { service } = await createService([
    connection({
      id: 'sqlite-1',
      name: '本地文件',
      type: 'sqlite',
      host: '',
      port: 0,
      username: '',
      database: '/tmp/demo.db',
      filepath: '/tmp/demo.db',
    }),
    connection({
      id: 'ipv6-1',
      name: 'IPv6 库',
      type: 'postgresql',
      host: '2001:db8::1',
      port: 5432,
      username: 'postgres',
      database: 'demo',
    }),
  ]);

  assert.equal(service.connectionUri('sqlite-1'), 'sqlite:///tmp/demo.db');
  assert.equal(service.connectionUri('ipv6-1'), 'postgres://postgres@[2001:db8::1]/demo');
});
