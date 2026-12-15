// SPDX-FileCopyrightText: 2026 novadesk-doubao-egg contributors
// SPDX-License-Identifier: AGPL-3.0-only
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {dirname,join} from 'node:path';
import {findChromium} from '../native/checkin-browser.mjs';

const root=join(dirname(fileURLToPath(import.meta.url)),'..');
const readJson=async name=>JSON.parse(await readFile(join(root,name),'utf8'));

// 部署文档承诺 start.sh / start.cmd / launcher.mjs 可用，npm tarball 必须真的带上。
test('package.json.files 覆盖独立网关启动文件',async()=>{
 const pkg=await readJson('package.json');
 for(const name of ['launcher.mjs','start.sh','start.cmd','start.command','stop.sh','stop.cmd','stop.command','scripts/','test/'])assert(pkg.files.includes(name),name+' 未列入 files');
});

// docs 里写的 npm start / npm stop / npm run doctor / npm run secure-cloud 必须有对应脚本。
test('package.json.scripts 与部署文档命令一致',async()=>{
 const pkg=await readJson('package.json');
 for(const name of ['start','stop','status','doctor','secure-cloud'])assert.equal(typeof pkg.scripts[name],'string',name+' 脚本缺失');
 assert.match(pkg.scripts.start,/launcher\.mjs start/);
 assert.match(pkg.scripts.stop,/launcher\.mjs stop/);
});

// 注册表图标必须指向仓库里真实存在的本地资源。
test('registry-entry.json 图标指向存在的 assets/icon.png',async()=>{
 const entry=await readJson('registry-entry.json');
 const path=new URL(entry.icon).pathname;
 const rel=path.split('/main/')[1];
 assert.equal(rel,'assets/icon.png');
 assert(existsSync(join(root,rel)));
});

// 反向代理文档与代码使用同一个令牌头。
test('云端文档不再使用失效的 X-Doubao-Proxy-Token',async()=>{
 const doc=await readFile(join(root,'docs/cloud/README.md'),'utf8');
 assert(!doc.includes('X-Doubao-Proxy-Token'));
 assert(doc.includes('X-Doubao-Egg-Token'));
});

// 显式指定的浏览器绝对路径必须被 findChromium 优先采用。
test('findChromium 优先采用 DW_CHROME_BIN',()=>{
 const bin=findChromium({DW_CHROME_BIN:process.execPath});
 assert.equal(bin,process.execPath);
});

// 注册表版本必须与 package.json 同步，避免市场缓存判断失效。
test('registry-entry.json 版本号与 package.json 一致',async()=>{
 const pkg=await readJson('package.json');
 const entry=await readJson('registry-entry.json');
 assert.equal(entry.version,pkg.version);
});

// AGPL-3.0-only：三处声明一致，正文与 LICENSES 副本逐字节相同。
test('许可证声明一致：package.json / LICENSE / LICENSES',async()=>{
 const pkg=await readJson('package.json');
 assert.equal(pkg.license,'AGPL-3.0-only','package.json.license 须为 AGPL-3.0-only');
 assert(pkg.files.includes('LICENSES/'),'LICENSES/ 未列入 npm files');
 const text=await readFile(`${root}/LICENSE`,'utf8');
 assert(text.startsWith('                    GNU AFFERO GENERAL PUBLIC LICENSE'),'LICENSE 须为 AGPL-3.0 原文');
 assert(text.includes('13. Remote Network Interaction'),'LICENSE 缺 §13');
 assert(!/\bMIT License\b/.test(text),'LICENSE 仍含 MIT 正文');
 const reuse=await readFile(`${root}/LICENSES/AGPL-3.0-only.txt`,'utf8');
 assert.equal(reuse,text,'LICENSES 副本与根 LICENSE 须逐字节相同');
 const reg=await readJson('registry-entry.json');
 assert.equal(reg.license,'AGPL-3.0-only','registry-entry.json.license 须为 AGPL-3.0-only');
});

// 每个可注释源文件带 SPDX 头；不可注释文件带同名 .license 伴生。
test('源文件均带 AGPL-3.0-only 的 SPDX 标识',async()=>{
 const {execSync}=await import('node:child_process');
 const code=execSync('git ls-files "*.mjs" "*.js" "*.css" "*.html" "*.sh" "*.cmd" "*.command" "*.yml" "*.md"',{cwd:root,encoding:'utf8'}).split('\n').filter(Boolean);
 const missing=[];
 // 拆开字符串拼接，避免本文件被 REUSE 当成一条真实许可声明来解析。
 const tag = 'SPDX-License-Identifier' + ': ' + 'AGPL-3.0-only';
 for(const f of code){
  if(/^(LICENSE|README\.md)$/.test(f)===false&&f.startsWith('LICENSES/'))continue;
  const t=await readFile(`${root}/${f}`,'utf8');
  if(!t.includes(tag))missing.push(f);
 }
 assert.deepEqual(missing,[],'缺 SPDX 头的文件：'+missing.join(', '));
 const sidecar=['package.json','registry-entry.json'];
 for(const f of sidecar){
  assert(existsSync(`${root}/${f}.license`),f+'.license 缺失');
  const t=await readFile(`${root}/${f}.license`,'utf8');
  assert(t.includes(tag),f+'.license 内容不全');
 }
});
