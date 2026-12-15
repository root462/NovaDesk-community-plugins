# 更新日志

## 0.2.0（2026-12-03）

- **feat（appreciate）**：新增审美解读——说出「为什么好」。任何作品（含他人作品）都可解读，不查 6 红线、不判 pass/fail，与 critique 分工（critique 是法官判合不合格，appreciate 是鉴赏家说好在哪）。四段强制（location/observed/mechanism/effect，缺一即拒）。**防瞎说是立身之本**：`prepare` 先实测 25 项真实指纹（13 项形式 + 欧拉频域）写进提示；解读里每个点声称 `measured` 的，其 `metric_ref`/`metric_value` 必须命中真实指纹且落在容差内（绝对 0.03 或相对 8%）——编字段名或编数值直接拒绝登记。另加空话词表拦「高级」「有质感」、挑战令牌绑定像素哈希、必须声明 judge。登记后输出可读讲稿，实测点自动标注「（实测 x=0.98，不是我瞎说）」。
- **feat（tools）**：三面工具清单同步新增 `aos_appreciate`——桥 dispatch 23 / lib/index.js 23 / MCP 22（原有 22/22/21）。
- **feat（release）**：新增 `.github/workflows/release.yml`，打 `v*` tag 自动跑全部门禁 → 校验 tarball 不含 `__pycache__`/`.pyc` → 校验 tag 与 package.json 版本一致 → 打包发布。起因是 0.1.0 之后 main 又走了 0.1.1/0.1.2，一键安装装到的却是两个版本前的包。
- **fix（packaging）**：`package.json` 的 `files` 字段会覆盖 `.npmignore`（有 `files` 时 npm 忽略 `.npmignore`），导致 8 个 `scripts/__pycache__/*.pyc`（约 222KB）被打进包。改用 `files` 内否定模式 `!scripts/__pycache__/` + `!scripts/**/*.pyc` 排除，67 文件 → 59 文件、1.5MB → 1.4MB。
- **fix（docs）**：上一轮漏改的工具数 8 处（test_mcp_server.py 的 21、README 中英结构树与正文、SKILL.md、references/mcp-server.md、dsh_bridge 与 lib/index.js 注释）——CI 的 3.12/3.14/windows 三个 job 全红而 3.9 绿（3.9 不跑 MCP 测试）。同时把 `test_surface_contract.py` 从 7 条断言扩到 18 条，新增 11 条文档数字校验，以后再漏当场红。
- **fix（pages）**：两个首页 7/7 图片变形（上一轮补 `width`/`height` 防 CLS 时没给 `height:auto`，高度被属性锁死、宽度被容器压扁：phase.jpg 1200x928 → 482x928）。另修 `.refusal` 与 `.install-code` 是 `<div>` 不是 `<pre>` 导致所有命令挤成一行（加 `white-space:pre-wrap`）、bento 同行卡片高度不齐（`align-items:start` → `stretch`）。经 CDP 真实视口实测：zh/en × 1280/390 四种组合变形 0、断图 0、横向溢出 false。
- **chore**：版本 0.1.2 → 0.2.0。

## 0.1.2（2026-12-02）

- **feat（critique）**：register 强制匹配 prepare 签发的挑战令牌——审判必须绑定同一成品的新鲜 prepare 记录，编造或复制旧审判 JSON 直接拒绝；旧登记记录不受影响。
- **feat（aos）**：状态文件损坏时给出明确诊断而非堆栈；evidence 重复登记同哈希成品时打印警示（不阻断）。
- **docs**：新增 AGENTS.md（agent 协作约定：提交门槛/文本规范/计数同步/设计事实/沙箱运维）；KERNEL 接口补 measure 行。
- **ci**：GitHub Actions 三版本矩阵（3.9/3.12/3.14）守住「3.9 标准库」承诺；README 加徽章（由并行代理改）。
- **chore**：版本 0.1.1 → 0.1.2。

## 0.1.1（2026-12-02）

- **fix（Windows）**：全部 CLI 与测试脚本强制 UTF-8 stdout/stderr——修复中文 Windows 默认 GBK 代码页下 ✅/⛔ 输出抛 UnicodeEncodeError 导致脚本中断（与 dsh_bridge.py 同一防护）。
- **feat（measure）**：新增 64 位 dHash 像素签名，换皮检测改为双信号与逻辑——判「确有变化」需形式指标越容差与 dHash 布局变化（汉明距离 >4）同时成立：只有指标动（色彩/局部微调，动不了 9×8 亮度布局）仍判「疑似只换皮」，堵住「改动一个角落伪装新方向」的绕过路径；只有布局动而指标几乎未动同样判变。旧 state.json 记录缺 dhash 时退回纯指标判断，向后兼容。
- **feat（aos）**：`aos.py measure` 新增 `--json`，输出机器可读指纹（含 dhash），便于桥接层与脚本解析。
- **docs**：README 中英「诚实边界」补「门禁防忽视，不防欺骗」；结构树补 dsh_bridge.py 与 test_dsh_bridge.py。
- **chore**：lint_skill 的非参考模块清单加入 CHANGELOG.md；版本号 0.1.0 → 0.1.1。
