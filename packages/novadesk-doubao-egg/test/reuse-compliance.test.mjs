// SPDX-FileCopyrightText: 2026 novadesk-doubao-egg contributors
// SPDX-License-Identifier: AGPL-3.0-only
// REUSE 3.3 合规回归：把 `reuse lint` 的结果钉进测试，避免文件增删后悄悄漂移。
// reuse 未安装时跳过（不阻塞本地开发），但 CI 里应装上。
import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {existsSync,readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {dirname, join} from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

const hasReuse = (() => {
  try {
    execFileSync('reuse', ['--version'], {stdio: 'ignore'});
    return true;
  } catch {
    return false;
  }
})();

test('REUSE 3.3 合规（reuse lint 退出 0 且零违规）', {skip: !hasReuse ? 'reuse CLI 未安装' : false}, () => {
  let out = '';
  let code = 0;
  try {
    out = execFileSync('reuse', ['lint'], {cwd: root, encoding: 'utf-8'});
  } catch (e) {
    out = String(e.stdout || '') + String(e.stderr || '');
    code = e.status ?? 1;
  }
  assert.equal(code, 0, 'reuse lint 应退出 0，实际 ' + code + '\n' + out.slice(-2000));
  for (const line of ['Bad licenses: 0', 'Missing licenses: 0', 'Unused licenses: 0',
                      'Read errors: 0', 'Invalid SPDX License Expressions: 0']) {
    assert.ok(out.includes(line), '缺少零违规证据：' + line);
  }
  assert.ok(out.includes('compliant with version 3.3'), '应输出 3.3 合规结论');
});

test('LICENSES/ 与根 LICENSE 口径一致', () => {
  const a = join(root, 'LICENSE');
  const b = join(root, 'LICENSES', 'AGPL-3.0-only.txt');
  assert.ok(existsSync(a), 'LICENSE 缺失');
  assert.ok(existsSync(b), 'LICENSES/AGPL-3.0-only.txt 缺失');
  assert.equal(readFileSync(a, 'utf-8'), readFileSync(b, 'utf-8'), '两份许可文本应逐字节一致');
});
