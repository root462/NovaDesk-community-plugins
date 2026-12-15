# 更新日志

本项目的插件版本、Git 标签和 GitHub Release 使用同一个版本号。每条记录同时标注本次同步的上游 `DDDMUC/dsh-free-search` 版本与提交，便于核对移植范围。

## 0.10.4 — 2026-12-15

上游基线：`DDDMUC/dsh-free-search` `1.2.1`（提交 `b837b2a`）

### 新增

- 学术垂直来源：OpenAlex、Semantic Scholar、PubMed、Europe PMC、dblp、Zenodo、DOAJ、ChinaXiv、OpenAIRE。
- `scholar` 学术聚合来源：并发核心来源，按 DOI / 标题去重，使用倒数排名融合排序；生物医学查询追加 PubMed / Europe PMC，中文查询追加 OpenAIRE。
- `scholar_fulltext` 工具：按 DOI、URL 或检索词解析 OA 全文，优先 Europe PMC XML 和 OA HTML；PDF 只返回链接。
- `scholar_citations` 工具：返回参考文献与被引论文，优先 OpenAlex，失败时回退 Semantic Scholar。
- `domain_search` 支持全部学术来源；设置页新增学术来源清单与筛选。

### 安全

- 学术来源沿用结果 URL 白名单、私网地址拦截、重定向次数、响应大小和超时限制。
- 全文抓取只接受 HTML/XML/纯文本；PDF 不解析；不访问本机或私有地址。
- 学术来源不进入默认网页聚合池，避免一次普通搜索扇出到多个受限 API。

### 验证

- `node --check index.mjs`、`node --check page/app.js`：通过。
- `node --test test.mjs`：92 项全部通过，0 失败；新增 10 个学术来源、聚合去重、全文与引用工具用例。
- 全部测试使用 mock `fetch`，未调用真实供应商接口。
- NovaDesk `0.1.6494` 本地加载：52 个搜索入口、13 个扩展工具；真实调用 OpenAlex 搜索、`scholar_citations` 和 `scholar_fulltext` 均成功。测试后已移除临时本地插件并恢复原 GitHub 插件配置。

## 0.10.3 — 2026-12-15

上游基线：`DDDMUC/dsh-free-search` `1.2.1`（提交 `b837b2a`）

### 移植

- Crossref / arXiv 结果附带学术元数据：作者（最多 6 位）、期刊或会议、DOI、被引次数、开放获取 PDF 链接。
- `domain_search` 输出新增 `authors` / `venue` / `doi` / `citations` / `oaUrl` 字段；原生搜索文本以 `[作者 · 期刊 · cited N · doi:… · OA: …]` 追加，原有 `title` / `url` / `text` / `age` 形状不变。
- 字段全部经过清洗：DOI 仅接受 `10.x/y` 形式，作者去重并截断，OA 链接只允许凭据无关的 http(s)。

### 未移植

- 上游 `1.2.x` 新增的学术聚合来源（OpenAlex、Semantic Scholar、PubMed、Europe PMC、dblp、Zenodo、DOAJ、ChinaXiv）与 `scholar_fulltext` / `scholar_citations` 工具：会改变来源与工具清单，留作后续按需接入。

### 性能

同一台机器、同一份 mock 数据、无网络请求：

| 场景 | 0.10.2 | 0.10.3 |
| --- | --- | --- |
| 348 KB / 900 层嵌套页面正文抽取 | 532 ms | 160–260 ms |
| 2000 条原始结果清洗为 20 条 | 47.5 ms | 7–11 ms |
| 100k 字符片段预算分配 | 按字符循环 | 按项批量分配 |

- 正文序列化从「每层重建整段字符串」改为一次迭代输出，深嵌套页面由 O(n·depth) 降为 O(n)。
- 文本长度改为一次后序遍历缓存，噪声判断与 article/main 选择不再重复遍历子树。
- 结果清洗改为单次遍历并在达到目标条数后提前结束；字符串截断不再为每个字符创建数组。
- 大响应读取改为分块收集后一次 `join`，避免逐块字符串拼接。
- 片段预算分配保持逐字节相同的结果，随机 60 组参数对比 0 差异。

### 等价性与验证

- 4 类页面（深嵌套、导航/侧栏、代码块、短页）正文抽取输出与 `0.10.2` 完全一致。
- `node --check index.mjs`、`node --check page/app.js`：通过。
- `node --test test.mjs`：85 项全部通过，0 失败；新增学术元数据用例。
- 全部测试使用 mock `fetch`，未调用真实供应商接口。

> 「精简 100 倍、提速 100 倍」无法按字面实现：1300+ 行压到十几行等于删除功能，搜索耗时也主要由网络与供应商决定。本条目给出的是可测量、可复现的优化结果。

## 0.10.2 — 2026-12-14

上游基线：`DDDMUC/dsh-free-search` `1.1.2`（提交 `5e54d3f`）

### 新增

- 移植上游 SerpApi 引擎（`serpapi`），作为第 21 个需密钥独立来源：
  - `GET https://serpapi.com/search.json?engine=google`，密钥放查询串 `api_key`。
  - 不支持 `num`；一次请求即一页 10 条结果，因此不再二次请求。
  - 时间筛选映射为 Google `tbs`（`qdr:d` / `qdr:w` / `qdr:m` / `qdr:y`）。
  - 解析 `organic_results[]`，`date` 文本（`"Dec 1, 2026"`、`"3 days ago"`）统一为 `YYYY-MM-DD`。
  - 401 提示密钥无效、429 提示额度或限流；请求地址中的密钥在错误信息里替换为 `***`。
  - 默认关闭，不进入聚合、回退链或语言池；缺少密钥时不会发起请求。

### 未移植

- 上游 `1.1.1` / `1.1.2` 的其余改动属于 DSH 私有能力：设置页布局与数据源分组、扩展安装/卸载行、`bridge` 可信主机修复、俄语/中文 i18n、活动面板图标。

### 验证

- `node --check index.mjs`、`node --check page/app.js`：通过。
- `node --test test.mjs`：84 项全部通过，0 失败；新增 SerpApi 请求形状、`tbs` 映射、日期解析、密钥脱敏与 401 用例。
- `git diff --check`：无空白错误。

## 0.10.1 — 2026-12-13

上游基线：`DDDMUC/dsh-free-search` `1.1.0`（提交 `1402628`，无新提交）

### 修复

- 修复「启用扩展工具后，插件加载时自动补回 Library MCP」失效：
  - NovaDesk 在插件加载后用启动时读到的副本整份重写 `library.json`，会把插件刚补回的行覆盖掉。
  - 插件现在在加载后的 0–20 秒内多次校验并补回，宿主写回落地后记录会恢复。
  - 补回时同步写入 `pluginsOffered`，避免 NovaDesk 认为已提供而不再补、或重复添加第二行。
  - 网关地址变化时会更新本插件记录的 URL；只改本插件自己的行。
- 关闭插件时同时移除 `pluginsOffered` 标记，避免下次开启时被误判为「已提供」。

### 验证

- 真实 NovaDesk 0.1.6343 宿主实测：删除记录后加载插件，记录自动补回并在宿主写回后保持；关闭插件后清除，重新开启后再次补回。
- `node --check index.mjs`、`node --check page/app.js`：通过。
- `node --test test.mjs`：82 项全部通过，0 失败；新增宿主整份写回后的补回用例。
- `git diff --check`：无空白错误。

## 0.10.0 — 2026-12-13

上游基线：`DDDMUC/dsh-free-search` `1.1.0`（提交 `1402628`，无新提交）

### 修复

- 修复 `0.9.13` 的宿主重启竞态：NovaDesk 重启时旧宿主可能在新宿主之后才退出，旧宿主的退出清理会删掉新宿主刚补回的 MCP 记录，而 `pluginsOffered` 又会阻止 NovaDesk 再次补回，导致「启用扩展工具时自动补回 MCP」失效。
- 现在每次宿主加载都会写入 `novadesk-free-search.host.json` 加载令牌；退出清理只在该令牌仍属于自己时执行。被替换的旧宿主不再删除记录。
- 清理仍只在插件被关闭或卸载时生效；插件仍启用、状态无法读取或条目无法识别时一律保留。

### 验证

- 新增双进程回归：旧宿主挂起 → 新宿主补回记录 → 旧宿主退出，`library.json` 中记录保持为 1。
- `node --check index.mjs`、`node --check page/app.js`：通过。
- `node --test test.mjs`：81 项全部通过，0 失败。
- `git diff --check`：无空白错误。

### 版本说明

- 仓库早期混入了上游 `v0.9.11`–`v0.9.19` 标签，`v0.9.14` 已指向上游旧提交。本版本改用 `0.10.0`，避免与上游标签冲突。

## 0.9.13 — 2026-12-13

上游基线：`DDDMUC/dsh-free-search` `1.1.0`（提交 `1402628`，无新提交）

### 新增

- 关闭或卸载插件时自动清除本插件生成的 Library MCP 记录：
  - 卸载：NovaDesk 宿主按 `plugin` 标记自动移除；宿主退出时本插件也会同步确认清理。
  - 关闭：插件在宿主退出前同步删除自己的记录；若宿主直接结束进程，下次加载时兜底清理。
  - 关闭「扩展工具」后重新加载插件也会清除上次留下的记录。

### 安全

- 只删除 `plugin` 字段等于 `novadesk-free-search-port` 的记录；同名但无标记的用户自建服务器、其他插件记录、`pluginsOffered` 及其他 Library 字段原样保留。
- `plugins.json` 缺失、损坏、结构未知或插件条目无法识别（例如本地文件夹安装）时按“仍启用”处理，不删除任何记录；写入前保留 `library.json.codex.bak`。
- 清理是幂等的；缺少 `library.json`、无本插件记录或 JSON 损坏时返回状态而不改写文件。

### 验证

- `node --check index.mjs`、`node --check page/app.js`：通过。
- `node --test test.mjs`：79 项全部通过，0 失败；新增清理、用户自建服务器保留、插件开关状态识别和扩展工具关闭兜底用例。
- `git diff --check`：无空白错误。

## 0.9.12 — 2026-12-13

上游基线：`DDDMUC/dsh-free-search` `1.1.0`（提交 `1402628`）

### 新增

- 移植 SearchApi（`searchapi`）独立需密钥来源：`GET https://www.searchapi.io/api/v1/search`，Bearer 鉴权，支持 `last_day` / `last_week` / `last_month` / `last_year` 时间过滤，单次最多 10 条。
- 移植 Google 跳转 token 解析：搜索结果带 `link_token` 时调用免费 `google_resolve` 接口还原真实目标地址；解析失败、超时或返回错误时保留原链接，不阻断搜索。
- SearchApi 默认关闭，不进入聚合、回退链或语言池；缺少密钥时在请求前失败。

### 修复

- 移植 Exa 免密钥 MCP 时间窗修复：接口本身没有日期参数，现在会在返回前丢弃明确超出 `day` / `week` / `month` / `year` 窗口的 `Published` 结果；日期仅精确到天时保留一天余量。
- `request()`、`postJson()` 与网页抓取在 HTTP 错误中附带 `Retry-After`，例如 `HTTP 429 retry-after: 33s` 或 HTTP 日期原样透传；不会在单次工具调用内自动等待重试。

### 兼容性核对

- 上游 `1.1.0` 的深度研究扩展、DSH 活动面板、外部研究器、扩展安装器、俄语界面、按凭据层级重排的设置页，以及 OpenAlex / Semantic Scholar 可选密钥不属于 NovaDesk `search` hook 所需能力，未移植。
- 现有 20 个免密钥来源、搜索强度、缓存、密钥隔离、SSRF 拦截、响应大小和超时限制保持不变。
- 40 个独立来源、41 个原生入口、11 个扩展工具；没有新增运行时依赖。

### 验证

- `node --check index.mjs`、`node --check page/app.js`：通过。
- `node --test test.mjs`：76 项全部通过，0 失败；新增 SearchApi 请求 / token 解析回退、Exa 时间窗和 `Retry-After` 用例。
- `git diff --check`：无空白错误。

## 0.9.11 — 2026-12-12

上游基线：`DDDMUC/dsh-free-search` `1.0.9`（提交 `78c7895`）

### 新增

- 移植上游 `#69` 搜索强度档位 `searchProfile`：
  - `off`：跟随现有 `mode`，默认值，升级后行为不变。
  - `fast` / `balanced`：未点名具体引擎时走单引擎与现有回退链。
  - `deep`：未点名具体引擎时走多引擎路径；`multiMaxEngines` 为 0 时默认使用 6 个来源，显式配置仍优先。
- 档位只在 `mode` 为 Auto / Multi 时接管路由；工具显式传入引擎或 `mode` 固定为具体引擎时不生效。
- 设置页「搜索路由」新增「搜索强度」下拉，并纳入保存、重置与变更检测。

### 兼容性核对

- 上游 `1.0.8` / `1.0.9` 的其余提交为 DSH 俄语/中文界面文案、搜索活动 NDJSON 存储和发布提交；本插件没有对应 DSH UI 或活动面板，未移植。
- 39 个独立来源、40 个原生搜索入口、11 个扩展工具及需密钥来源默认关闭策略保持不变；没有新增请求端点或运行时依赖。
- 显式 `multi_search` / `research` 仍按原有语义执行多引擎，不受 `fast` / `balanced` 档位误伤。

### 验证

- `node --check index.mjs`、`node --check page/app.js`：通过。
- `node --test test.mjs`：73 项全部通过，0 失败；新增 Deep 默认 6 源、Fast 覆盖 Multi、显式引擎优先和设置页快照用例。
- `git diff --check`：无空白错误。

## 0.9.10 — 2026-12-11

上游基线：`DDDMUC/dsh-free-search` `1.0.7`（提交 `00e826c`；本轮为验证 `0.9.9` 后发现的问题修复，上游未再更新）

### 修复

- 正文抽取会整块删除 `<button>`，而 MDN、TypeScript twoslash 一类文档用内联 `<button class="twoslash-hover">` 包住代码标识符，导致代码块里 `createServer`、`hostname`、`port` 这类标识符整段消失，只剩 `const { } = ( ' node:http ' )`。
- 现在在 `<pre>` / `<code>` 内部遇到 `button`、`select`、`label`、`textarea`、`dialog` 时只删除标签、保留其文字；代码块之外的同类标签仍然整块删除。该行为是对上游 `#204` 的修正，上游同样存在此问题。

### 验证

- `node --check index.mjs`、`node --check page/app.js`：通过。
- `node --test test.mjs`：70 项全部通过，0 失败；新增「代码块内联标注保留标识符、正文悬浮按钮仍删除」用例。
- 真实页面抽查：`https://nodejs.org/en/about` 开启抽取后 5961 → 4561 字符，导航与页脚被剔除，`const { createServer } = require('node:http'); const hostname = ...` 代码块完整保留。
- NovaDesk 宿主实测：设置页勾选「抓取时提取正文」保存后 `plugins.json` 写入 `extract: simple` 并即时生效，调用宿主 `web_fetch` 工具同一页面返回抽取后的正文；取消勾选保存后回到完整正文，其余设置未被改动。

## 0.9.9 — 2026-12-11

上游基线：`DDDMUC/dsh-free-search` `1.0.7`（提交 `00e826c`）

### 新增

- 移植上游 `#204` 的可选正文抽取（`extract: simple`）：`web_fetch` / `research` 抓取后先做 `slimHtml()`，再用手写栈式解析器剔除导航、侧栏、页脚与评论区。抽取不足 300 字符、结构异常或抛错时原样返回未抽取内容，最坏等于没开。默认关闭，设置页「结果与缓存」新增「抓取时提取正文」开关。
- 移植上游 `#207`：Perplexity 只在官方端点 `api.perplexity.ai` 携带 `x-pplx-integration: novadesk-free-search` 归因头，自定义网关不带，避免向第三方代理暴露插件名。

### 兼容性核对

- 上游 `1.0.6` → `1.0.7` 的其余改动为 DSH 私有能力：搜索活动面板、NDJSON 活动存储、无头浏览器代理档位与升级器，本插件没有对应宿主接口，未移植。
- 39 个来源、40 个原生入口、11 个扩展工具与费用安全默认值保持不变；正文抽取为可选开关，默认不影响现有行为。

### 验证

- `node --check index.mjs`、`node --check page/app.js`：通过。
- `node --test test.mjs`：69 项全部通过，0 失败；新增正文抽取（开启 / 关闭 / 短页面回退）与 Perplexity 归因头用例。
- `git diff --check`：无空白错误。

## 0.9.8 — 2026-12-10

核对上游 `1.0.5`（`45b3c6d`）。本轮更新集中在 DSH 搜索活动记录。为 NovaDesk 原生搜索入口补充缓存回归检查，验证重复查询返回相同结果且只调用一次来源。

## 0.9.7 — 2026-12-09

上游基线：`DDDMUC/dsh-free-search` `1.0.2`（提交 `3f6160d`；master 额外只有 CI 提交 `031207a`）

### 安全

- 移植上游外扫修复中的 IPv6 过渡前缀拦截：NAT64 `64:ff9b::/32` 全部拒绝，不再只检查内嵌 IPv4 是否为私网；6to4、Teredo、文档保留前缀继续拒绝。避免 `http://[64:ff9b::a9fe:a9fe]/` 一类地址经本机 NAT64 网关访问 `169.254.169.254` 等内网目标。
- 新增离线回归测试，覆盖 NAT64 公网/私网嵌入、`64:ff9b:1::/48`、6to4 和 Teredo；测试会断言不发起任何网络请求。

### 兼容性核对

- 上游 `1.0.x` 的搜索活动面板、扩展引擎安装器、抓取专用代理面板、升级器和 CI 徽章依赖 DSH 宿主能力，不适用于 NovaDesk。
- 外扫报告中的其余修复已核对：本插件没有密钥日志点、Markdown 研究解析器、本地向量重排或 DSH 域名引擎；请求超时覆盖正文读取阶段，不存在上游提到的响应头后挂起问题。
- 内置 39 个来源、40 个原生入口、11 个扩展工具及费用安全默认值保持不变。

### 验证

- `node --check index.mjs`、`node --check page/app.js`：通过。
- `node --test test.mjs`：66 项全部通过，0 失败。
- `git diff --check`：无空白错误。

## 0.9.6 — 2026-12-06

上游基线：`DDDMUC/dsh-free-search` `0.9.100`（提交 `520e8d8`）

### 兼容性核对

- 上游 `0.9.100` 只新增 DSH 专用的 npm 扩展引擎安装/卸载、扩展发现和回退链接线；它依赖 DSH profile、pnpm workspace 和运行时加载任意 npm 代码。
- NovaDesk 插件没有对应宿主能力，加载第三方引擎代码还会扩大代码执行面，因此本版本不移植扩展引擎机制；内置 39 个来源、40 个原生入口和 11 个扩展工具保持不变。
- `0.9.5` 的费用安全默认值继续生效：可选密钥来源默认先走匿名档，用户显式关闭后才优先使用密钥。

### 验证

- `node --check index.mjs`、`node --check page/app.js`：通过。
- `node --test test.mjs`：65 项全部通过，0 失败。
- `git diff --check`：无空白错误。

## 0.9.5 — 2026-12-05

上游基线：`DDDMUC/dsh-free-search` `0.9.99`（提交 `384cb88`）

### 变更

- 同步上游 0.9.99 的费用安全默认值：`keylessFirst` 默认开启。AnySearch、Tavily、Firecrawl、You.com、Exa、Parallel、Keenable 等可选密钥来源会先使用匿名档；匿名档失败后才改用 NovaDesk 中配置的密钥。用户仍可在设置页显式关闭。
- 设置页首次加载和保存都按“未显式关闭即开启”处理，避免旧配置缺少该字段时静默改走计费档。
- 核对 `0.9.95`–`0.9.99` 的其余更新：DSH 私有设置页重构、MCP 服务端、活动面板、PDF 抓取链和 DeepSeek Fetch 路径不适用于 NovaDesk 原生 `search` hook；DOI/arXiv 精确查询、来源筛选、Tapline 和尾部 DNS 点处理已在之前版本移植。

### 验证

- `node --check index.mjs`、`node --check page/app.js`：通过。
- `node --test test.mjs`：65 项全部通过，0 失败。
- 新增离线测试：默认先匿名档、显式关闭后优先使用密钥；全程 mock `fetch`，不产生真实供应商请求。

## 0.9.4 — 2026-12-04

上游基线：`DDDMUC/dsh-free-search` `0.9.88`（提交 `bf71ed4`）

### 修复

- 设置页默认不再创建内层滚动条：宽屏且内容未超高时，只保留 NovaDesk 宿主设置页的外层滚动条，鼠标滚轮可直接滚动整页。
- 内容自然高度超过约 2300px（窄屏、展开全部设置）时，才启用最大 2200px 的内层滚动容器，避免宿主 iframe 的 2400px 上限裁切底部。
- 内层滚动到顶部或底部后继续滚轮仍会联动外层；筛选、展开/收起设置和窗口尺寸变化都会重新计算滚动模式。

### 验证

- `node --check page/app.js`：通过。
- `node --test test.mjs`：64 项全部通过，0 失败。
- Chromium 宽屏 1200px、设置折叠：无内层滚动条，滚轮使外层 `scrollY` 从 0 变为 600。
- Chromium 620px、展开全部设置：启用内层滚动；内层到底后继续滚轮，外层 `scrollY` 从 0 变为 600。

## 0.9.3 — 2026-12-03

上游基线：`DDDMUC/dsh-free-search` `0.9.88`（提交 `bf71ed4`）

### 新增

- 接入 Tapline Brave Search：`GET https://api.tapline.sh/v1/brave-search/search`，密钥只走 `X-API-Key` 请求头，结果读取 `results[]`，支持 `past_day` / `past_week` / `past_month` / `past_year` 时间过滤。
- Tapline 作为需密钥、显式调用的独立来源，不进入默认聚合池、回退链或语言池；缺少密钥时在发请求前报错。
- 设置页滚轮改为滚动链接：内层还能滚动时由设置页处理；到达顶部或底部后，继续滚动会联动外层 NovaDesk 设置页。
- README 精简，删除“版本与更新日志”章节，版本信息保留在顶部，完整历史统一放在 `CHANGELOG.md`。

### 变更

- 独立来源从 38 个增加到 39 个（20 个免密钥、19 个需密钥），原生搜索入口从 39 个增加到 40 个。
- 设置页、插件简介、README 和测试中的来源数量同步更新。

### 验证

- `node --check index.mjs`、`node --check page/app.js`：通过。
- `node --test test.mjs`：64 项全部通过，0 失败。
- 无头 Chrome：来源筛选 `ddg` 显示 `2/20`；内层到底后继续滚轮，外层 `scrollY` 从 0 变为 600；内层到顶后继续反向滚轮，外层从 1200 变为 600。
- 未调用真实供应商接口；Tapline 测试使用 mock `fetch`。

### 未移植

- DSH 的外部引擎安装/卸载分组、可编辑序号的设置行、DSH 私有设置组件与对应断言。
- DSH 外部 runner 清理逻辑；NovaDesk 插件没有对应的外部引擎运行时。

## 0.9.2 — 2026-12-02

上游基线：`DDDMUC/dsh-free-search` `0.9.88`（提交 `06c433c`）

### 新增

- 移植上游“按名称或 ID 筛选来源”的仅显示过滤：聚合源列表和需密钥来源列表各有一个独立筛选框，支持清除按钮和 `Esc`。
- 筛选不写入 `enabled`、回退链、语言池或 NovaDesk 搜索 API 配置；行号、勾选状态和显示顺序保持真实值。

### 修复

- 设置页内层滚动可滚动时始终接管垂直滚轮，滚动到顶部或底部后不再把滚动链交给 NovaDesk 设置页，消除“内侧到底带动外侧”的双滚动体验。
- 来源筛选只重排所在面板内部，不触发其他面板换列；展开选项时原有稳定 Grid 行为保持不变。

### 验证

- `node --check index.mjs`、`node --check page/app.js`：通过。
- `node --test test.mjs`：62 项全部通过，0 失败。
- 无头 Chrome 回归：设置页 20 个免密钥来源；输入 `ddg` 显示 `2/20`，清除后恢复 20；无横向溢出。
- 无头 Chrome 滚动回归：内层滚动到底部或顶部后继续滚轮，外层设置页 `scrollY` 保持 0，不再发生滚动链传递。
- NovaDesk CLI 临时启用验证：`loaded=true`，39 个搜索入口、11 个扩展工具和本插件 `novadesk-free-search-port` 的 Library MCP 记录均正常；验证后已恢复插件为关闭状态。
- 未调用真实供应商接口；本轮没有网络请求逻辑变更。

### 未移植

- 上游本次仅修改 DSH 私有设置 UI 与对应断言，没有搜索引擎、抓取或安全逻辑变化；DSH 的私有组件结构不适用于 NovaDesk 插件面板。

## 0.9.1 — 2026-12-01

上游基线：`DDDMUC/dsh-free-search` `0.9.88`（提交 `a798c4b`）

### 新增

- Crossref 支持完整 DOI 精确查询，包括 `doi:` 前缀和 `doi.org` 链接；返回作品的 DOI 与请求不一致时拒绝结果。
- arXiv 支持完整标识符查询，包括新旧编号、版本后缀、`arxiv.org` 链接和 arXiv DOI；校验返回论文与请求一致。
- Perplexity 支持 OpenAI 兼容的 `chat/completions` 端点、模型选择和引用解析，覆盖 Perplexity citations、OpenAI/OpenRouter annotations 与 Gemini grounding metadata。
- 设置页新增 Perplexity 端点与模型字段，并校验地址必须是无凭据的 http(s) URL。
- 启用扩展工具且至少注册一个工具时，插件会检查并补回自己缺失的 NovaDesk Library MCP 记录，写入前保留 `library.json.codex.bak`。

### 修复

- 设置页从 CSS 多列流式布局改为稳定响应式 Grid；展开选项时其他面板不再换列，选项位置保持可预期。
- 设置页滚轮滚动增加兜底，兼容不同滚动单位；内部滚动容器保留，避免宿主 iframe 高度裁切。
- 域名黑名单匹配前去掉尾部 DNS 点。
- 日期解析支持纯年份，避免 Crossref 年份被解析为 1970。

### 验证

- `node --test test.mjs`：61 项全部通过，0 失败。
- `node --check index.mjs`、`node --check page/app.js`：通过。
- 设置页在 1600 / 1200 / 800 / 620 宽度下分别为 4 / 3 / 2 / 1 列，无横向溢出；滚轮可滚动；展开面板后其他面板位置不变。
- NovaDesk 宿主加载成功，列出 11 个工具和 39 个搜索入口。
- 未调用真实付费供应商接口；供应商测试全部使用 mock `fetch`，MCP 测试使用临时目录。

### 未移植

- DSH 私有活动面板、侧栏与斜杠命令。
- DSH 搜索代理隧道、浏览器渲染与浏览器路径设置。
- DSH MCP 服务端与模型内置搜索。

## 0.9.0 — 2026-12-01

上游基线：`DDDMUC/dsh-free-search` `0.9.88`（提交 `a798c4b`）

该版本未单独发布，功能并入 `0.9.1`。

## 0.8.0 — 2026-11-30

上游基线：`DDDMUC/dsh-free-search` `0.9.84`（提交 `0550d06`）

### 变更

- 插件显示名改为“免费搜索”，简介与图标使用本插件资源。
- 11 个扩展工具的描述加入中文功能介绍。
- 修复 IPv4 映射 IPv6 私网地址绕过网页抓取限制的问题。

## 0.3.1 — 2026-11-20

上游基线：`DDDMUC/dsh-free-search` `0.9.73`（提交 `5dabc1d`）

### 变更

- 接入 16 个需密钥独立搜索 API，注册为独立搜索入口，默认关闭且不进入聚合池。
- 缺少密钥时在发请求前报错。
- 新增设置面板、工具栏和离线测试。
