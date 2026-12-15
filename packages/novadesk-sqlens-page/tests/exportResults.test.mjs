/**
 * 查询结果导出测试：确认文件真实落盘、格式正确且不覆盖已有文件。
 */

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { importTs } from './helpers/ts-import.mjs';

/**
 * 创建导出服务与独立临时目录。
 *
 * @returns {Promise<{service:any,directory:string,cleanup:Function}>} 测试上下文
 */
async function createContext() {
  const { ExportResultsService } = await importTs('daemon/src/services/exportResults.ts');
  const directory = mkdtempSync(join(tmpdir(), 'sqlens-export-'));
  return {
    service: new ExportResultsService(),
    directory,
    cleanup: () => rmSync(directory, { recursive: true, force: true }),
  };
}

/** CSV 导出应写入真实文件，并按标准规则转义。 */
test("CSV 导出写入磁盘并转义特殊字符", async () => {
  const { service, directory, cleanup } = await createContext();
  try {
    const file = service.save({
      format: 'csv',
      columns: ['id', 'name', 'note'],
      rows: [
        [1, 'Alice', 'a,b'],
        [2, 'Bob "B"', 'line\nbreak'],
        [3, null, { ok: true }],
      ],
      tableName: 'users',
    }, directory);

    assert.equal(file.filename, 'users.csv');
    assert.equal(file.path, join(directory, 'users.csv'));
    assert.equal(file.rowCount, 3);
    assert.ok(existsSync(file.path));
    const text = readFileSync(file.path, 'utf8');
    assert.equal(text, [
      'id,name,note',
      '1,Alice,"a,b"',
      '2,"Bob ""B""","line\nbreak"',
      '3,,"{""ok"":true}"',
    ].join('\r\n'));
    assert.equal(file.bytes, Buffer.byteLength(text, 'utf8'));
  } finally {
    cleanup();
  }
});

/** JSON 导出应生成列名到值的对象数组。 */
test("JSON 导出保留列名与空值", async () => {
  const { service, directory, cleanup } = await createContext();
  try {
    const file = service.save({
      format: 'json',
      columns: ['id', 'name'],
      rows: [[1, 'Alice'], [2, null]],
      tableName: 'users',
    }, directory);

    assert.equal(file.filename, 'users.json');
    const records = JSON.parse(readFileSync(file.path, 'utf8'));
    assert.deepEqual(records, [
      { id: 1, name: 'Alice' },
      { id: 2, name: null },
    ]);
  } finally {
    cleanup();
  }
});

/** SQL 导出应生成可直接执行的 INSERT 语句。 */
test("SQL 导出生成 INSERT 语句", async () => {
  const { service, directory, cleanup } = await createContext();
  try {
    const file = service.save({
      format: 'sql',
      columns: ['id', 'name'],
      rows: [[1, "O'Reilly"], [2, null]],
      tableName: 'users',
    }, directory);

    assert.equal(file.filename, 'users.sql');
    assert.equal(
      readFileSync(file.path, 'utf8'),
      "INSERT INTO users (id, name) VALUES (1, 'O''Reilly');\nINSERT INTO users (id, name) VALUES (2, NULL);",
    );
  } finally {
    cleanup();
  }
});

/** 重复导出同名结果时应生成新文件，避免覆盖已有内容。 */
test("重复导出不覆盖已有文件", async () => {
  const { service, directory, cleanup } = await createContext();
  try {
    const first = service.save({ format: 'csv', columns: ['id'], rows: [[1]], tableName: 'events' }, directory);
    const second = service.save({ format: 'csv', columns: ['id'], rows: [[2]], tableName: 'events' }, directory);

    assert.equal(first.filename, 'events.csv');
    assert.equal(second.filename, 'events (1).csv');
    assert.notEqual(first.path, second.path);
    assert.equal(readFileSync(first.path, 'utf8'), 'id\r\n1');
    assert.equal(readFileSync(second.path, 'utf8'), 'id\r\n2');
  } finally {
    cleanup();
  }
});

/** 表名包含路径分隔符时应写入临时目录内的安全文件名。 */
test("非法表名不会写出目标目录", async () => {
  const { service, directory, cleanup } = await createContext();
  try {
    const file = service.save({
      format: 'csv',
      columns: ['id'],
      rows: [[1]],
      tableName: '../../evil name',
    }, directory);

    assert.equal(file.directory, directory);
    assert.equal(file.filename, 'evil_name.csv');
    assert.ok(file.path.startsWith(directory));
  } finally {
    cleanup();
  }
});

/** 页面预序列化文本应直接写盘，并保留安全文件名。 */
test("预序列化导出写入指定文件名", async () => {
  const { service, directory, cleanup } = await createContext();
  try {
    const file = service.save({
      filename: 'result-20261210.xml',
      text: '<rows><row id="1"/></rows>',
    }, directory);

    assert.equal(file.filename, 'result-20261210.xml');
    assert.equal(readFileSync(file.path, 'utf8'), '<rows><row id="1"/></rows>');
    assert.equal(file.bytes, Buffer.byteLength('<rows><row id="1"/></rows>', 'utf8'));
  } finally {
    cleanup();
  }
});

/** 页面文件名带路径或未知扩展名时应收敛到下载目录内的文本文件。 */
test("预序列化导出清理路径与扩展名", async () => {
  const { service, directory, cleanup } = await createContext();
  try {
    const file = service.save({
      filename: '../../evil.sh',
      text: 'payload',
    }, directory);

    assert.equal(file.filename, 'evil.sh.txt');
    assert.ok(file.path.startsWith(directory));
  } finally {
    cleanup();
  }
});

/** 图表 PNG 应按二进制写入磁盘，并保留 PNG 文件头。 */
test("PNG 导出写入二进制文件", async () => {
  const { service, directory, cleanup } = await createContext();
  try {
    const dataUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const file = service.save({ filename: 'chart.png', base64: dataUrl }, directory);

    assert.equal(file.filename, 'chart.png');
    assert.equal(file.rowCount, 0);
    assert.ok(existsSync(file.path));
    const buffer = readFileSync(file.path);
    assert.deepEqual([...buffer.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    assert.equal(file.bytes, buffer.length);
  } finally {
    cleanup();
  }
});

/** 非 PNG data URL 或损坏的 base64 不应写入下载目录。 */
test("PNG 导出拒绝非法内容", async () => {
  const { service, directory, cleanup } = await createContext();
  try {
    assert.throws(
      () => service.save({ filename: 'chart.png', base64: 'data:image/jpeg;base64,/9j/4AAQ' }, directory),
      /PNG data URL/,
    );
    assert.throws(
      () => service.save({ filename: 'chart.png', base64: 'data:image/png;base64,bm90LWEtcG5n' }, directory),
      /PNG 文件头/,
    );
    assert.throws(
      () => service.save({
        filename: 'chart.txt',
        base64: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      }, directory),
      /\.png/,
    );
  } finally {
    cleanup();
  }
});

/** 复制图片只写入系统剪贴板，不在下载目录留下文件。 */
test("PNG 复制写入系统剪贴板且不落盘", async () => {
  if (process.platform !== 'darwin') { return; }
  const { service, directory, cleanup } = await createContext();
  try {
    const dataUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const before = spawnSync('/usr/bin/osascript', ['-e', 'clipboard info'], { encoding: 'utf8' });
    const file = service.save({ clipboard: true, filename: 'chart.png', base64: dataUrl }, directory);
    const after = spawnSync('/usr/bin/osascript', ['-e', 'clipboard info'], { encoding: 'utf8' });

    assert.equal(file.copiedToClipboard, true);
    assert.equal(file.bytes, Buffer.from(dataUrl.split(',')[1], 'base64').length);
    assert.equal(existsSync(file.path), false);
    assert.equal(before.status, 0);
    assert.equal(after.status, 0);
    assert.match(after.stdout, /PNGf/);
  } finally {
    cleanup();
  }
});
