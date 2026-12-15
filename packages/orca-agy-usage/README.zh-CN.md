# 把 Orca 调度的 agy 用量补进 NovaDesk

[English](README.md)

NovaDesk 仍从旧目录读 Antigravity CLI（`agy`）会话。Orca 现在把每次 agy 聊天放到自己的 userData 槽里，这些调用进不了用量合计。本插件解析这些 transcript，`POST` 到 `/v1/novadesk/usage/requests`。

只补 **agy**。Orca 拉起的 Codex 和 Claude Code 已经从这两个 CLI 自己的会话目录进入 NovaDesk。这里没有会话页，也不会把文件复制或硬链接进 `~/.gemini`。

## 安装和运行

需要 Node 22 或 Bun。NovaDesk 的插件宿主是 Bun。

```bash
git clone https://github.com/GalaxyEquality/orca-agy-usage.git
cd orca-agy-usage
node --experimental-sqlite index.js          # 常驻：先补缺口，再盯新步骤
node --experimental-sqlite index.js --once   # 只扫一轮
bun index.js
novadesk plugin add github:GalaxyEquality/orca-agy-usage
novadesk plugin add /插件目录的绝对路径
```

作为插件时，NovaDesk 加载这个包就会开始轮询，定时器留在宿主进程里。日志写到 stderr，以及 `~/.config/orca-agy-usage/orca-agy-usage.log`（设置了 `$XDG_CONFIG_HOME` 时在其下的 `orca-agy-usage/`）。不要写 stdout，宿主用 stdout 做协议。

网关地址默认 `http://127.0.0.1:3425`，或 `~/.config/novadesk/settings.json`（`$XDG_CONFIG_HOME/novadesk/settings.json`）里的端口。`NOVADESK_ADDR` 优先。主机是 `0.0.0.0` 时改打 `127.0.0.1`。整段基址用 `ORCA_AGY_USAGE_URL`。

## 补哪些步骤

新目录里、conversation id **不在** NovaDesk 今天会读的目录中的全部模型步骤。包括插件安装前已经写完的 transcript。没有「只从启动时刻起算」的水位。同一步骤再发使用稳定的 `rid`，NovaDesk 会回 `skipped`。

一步是 transcript 里 `source` 为 `MODEL`、带整数 `input_tokens` 和 `output_tokens`、且 token 不全为 0 的行。`status` 有值且不是 `DONE` 时先等。模型名来自该槽的 `conversations/<id>.db`（`gen_metadata` / `steps`），和 NovaDesk 读的是同一处。没有模型就不报。存在 `conversations/<id>.db.migrating` 时跳过这个对话，直到该文件消失。

`usage.jsonl` 里，文件扫描行和 `source: "reported"` 行分开存。去重只看 reported 的 `rid`，不和会话文件行合并。

## 路径发现

`Orca` 和 `orca` 两种 userData 都会 `stat`。区分大小写的盘上它们是两个目录；不区分大小写时是同一个目录，只报一次。

| 系统 | 候选 |
| --- | --- |
| macOS | `~/Library/Application Support/Orca` 和 `.../orca` |
| Windows | `%APPDATA%\Orca` 和 `%APPDATA%\orca` |
| Linux | `$XDG_CONFIG_HOME/Orca` 或 `~/.config/Orca`，以及同样的 `orca` |

槽是 `<userData>/agy-sessions/` 下名字匹配 `^[0-9a-f]{32}$`、并且含有 `brain/` 或 `conversation_summaries.db` 的子目录。哈希是 Orca 算的，本插件不重算。

跨盘时还有 `<geminiDir>/sessions/<同样的 32 位 hex>/`，布局相同。`geminiDir` 默认 `~/.gemini`，也会扫 `GEMINI_HOME`。Linux 上，正在跑的 `agy` / `antigravity` 进程的 `--gemini-dir` 会加进来。从未出现在这些地方的自定义目录扫不到，把那个目录设成 `GEMINI_HOME`。

## 不报的 conversation id

这些目录 NovaDesk 已经会从本地会话文件记账。插件按 conversation id 比较，不再 POST：

- `~/.gemini/antigravity-cli`
- `~/.gemini/antigravity-acp`
- Cindy：`<用户配置>/Cindy/owners/<owner>/plugin-engine-accounts/_root__cindy-antigravity-acp/agy/<account>/.gemini/antigravity-cli`，`CindyGlobal` 下同样。用户配置在 macOS 是 `~/Library/Application Support`，Windows 是 `%APPDATA%`，Linux 是 `$XDG_CONFIG_HOME` 或 `~/.config`。
- T3 Code：`$T3CODE_HOME` 或 `~/.t3`，其下 `userdata` 和 `dev` / `providers/antigravity/<实例>/antigravity-acp`

id 来自 `brain/<id>/` 目录和 `conversations/<id>.db`。

## 请求 id

每一行都带固定前缀，方便以后认出来：

```text
orca-agy:<conversation id 和步骤号的 sha256 hex>:<步骤号>
```

整段匹配 `^orca-agy:[0-9a-f]{64}:[0-9]+$`。去重键是 conversation id 加步骤号。`Orca` 和 `orca`，以及 `agy-sessions/<32 hex>` 和 `<geminiDir>/sessions/<32 hex>`，是同一次聊天的两个目录，共用一个 id。同一个 id 再 POST 得到 `skipped`。这次改动之前的行把目录路径也算进了哈希，所以是另一批 id；在 NovaDesk 自己从文件计之前，用 `--purge` 删掉所有 `orca-agy:` 行。

`agent` 是 `agy`。`provider` 是 `session-unknown`，和 NovaDesk 给会话文件行用的 `UnknownProvider`（`internal/usage/ledger.go`）相同，不是某个厂商账号。`status` 是 `200`：`gateway-sessions.md` 把 `status` 写成可选，但 `internal/gateway/usage_ingest.go` 的 `parseReported` 要求 100 到 599 的 HTTP 状态。插件以代码为准。

用量请求表的「请求模型」和「实际模型」分别是 `req` 和 `served`，不会从 `model` 抄过去。agy 只在会话库里留下一个模型名，所以这两列都填这个 id。

插件宿主的 `novadesk.usage()` 记的是插件自己打给厂商的请求，不能当成 agy 会话，所以这里不用它。

## 官方修复之后

跟踪项是 [yetone/novadesk#9420](https://github.com/yetone/novadesk/issues/9420)。当前 agy 读取器并不包含 `agy-sessions`（这个字符串只出现在 NovaDesk 的测试里）。安装好的 `novadesk` 二进制里一旦出现 `agy-sessions`，插件就认为内置读取路径已经覆盖新目录，**停止 POST**，并在日志里写明原因。

这一步**不会**改 `usage.jsonl`。已经写入的 reported 行还在。NovaDesk 不会把它们和以后从同一批 transcript 读出的文件行合并，所以不先删掉就会各计一次。

等你正在跑的 NovaDesk 真的带上这个读取器之后：

1. 退出 NovaDesk，避免它还在往日志里追加。
2. 删掉本插件的行。这条命令同时停止以后再 POST：

```bash
node --experimental-sqlite index.js --purge
```

3. 再启动 NovaDesk，让它自己从文件计。

`--purge` 重写 `usage.jsonl` 时，只删除能解析成 JSON 对象、且 `source` 为 `"reported"`、**并且** `rid` 匹配上面那个正则的行。其余行按原始字节照抄，包括文件扫描行、别人的 reported 行，以及末尾还没写完、又不是我们这一行的半截内容。命令执行过程中文件大小变了就中止，不覆盖原文件。默认路径是 `~/.config/novadesk/usage.jsonl` 或 `$XDG_CONFIG_HOME/novadesk/usage.jsonl`。便携版 NovaDesk 放在可执行文件旁边的 `data`（或 `.portable` 标记旁边）。文件在别处时设置 `ORCA_AGY_USAGE_LOG`。`novadesk` 不在 `PATH` 上时设置 `NOVADESK_BIN`。

命令接着写下 `~/.config/orca-agy-usage/stopped`。这个文件还在，插件就不再 POST。官方读取器打开之后留着它。删掉标记只会在 NovaDesk 还没读新目录、你还想继续用本插件时才有意义；否则同一步骤会再报一次，和文件扫描重叠。

## 环境变量

| 变量 | 作用 |
| --- | --- |
| `NOVADESK_ADDR` | 网关 `host:port`。主机是 `0.0.0.0` 时改为本机回环。 |
| `ORCA_AGY_USAGE_URL` | 网关基址，不含路径。 |
| `NOVADESK_BIN` | NovaDesk 可执行文件，用来判断修复和找便携版 `usage.jsonl`。 |
| `ORCA_AGY_USAGE_LOG` | `--purge` 要改的 `usage.jsonl`。 |
| `ORCA_AGY_USAGE_INTERVAL_MS` | 轮询间隔，默认 5000。 |
| `GEMINI_HOME` | 额外的 `geminiDir`，用来找 `sessions/<32 hex>`。 |
| `T3CODE_HOME` | 只用来找出要跳过的 T3 conversation id。 |
