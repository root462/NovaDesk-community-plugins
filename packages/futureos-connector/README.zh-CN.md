# futureos-connector

[English](README.md) | 简体中文

一个 [novadesk](https://usenovadesk.ai) **agent 插件**：让 FutureOS 在 novadesk 的 **Agents** 页面
里拥有自己独立的一行——用 FutureOS 的名字、FutureOS 的图标，用量也记在它自己名下，
而不是记在它的 HTTP 客户端自称的名字下面。

## 为什么需要它

novadesk 按请求携带的 API key 把调用归属到某个 agent。FutureOS 用自己的 JSON 文件保存
provider 配置，所以这个插件写了一个 provider，指向 novadesk 的网关并带上
`novadesk-futureos` 这个 key——novadesk 会把用该 key 发出的每个请求都记成 `futureos`。
在开发它的这台机器上实测：FutureOS 发起的一次运行落在 `~/.config/novadesk/usage.jsonl` 里，
记为 `"agent":"futureos"`、`"req":"group/levin-power"`。

同一个 key 也让 novadesk 的 Agents 页、模型选择器和用量页为它有一行、一个名字和一个图标，
于是 FutureOS 和别的 agent 一样可以被选择、被计量。

## 安装

**不要用 novadesk 自带的插件浏览器安装本插件。** novadesk 的 *Plugins → 添加插件* 只把包装
下来就结束了：`slot.js` 被 pin 之前 agent 模块会拒绝加载，而 novadesk 没有办法去执行这个
pin。结果是插件显示为「已安装」，`novadesk plugin` 里报错（“didn't load: not pinned yet”），
Agents 页没有 FutureOS 这一行。下面这些脚本做的就是这一步——而且它们还要在 FutureOS 里
建 provider，那是任何插件都做不到的。

### 先退出 FutureOS

FutureOS 的 Agent 是 `models.json` 和 `auth.json` 的唯一写入者。在它运行时写进去的
provider，会在它下一次保存时丢掉，所以安装脚本一旦发现 FutureOS 的 socket 有人在应答
就会停下。关掉 FutureOS 的窗口，它内嵌的 Agent 也会一起退出。

### macOS 和 Linux

```sh
curl -fsSL https://raw.githubusercontent.com/YaoYinYing/futureos-connector/main/install.sh | sh
```

需要 Node.js 18+（`node --version`）。请在终端里跑，不要塞进别的 app 的沙箱里。

Linux 上 novadesk 的命令行是 release 里的 `novadesk-cli-linux-amd64`：把它按 `novadesk` 或
`novadesk-cli` 的名字放进 PATH，或者丢到 `~/.local/bin`，或者用 `NOVADESK=/path/to/novadesk-cli`
指定。

### Windows

PowerShell：

```powershell
irm https://raw.githubusercontent.com/YaoYinYing/futureos-connector/main/install.ps1 | iex
```

因为这一行是用 `iex` 执行的，带不了参数；想要 `-List`、`-DryRun`、`-NoModels`、`-Force`、
`-Link`、`-NovaDesk`、`-Spec` 就克隆一次：

```powershell
git clone https://github.com/YaoYinYing/futureos-connector.git
cd futureos-connector
powershell -ExecutionPolicy Bypass -File .\install.ps1 -List     # 现在配成了什么样
powershell -ExecutionPolicy Bypass -File .\install.ps1           # 配置并 pin
powershell -ExecutionPolicy Bypass -File .\install.ps1 -Link     # 顺便生成 `novadesk` 命令
```

**`install.ps1` 还没有在真实的 Windows 机器上跑过。** FutureOS 确实有 Windows 版本
（它文档里写了 macOS、Windows、Linux），这个脚本用的是同样的步骤和同样的
`%USERPROFILE%\.future\agent` 路径，但请当作「已审查、未验证」。有真机验证的是
macOS/Linux 那个脚本。

### 安装脚本写了什么

FutureOS 把这件事拆在三个文件里，而 novadesk 只写一个，所以另外两个由安装脚本写。

| 文件 | 写入内容 | 之后由谁写 |
| --- | --- | --- |
| `~/.future/agent/models.json` | **一个 provider** `novadesk`，处于**惰性**状态：`baseUrl` 为 `http://127.0.0.1:9/v1`、`models: []`。连接时写入网关与模型目录，断开时还原成这两个值 | novadesk（通过插件） |
| `~/.future/agent/auth.json` | `novadesk: { type: "api_key", key: "novadesk-futureos" }` | 安装脚本 |
| `~/.future/agent/settings.json` | 通常为空；只有在 FutureOS 自己内部换模型时，才会有它写的 `defaultModel` | FutureOS |

每次写入都会在旁边留一份 `*.bak-<时间戳>`，值本来就对时不会写。文件是合并而不是替换：
你原有的 provider、key 和设置都保持原样。

## 模型是怎么被选中的

两个键，都在 novadesk 拥有的那个文件里：

| 状态 | `baseUrl` | `models` | FutureOS 的表现 |
| --- | --- | --- | --- |
| 已安装（未连接） | `http://127.0.0.1:9/v1` | `[]` | 没有 novadesk 模型，任何请求都不经过 novadesk |
| 已连接 | `http://127.0.0.1:3425/v1` | novadesk 的模型目录，你选的排第一 | 用你选的那个 |

`models[0]` 就是 novadesk 接入的那个模型——FutureOS 在没有默认模型时使用 provider 的第一个
模型，所以 novadesk 的 Agents 行里选的东西不需要再去写第二个文件就生效。你选择的渠道体现在
名字里（`west-lake-ts: Qwen`）；而在 FutureOS 内部换模型，是它自己写 `defaultModel`
（`novadesk/west-lake-ts/Qwen`），立即生效。

## 只加一个 provider，以及模型列表为什么在它里面

连接器只往 FutureOS 里加**一个** provider——`novadesk`——绝不把 novadesk 的渠道变成一个个
provider：渠道会变，作为「结构」写进别的应用，每次变动都要迁移。

这个 provider 同时承载 novadesk 的模型目录，因为 FutureOS 不会把未声明的模型 id 透传给网关
（FutureOS 2.1.2 实测：会回退到 provider 的第一个模型并失败）。这份列表正是让用户能在
**FutureOS 内部**切换模型的东西，而且它由插件在**连接时**写入，不是安装器——所以断开时
它会一起消失。

插件做得到这件事的原因：novadesk 会记住并还原它在「插件指定的那一个文件」里写过的每个键。
地址和列表都在 `models.json` 里，于是一次断开就同时撤销两者。

## 使用流程

1. **一条命令安装** —— `install.sh`（见下）。它会装插件、把 novadesk 的 provider 写进
   FutureOS，并记住 FutureOS 安装前的样子。
2. **novadesk → Agents → FutureOS 那一行 → 选一个模型或路由组。** 那一行列的是 novadesk
   自己的目录，所以 `group/…`、`auto/…` 这些组和单个模型都在里面。
3. **启动 FutureOS，直接用。** 你选的模型就是 `defaultModel`。
4. **在 FutureOS 里换模型** —— 它自己的选择器会列出 novadesk 的全部模型，每个名字前面是该模型
   来自的渠道（`west-lake-ts: Qwen`、`auto: DeepSeek V4.1 Flash 1017`）。选中后下一条消息
   就生效，**不用重启**；novadesk 那一行也会跟着变，因为两边读的是同一个键。
5. **退出 FutureOS，然后在 novadesk 里断开** —— novadesk → Agents → FutureOS 那一行 → 断开。
   provider 回到惰性状态：没有模型、`baseUrl` 指向无人应答的地址，于是 FutureOS 启动时
   和安装前一模一样（`future-agent: no model configured yet`），也不会再经过 novadesk。
   实测：断开前 57 个模型，断开后 0 个，之后再跑一次完全没有产生 novadesk 用量。

   如果你要连 provider 条目和 key 也一并清掉（出厂级还原）——克隆里跑，或直接从仓库跑：

   ```sh
   sh install.sh --uninstall                       # 在克隆目录里
   curl -fsSL https://raw.githubusercontent.com/YaoYinYing/futureos-connector/main/install.sh | sh -s -- --uninstall
   ```

   `-s --` 不能省：否则 `sh` 会把 `--uninstall` 当成它自己的选项。通过管道执行时没有脚本
   目录，安装器会下载最新的 `tools/pin-slot.mjs` 来跑——即使插件已经被移除也能用。

   它会删掉 provider、key，并把 `models.json`、`settings.json`、`auth.json` 恢复成安装前
   原样——如果本来没有这些文件，就删掉。

   旧版本连接留下的 provider 没有对应的还原记录，那一次断开不会起作用。退出 FutureOS 后先跑
   一次 `curl …/install.sh | sh -s -- --reset`，之后的连接/断开就成对了。

   断开唯一无法撤销的：如果你曾在 FutureOS 内部换过模型，它自己的 `defaultModel` 仍写着某个
   novadesk 模型。provider 惰性化之后没有人能解析它，`--uninstall` 会把它清掉。

## 手动安装

只在调试安装过程时用。在 novadesk 界面里加插件是不够的（见上文），所以下面这几步就是
安装脚本真正做的事：

```sh
novadesk plugin add github:YaoYinYing/futureos-connector
node ~/.config/novadesk/plugins/node_modules/futureos-connector/tools/pin-slot.mjs
novadesk plugin off futureos-connector
novadesk plugin on  futureos-connector
```

留意 novadesk 用的两个名字。**包名** `futureos-connector` 是给 `plugin add/off/on/list`
用的；**agent id** `futureos` 才是选模型时用的：

```sh
novadesk futureos group/levin-power   # 给这个 agent 选一个模型
novadesk futureos                     # 看当前用的模型
novadesk futureos default             # 断开，还原 FutureOS 的设置
```

provider 那部分也可以用 FutureOS 自己的 CLI 做，桌面端 Providers 页做的就是同一件事——
想核对安装脚本写的是不是一回事，可以用它：

```sh
future models provider set novadesk --name novadesk --api openai-completions \
  --base-url http://127.0.0.1:3425/v1 --key novadesk-futureos
future models providers --json      # 看 hasApiKey: true 和模型列表
```

这条命令需要 FutureOS 的 Agent 在运行——而那种情况下写 provider 本来就是它的事，
不是安装脚本的事。

## 为什么需要 `pin-slot`

novadesk 的 agent 插件跑在 novadesk 自己进程内的 `moejs` 里——没有 Node、没有 `fs`、
没有 `process.env`、也没法执行命令。它们**只能写一个 JSON 文件里已经存在的键路径**。
而 FutureOS 的配置是三个文件，其中只有 `settings.json` 里有 novadesk 运行时该改的东西。

其余部分由 `tools/pin-slot.mjs` 做一次：

| 命令 | 作用 |
| --- | --- |
| `node tools/pin-slot.mjs` | 建立/刷新 `novadesk` provider、同步 novadesk 的模型目录、写入 key、pin `settings.json` |
| `--list` | 打印路径、provider、key 和模型数量 |
| `--dry-run` | 只说会改什么，不写任何东西 |
| `--no-models` | 不动 provider 的模型列表 |
| `--force` | 即使 FutureOS 在运行也写；并覆盖指向别处的同名 `novadesk` provider |
| `--gateway <url>` | novadesk 的网关，默认 `http://127.0.0.1:3425/v1` |
| `--key <key>` | agent key，默认 `novadesk-futureos` |
| `--dir <path>` | FutureOS 的家目录不是 `~/.future` 时指定（或用 `FUTURE_HOME`） |

有一个细节它不交给运气：**`defaultModel` 必须在 novadesk 第一次写它之前就存在于
`settings.json` 里。** novadesk 会记住每个键在写入前的值并还原，而原本不存在的键，断开后
会变成一个值而不是消失——在 novadesk 0.1.5085 上实测：novadesk 创建的键，断开后仍留在
`settings.json` 里。所以安装脚本在键缺失时会补上 `"defaultModel": ""`；FutureOS 把空串
读作「没有默认模型」，这本来就是这个键缺失时的含义。

## 局限

- **模型列表是连接时取的快照。** novadesk 的目录在连接时被复制进 FutureOS，因为 FutureOS 不会
  透传未声明的 id，而且只在 Agent 启动时读一次 provider 的列表。novadesk 之后新增的模型需要
  重跑一次 `install.sh`（先退出 FutureOS）**再重新连接一次**，插件才会把新列表发给 FutureOS。
- **渠道写在模型名里。** 那是 FutureOS 除 id 之外唯一为单个模型显示的文字，而 `·` 和中文会被
  拒绝，所以写成 `west-lake-ts: Qwen` 而不是 `Qwen · west-lake-ts`。
- **`novadeskModel` 是一个多余的键。** FutureOS 会忽略不认识的设置键，novadesk 断开时也会删掉
  它——但如果 FutureOS 哪天改成用强类型结构整体重写 `settings.json` 而不是合并，这个键就
  会消失，novadesk 那一行也就显示不出当前模型。`defaultModel` 本身是 FutureOS 的真设置，
  不受影响。
- **不带价格。** novadesk 的 `/v1/models` 给的是每 token 的价格和它自己的币种，而 FutureOS
  要的是每 100 万 token 的价格；猜错币种会让每次请求的费用标签都是错的，所以连接器只复制
  名称、上下文窗口、最大输出、是否支持图片和 reasoning 标记。
- **provider 必须用 `openai-completions`。** FutureOS 只接受 `openai-completions`、
  `openai-responses` 和 `anthropic`；`openai` 会被拒绝为
  “unsupported provider API type”。连接器用 `openai-completions`，也就是 novadesk 网关
  为 `/v1/chat/completions` 提供的协议。
- **FutureOS 自己的选择器里还能看到别的 provider。** 这个插件不隐藏也不删除其它 provider，
  它只是加了一个，并把默认模型指向它。
- **断开后会留下一个空的 provider 条目。** FutureOS 的 Providers 页里仍能看到 `novadesk`，
  但 `models: []`、地址惰性——不路由、不提供任何模型；要移除条目用 `--uninstall`。
- **选择器里的模型是 novadesk 目录的快照。** 已列出的模型在 FutureOS 内切换立即生效；
  novadesk 之后新增的模型，需要重跑一次安装器（先退出 FutureOS）才会出现。
- **一个 agent，一个 provider id。** 连接器占用 provider id `novadesk`。如果你已经有一个
  同名但指向别处的 provider，它会拒绝，除非你传 `--force`。

## 已验证

macOS 27.0.1（arm64）、FutureOS 2.1.2（`com.futureos.desktop`，Developer ID：Future Gene
Technology (hangzhou) Co., Ltd）、novadesk 0.1.5085、Node 26.12.0：

- FutureOS 此前从未配置过：没有 `models.json`、没有 `settings.json`、没有 `auth.json`
  ——正是全新安装的情况。
- `node tools/pin-slot.mjs` 用 novadesk `/v1/models` 的 64 个模型建好了 `novadesk` provider，
  把 key 写进 `auth.json`，并 pin 了 `SETTINGS = "~/.future/agent/settings.json"`。
  FutureOS 的 Agent 在这个配置上启动，列出该 provider 且 `hasApiKey: true`。
- `novadesk plugin add` + `plugin on` → `novadesk ls` 出现 FutureOS 行，指向
  `~/.future/agent/settings.json`。
- `novadesk futureos group/levin-power` → `settings.json` 多了
  `"defaultModel": "novadesk/group/levin-power"` 和 `"novadeskModel": "group/levin-power"`；
  `novadesk futureos` 能显示该模型。
- 在 FutureOS 的 Agent 运行时，`future run --no-wait "Reply with exactly: ok"` 在
  `~/.config/novadesk/usage.jsonl` 产生一条 `"agent":"futureos"`、
  `"req":"group/levin-power"`、`"served":"deepseek-flash"`——整条链路成立：
  FutureOS → novadesk 网关 → 后面的模型。
- `novadesk futureos default` 把 `settings.json` **逐字节还原**（与连接前的副本 `cmp`：
  完全一致），多余的 `novadeskModel` 也消失了。
- 不 pin 时，插件拒绝加载，`novadesk ls` 没有 FutureOS 行。

之后在**出厂状态**的 FutureOS 上把五步全跑了一遍（macOS 27.0.1、FutureOS 2.1.2、
novadesk 0.1.5085，`~/.future/agent` 里三个文件都不存在）：

- `install.sh` → 插件装上、provider `novadesk` 以**惰性**状态建立
  （`baseUrl: http://127.0.0.1:9/v1`、`models: []`）、目录 pin 进插件、快照记录三文件原本不存在。
- `novadesk futureos group/levin-power` → provider 变成
  `baseUrl: http://127.0.0.1:3425/v1`、57 个模型，`group/levin-power` 排第一。
- 启动后 FutureOS 看到 57 个 novadesk 模型，跑一次用的是接入时选的模型：
  `"req":"group/levin-power"`、`"served":"deepseek-flash"`、`"agent":"futureos"`。
- **在 FutureOS 内部切换**（`future config set defaultModel novadesk/west-lake-ts/Qwen`，
  即它选择器写的那个键）→ 下一次 `"req":"west-lake-ts/Qwen"`，没有重启。
- **断开**（FutureOS 已关闭）→ `models.json` 回到连接前的惰性
  `baseUrl`/`models: []`；FutureOS 看到 **0** 个 novadesk 模型；之后再跑一次**没有**产生新的
  `"agent":"futureos"` 用量；Agent 日志是 `no model configured yet`，也就是全新安装的表现。
- 在此之上再 `--uninstall` → provider、key 与原本不存在的文件全部清掉。

把渠道区分开这件事试了三次，每次都是由实测决定的（novadesk 0.1.5085）：按渠道拆 provider
（`novadesk-west-lake-ts`）端到端是通的——`defaultModel: "novadesk-west-lake-ts/west-lake-ts/Qwen"`，
跑一次得到 `"agent":"futureos"`、`"req":"west-lake-ts/Qwen"`——但它把 novadesk 会变的结构
写进了 FutureOS。而「单个槽位模型 + 插件每次连接改写它」不可行：`models.json` 的改动不重启
Agent 不生效，等于每换一次模型都要重启 FutureOS。最终交付的是：一个 provider，渠道写在模型名里
——57 个 id、0 个重名，用 `novadesk/group/levin-power` 跑一次得到
`"req":"group/levin-power"`、`"agent":"futureos"`。

构建过程中踩到、并且已经修掉的两个坑，留给后来人：用本地目录
`novadesk plugin add ./dir` 安装时 `package.json` 必须有 `main`；`icon-data.js` 里长
`data:` URI 必须写成一行，moejs 不接受跨行的字符串字面量。

## 图标

`icon-data.js` 里存着 FutureOS 应用图标的 128 px PNG（`data:` URI），取自
`FutureOS.app/Contents/Resources/icon.icns`；`icon.png` 是同一张图，供本 README 和仓库
卡片使用。novadesk 会把它解码一次到 `~/.config/novadesk/icons/<hash>.png`，然后用在 agent 行、
模型选择器和用量页上。

图标是 FutureOS 的应用图标，归 FutureOS 所有；放在这里只是为了给 FutureOS 自己那一行
贴标签，与其它 novadesk agent 的做法一致。如果你要发布分支版本，请换成自己的图。

## 许可

MIT —— 见 [LICENSE](LICENSE)。
