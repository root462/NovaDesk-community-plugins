// 发布前需要真实仓库元数据；不登录、不上传。 / Require real metadata before publishing; no login/upload.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url)));
assert.match(pkg.repository?.url ?? '', /^git\+https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\.git$/, 'Set the actual GitHub repository URL before publication. / 发布前填写真实仓库地址。');
assert.ok(!/OWNER|YOUR[-_]?NAME|example/i.test(pkg.repository.url), 'Replace placeholder ownership. / 不能使用占位仓库。');
assert.ok(pkg.homepage?.startsWith('https://github.com/'), 'Set homepage. / 填写项目主页。');
assert.ok(pkg.bugs?.url?.endsWith('/issues'), 'Set issue tracker. / 填写问题跟踪地址。');
assert.equal(pkg.license, 'MIT');
assert.equal(pkg.novadesk?.summary && typeof pkg.novadesk.summary.en === 'string' && typeof pkg.novadesk.summary.zh === 'string', true);
console.log('PASS: publication metadata. / 发布元数据检查通过。');
