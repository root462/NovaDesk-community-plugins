# levin-harness-connector

[English](README.md) | 简体中文

一个 [novadesk](https://usenovadesk.ai) **agent 插件**：让 Lévin 在 novadesk 的 **Agents** 页面里
拥有自己独立的一行——用 Lévin 的名字、Lévin 的图标，用量也记在 Lévin 名下。

## 为什么需要它

novadesk 按请求携带的 key 归属 agent，只有在没有 key 时才退而看 `User-Agent` 的第一个词。
Lévin 构建在 pi SDK 之上，请求头里是 `User-Agent: pi/1.4.0 (darwin; node/…; arm64)`，
于是 novadesk 看到的是 `pi`，Lévin 的调用被记进 pi 的用量、pi 的请求账本和 pi 的路由规则。
（在这台机器的 `~/.config/novadesk/usage.jsonl` 上核对过：最近 300 行里有 298 行写着
`"agent":"pi"`。）

novadesk 自己的规则是：带 `Authorization: Bearer novadesk-levin-harness` 的请求记为
`levin-harness`。本插件把 Lévin 的某一个模型条目指向 novadesk 的网关并配上这个 key，
同时声明一个 agent（`id: "levin-harness"`），让 novadesk 的 Agents 页、模型选择器和用量页
有对应的一行、一个名字和一个图标。

## 安装

**不要用 novadesk 自带的插件浏览器安装本插件。** novadesk 的
*Plugins -> 添加插件* 只把包装下来就结束了：`slot.js` 被 pin 之前 agent 模块会拒绝加载，
而 novadesk 没有办法去执行这个 pin。结果是插件显示为「已安装」，`novadesk plugin` 里报错
（“didn't load: not pinned yet”），而 Agents 页根本没有 Lévin 这一行。下面这些安装脚本
做的就是这一步。每个平台一个脚本，因为这一步需要文件系统，而 novadesk 的插件运行时没有。

Lévin 有 macOS、Windows 和 Linux 版本。每个安装脚本都会把插件加进 novadesk，找到 novadesk
装下的那份副本，pin 好「novadesk 可以写 Lévin 的哪一个模型条目」，然后重新加载插件。
再跑一次只会重新 pin。

### macOS

从 **.dmg** 装的 novadesk 是一个 app：它的命令行是
`/Applications/novadesk.app/Contents/MacOS/novadesk`，而 `novadesk` 通常 **不在** PATH 里。
脚本自己会去这些地方找，所以事先不用做任何配置。

```sh
curl -fsSL https://raw.githubusercontent.com/YaoYinYing/levin-harness-connector/main/install.sh | sh
```

需要 Node.js 18+（`node --version`）。请在 Terminal 里跑，不要塞进别的 app 的沙箱里跑：
macOS 会阻止沙箱内的进程读取 Lévin 的 `config.json`。

### Windows

Lévin 有 Windows 版本：GitHub releases 里除了 arm64 的 `.dmg`，还有
`Levin-Harness-<version>-x64.exe`。先装它，再跑下面的脚本——这个脚本**还没有**在真实的
Windows 机器上跑过，请当作「已审查、未验证」。

Windows 上的 novadesk 是 `novadesk.exe`（带界面）或 `novadesk-cli.exe`（命令行构建）。除非你自己
加过，它们都不在 PATH 里，所以脚本会去找常见位置，也会看你的 Downloads 文件夹。

在 **PowerShell** 里：

```powershell
irm https://raw.githubusercontent.com/YaoYinYing/levin-harness-connector/main/install.ps1 | iex
```

因为这一行是用 `iex` 执行的，带不了参数；想要 `-Create`、`-List`、`-Link`、`-Spec`、
`-NovaDesk`，就克隆一次：

```powershell
git clone https://github.com/YaoYinYing/levin-harness-connector.git
cd levin-harness-connector
powershell -ExecutionPolicy Bypass -File .\install.ps1 -List        # 看有哪些条目
powershell -ExecutionPolicy Bypass -File .\install.ps1             # pin 一个
powershell -ExecutionPolicy Bypass -File .\install.ps1 -Create     # 先建一个，需先退出 Lévin
powershell -ExecutionPolicy Bypass -File .\install.ps1 -Link       # 顺便生成 `novadesk` 命令
```

它去哪里找 novadesk：先 PATH，然后 `%LOCALAPPDATA%\Programs\novadesk\`、`%LOCALAPPDATA%\novadesk\`、
`%ProgramFiles%\novadesk\`、`%ProgramFiles(x86)%\novadesk\`、`%USERPROFILE%\novadesk\`，以及
`%USERPROFILE%\Downloads\` 里下载的 release 包。要用别的位置，给
`-NovaDesk "C:\path\to\novadesk.exe"`。

Lévin 的配置在 `%APPDATA%\levin-harness\config.json`；`pin-slot.mjs` 会去那里找，因为
Windows 上的 `node.exe` 报的是 `platform === "win32"`。pin 请在 **PowerShell**（或 cmd）里
用 Windows 的 Node 跑——在 Git Bash 里也行，因为 Node 仍然报 win32；但不要用 WSL 里的
`node`，那会报 linux。如果 novadesk 跑在 Windows 上，就用 Windows 脚本：对 novadesk 来说 WSL
是另一台机器。

`-Link` 会写 `%LOCALAPPDATA%\Microsoft\WindowsApps\novadesk.cmd`，这个目录本来就在 PATH 里：
不用新增目录，而且以后挪动 `novadesk.exe` 也依然有效。

### Linux

Lévin 发布了 Linux 包：GitHub releases 上有 `Levin-Harness-<version>-amd64.deb`、`.rpm`
和 AppImage（另有 arm64 构建）。装好其中一个，先运行一次让它写出
`~/.config/levin-harness/config.json`，然后：

```sh
curl -fsSL https://raw.githubusercontent.com/YaoYinYing/levin-harness-connector/main/install.sh | sh
```

novadesk 在 Linux 上的命令行是 release 里的 `novadesk-cli-linux-amd64`；把它按 `novadesk` 或
`novadesk-cli` 的名字放进 PATH，或者丢到 `~/.local/bin`，或者用
`NOVADESK=/path/to/novadesk-cli` 指定。

这条路径在一台真实的 Debian 13 x86_64 机器上端到端跑通过（见 [已验证](#已验证)）：
无头启动 Lévin（`xvfb-run`）让它生成配置，安装脚本加插件并 pin 条目，
连接 / 换模型 / 断开之后配置文件被逐字节还原。

WSL 在这里算 Linux。但如果 novadesk 跑在 Windows 上，WSL 里的那个 Lévin 与 novadesk 看到的
不是同一个安装，两边请放在同一侧。

### 安装脚本的参数

| 参数（`install.sh`） | 参数（`install.ps1`） | 作用 |
| --- | --- | --- |
| `--link` | `-Link` | 把 `novadesk` 命令放进 PATH（macOS/Linux 是 `~/.local/bin`，Windows 是 `WindowsApps`） |
| `--create` | `-Create` | 还没有可用条目：先往 Lévin 配置里加一条（**先退出 Lévin**），并留下 `config.json.bak-…` |
| `--list` | `-List` | 打印 Lévin 的模型条目和它们的 id，然后停止 |
| `--dry-run` | — | 只说 pin 会写什么，不做任何修改 |
| `NOVADESK=…` | `-NovaDesk …` | novadesk 不在常见位置时指定其路径 |
| `SPEC=…` | `-Spec …` | 从别的仓库或本地目录安装 |

用 `curl … | sh` 时，参数要这样传：
`curl -fsSL …/install.sh | sh -s -- --link`。

### 两边各自把文件放在哪

| | Lévin 安装包 | Lévin 的 `config.json` | novadesk 的插件 |
| --- | --- | --- | --- |
| macOS | arm64 `.dmg` | `~/Library/Application Support/Levin/config.json` | `~/.config/novadesk/plugins/node_modules/` |
| Windows | `x64.exe` | `%APPDATA%\levin-harness\config.json`（未在 Windows 验证） | `%USERPROFILE%\.config\novadesk\plugins\node_modules\` |
| Linux | `amd64.deb`、`.rpm`、AppImage | `~/.config/levin-harness/config.json`（**已验证**，Debian 13） | `~/.config/novadesk/plugins/node_modules/` |

所有平台上，只要设了 `$LEVIN_HARNESS_CONFIG_DIR/config.json` 就以它为准（Lévin 自己也认它），
而 `pin-slot.mjs --config <path>` 优先级最高。找不到文件时，它会把试过的每个路径都打印出来。

### 然后在应用里

**novadesk → Agents → Lévin 那一行 → 选一个模型。** Lévin 在会话开始时读取模型，
所以发下一条消息或者开个新会话就生效。

撤销：在这一行里选回 Lévin 原来的模型，或者

```sh
novadesk levin-harness default
```

Lévin 的 `config.json` 会被逐字节还原（novadesk 会暂存它写过的每个键；已在沙箱里验证）。
Windows 上用完整的
`"$env:LOCALAPPDATA\Programs\novadesk\novadesk.exe" levin-harness-connector default`，
或者用 `-Link` 生成的 `novadesk levin-harness default`。

### 手动安装

只在调试安装过程时用。在 novadesk 界面里加插件是不够的（见上文），所以下面这几步就是
安装脚本真正做的事：

```sh
novadesk plugin add github:YaoYinYing/levin-harness-connector
node ~/.config/novadesk/plugins/node_modules/levin-harness-connector/tools/pin-slot.mjs
novadesk plugin off levin-harness-connector
novadesk plugin on  levin-harness-connector
```

Windows 上插件目录是
`%USERPROFILE%\.config\novadesk\plugins\node_modules\levin-harness-connector`，
`novadesk` 是 `novadesk.exe`。

留意 novadesk 用的两个名字。**包名** `levin-harness-connector` 是给
`plugin add/off/on/list` 用的；**agent id** `levin-harness` 才是选模型时用的：

```sh
novadesk levin-harness group/superman     # 给这个 agent 选一个模型
novadesk levin-harness                    # 看当前用的模型
novadesk levin-harness default            # 断开，还原 Lévin 的配置
```

## 为什么需要 `pin-slot`

novadesk 的 agent 插件跑在 novadesk 自己进程内的 `moejs` 里——没有 Node、没有 `fs`、
没有 `process.env`——而且它们**只能写 JSON 里已经存在的键路径**（`internal/edit`：
gjson 路径命中就原地替换，没命中就新建）。

Lévin 把模型都存在数组 `llmConfigs` 里。在 novadesk 0.1.3686 上实测，agent 插件写一个
不存在的位置是破坏性的：

| 插件写的是 | 文件变成 |
| --- | --- |
| `llmConfigs.0.model`（数组至少有 1 条） | 正常 |
| `llmConfigs.<index>.model`（index 超出） | `"llmConfigs": {"<index>": {…}}` —— **所有模型都没了** |
| `llmConfigs.#(id=="missing").model` | `"llmConfigs": {"#(id==\"missing\")": {…}}` —— **所有模型都没了** |

所以插件从不新增任何东西：它只写一个已存在的条目，用条目自己的 `id` 定位——Lévin 在
模型重新排序时也会保留这个 id：

```js
llmConfigs.#(id=="<uuid>").model
```

`tools/pin-slot.mjs` 把这个 id 写进 `slot.js`，并且在写之前确认它真的在 `config.json` 里
——打错一个字也到不了 novadesk。当 `ENTRY_ID = null`（本仓库的默认状态）时，`agent.js` 直接
抛错，novadesk 什么也不会加载，所以全新克隆的仓库也不可能损坏配置。

| 命令 | 作用 |
| --- | --- |
| `node tools/pin-slot.mjs` | pin 指向 `localhost:3425`（novadesk 的网关）的那个条目 |
| `--list` | 打印所有条目：序号、id、名字、模型 |
| `--id <uuid>` | 按 id pin 指定条目 |
| `--create` | 先往 `config.json` 里加这样一个条目（需退出 Lévin），再 pin 它 |
| `--config <path>` | 读另一个 `config.json`（测试、副本） |
| `--dry-run` | 只说会做什么，不写任何东西 |

`--create` 是文本级追加：找到数组的闭合方括号，插入一个成员，其余每一个字节——注释、
键顺序、缩进——都保持原样，并在旁边留一份 `config.json.bak-<timestamp>`。

在 Lévin 里删掉那个模型之后、或者在另一台机器上安装之后，都要重新 pin。

## 它会写入什么

连接时，写进被 pin 的那个条目：

| 键 | 值 |
| --- | --- |
| `name` | `Lévin`（断开时 novadesk 会还原原来的名字） |
| `api` | `openai-responses` |
| `baseUrl` | novadesk 的网关，例如 `http://localhost:3425/v1` |
| `apiKey` | `novadesk-levin-harness` |
| `model` | novadesk 的模型 id，例如 `group/superman` |
| `contextWindow`、`maxTokens`、`supportsImageInput` | 仅当 novadesk 知道该模型的这些信息时才写 |

文件里其它任何地方都不会被动到；`isDefault`、其它 provider 和 `mcpServers` 都保持原样。

## 图标

`icon-data.js` 里存着 Lévin 的应用图标（128 px PNG）的 `data:` URI，由 `agent.icon`
引用。novadesk 会把它解码一次到 `~/.config/novadesk/icons/<hash>.png`，然后用在这个 agent 行、
它的模型选择器和用量页上。`icon.png` 是同一张图，供 README 和 GitHub 仓库卡片用。

图标是 Lévin 的应用图标，归 Lévin 所有；放在这里只是为了给 Lévin 自己那一行贴标签，
与其它 novadesk agent 的做法一致。如果你要发布分支版本，请换成自己的图。

## 局限

- **请求本身的 User-Agent 仍然是 `pi/…`。** novadesk 优先按 key 路由和归属，所以用量、
  请求账本和路由规则都写 `levin-harness`；但如果某个厂商或网关中间件直接看
  `User-Agent`，它看到的还是 pi。要彻底去掉这个字符串，得改 Lévin，不是插件能做的。
- **会写 `name`，但不会写 `isDefault`。** novadesk 不决定 Lévin 哪个条目是默认条目；
  它只填你为它选了模型的那一行。
- **只有一个条目，而且它必须存在。** 在 Lévin 里删掉那个模型，插件就会指向一个不存在的
  id，而这正是那个破坏性场景——重新 pin。`agent.js` 防的是「从未 pin」，不是
  「pin 过了但被删了」：删完记得 `node tools/pin-slot.mjs`。
- **Lévin 在会话开始时读取模型**，所以已经打开的会话会继续用它开始时的模型。

## 已验证

真实 Linux 机器，不是模拟：Debian 13 (trixie) x86_64，Lévin 2.1123.1
（`amd64.deb`，用 `dpkg-deb -x` 解包，`xvfb-run` 启动），novadesk 0.1.3830
（`novadesk-cli-linux-amd64`）：

- Lévin 生成了 `~/.config/levin-harness/config.json`，里面是 `llmConfigs: []`，
  正是安装脚本必须处理的全新安装场景。
- `sh install.sh --create` 在 `llmConfigs[0]` 追加了一条，数组仍然是 JSON 数组，
  写了 `.bak-<timestamp>`，把 `CONFIG = ~/.config/levin-harness/config.json` 和条目 id
  pin 进 `slot.js`，并重新加载插件。随后 `novadesk ls` 列出了这个 agent 行。
- `novadesk levin-harness novadesk/lab/mm1` 把 `api`/`baseUrl`/`apiKey`/`model` 写进该条目，
  数组完好；`... mm2` 只改了模型；`novadesk levin-harness default` 之后文件与连接前的副本
  完全一致（`diff` 为空）。
- CLI 选模型用 agent id `levin-harness`，`plugin` 系列命令用包名
  `levin-harness-connector`；用错只会打印已知 agent id 列表。

沙箱里的 novadesk 0.1.3686，对本仓库自己的文件、针对一份真实配置副本
（含模型条目数组、另一个 provider、`mcpServers`）测试：

- 不 pin → `agent plugin … didn't load: … no model entry pinned yet`；
  `novadesk ls` 没有 Lévin 行；`config.json` 未变。
- `node tools/pin-slot.mjs --list` 打印每个条目的序号、id、名字、模型；pin 会挑出指向
  `localhost:3425` 的那个条目，并且只把 id 写进 `slot.js`。
- `novadesk levin-harness novadesk/lab/mm1` → 被 pin 的条目获得
  `name`/`api`/`baseUrl`/`apiKey`/`model`；`llmConfigs` 仍是 3 条数组；另外两条和
  `mcpServers` 未被动到。
- 换模型 → 断开（`novadesk levin-harness default`）→ 与连接前的文件 `diff`：为空。
- 对 2 条数组执行 `--create` → 3 条，仍是数组，其它字节一致，写出
  `config.json.bak-<timestamp>`。
- 图标：`data:` URI 被解码一次到 `~/.config/novadesk/icons/05565db4c1c2acb6.png`。
- 归属：`POST /v1/chat/completions`，带 `Authorization: Bearer novadesk-levin-harness` 和
  `User-Agent: pi/1.4.0 …`，在 `usage.jsonl` 里产生 `"agent":"levin-harness"`。

## 许可

MIT —— 见 [LICENSE](LICENSE)。
