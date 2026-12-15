# 用 NovaDesk 自己的代码验证这个插件

`test/agent.test.mjs` 只检查插件自己的声明。真正决定“NovaDesk 收不收、写不写、能不能
恢复、Plugins 页认不认”的是 NovaDesk 的源码：`internal/plugin`（发现与安装）、
`internal/agentplug`（编译 Agent 模块）、`internal/agent`（`plugged` 适配）、
`internal/provider`（图标）和 `internal/edit`（写配置）。下面的探针直接跑在那份源码
里，用 NovaDesk 自己的加载器和写入器，而不是猜协议。

## 跑法

```sh
git clone --depth 1 --filter=blob:none https://github.com/yetone/novadesk /tmp/novadesk-src
cd /tmp/novadesk-src
git sparse-checkout set internal third_party
git checkout

# 五份探针各自落进对应的包（Go 一个目录只能有一个 package）
cp <此仓库>/test/novadesk/agent/egent_probe_test.go      internal/agent/
cp <此仓库>/test/novadesk/agentplug/egent_probe_test.go  internal/agentplug/
cp <此仓库>/test/novadesk/edit/egent_probe_test.go       internal/edit/
cp <此仓库>/test/novadesk/plugin/egent_probe_test.go     internal/plugin/
cp <此仓库>/test/novadesk/provider/egent_probe_test.go   internal/provider/

export EGENT_PLUGIN_DIR=<此仓库>
export EGENT_PROBE_CONFIG=$HOME/.egent/config.json
go test ./internal/agent ./internal/agentplug ./internal/plugin ./internal/provider ./internal/edit \
  -run 'Egent' -v
```

`third_party/` 必须一起检出：NovaDesk 的 `go.mod` 用 `replace` 指向它，缺了这个目录连
`agentplug` 都编译不了。

## 每份探针说什么

| 探针 | 用 NovaDesk 的什么 | 通过意味着 |
| ---- | ---------------- | ---------- |
| `agent` | `plugged()` 适配 | egent 的行从 `~/.egent` 认出来（也可以只凭 PATH 上的 `egent` 命令），`Path` 指向 `~/.egent/config.json`、`Dir` 指向 `~/.egent`，`Notice` 会提示重启 egent |
| `agentplug` | `agentplug.Compile` + `Connect` | 描述符过 `Desc.check`（id、`agent.format`、`agent.model` 点路径、settings 路径不撞 NovaDesk 自己的键），`connect` 写出的正好是 `llm.provider` / `llm.base_url` / `llm.api_key` 三个点路径 |
| `plugin` | `plugin.Agent` | `package.json` 的 `novadesk.agent` 指向的文件存在，且包除这个 Agent 之外什么都不跑（没有 `main`、`exports`） |
| `provider` | `provider.PluginOwnIcon` | `agent.icon` 的 PNG data URI 被 NovaDesk 当场收下并存成 `file:…png`，不用等网络 |
| `edit` | `edit.SetJSON` / `DelJSON` | 写进一份真实 `config.json` 的副本时只动那四个键，其他设置（含 `llm.web_search`、`llm.subagent_model`）一字不动；把用户原来的值写回去后文件与原来逐字节相同 |

`EGENT_PROBE_CONFIG` 指一份真实的 egent 配置：egent 在用户目录里跑过就有一份。探针
只读写它自己的临时副本，不会碰那份真文件。

## Discover 那一条（要不要带 hashtag）

`test/novadesk/discover/` 是一份**程序**而不是测试：NovaDesk 的测试全程离线
（`internal/testenv.Offline`），问 GitHub 的那一半只能从测试外面跑。

```sh
cd /tmp/novadesk-src
mkdir -p cmd/egentdiscover && cp <此仓库>/test/novadesk/discover/*.go cmd/egentdiscover/
GH_TOKEN=$(gh auth token) go run ./cmd/egentdiscover jiawei666/novadesk-agent-egent
```

它先按 NovaDesk 的原查询（`topic:novadesk-plugin archived:false fork:false`，按星数倒序，
翻完每一页）确认仓库在不在，再按 NovaDesk 画列表的方式问四遍 `TaggedRepos`，打印
`kind` / `name` / 图标字节数 / 摘要。带 token 跑是为了不吃匿名搜索的每分钟 10 次限额；
列表一两轮才齐是正常的——NovaDesk 每页只等 8 秒，没读完的下次再问。

实测（2026-12）：

```
search: 9 pages, 841 repositories tagged, jiawei666/novadesk-agent-egent listed: true
discover ask 4: 814 entries, err 10 repositories ... couldn't be read from GitHub: no answer in 8s
  jiawei666/novadesk-agent-egent: kind=agent name="egent" package=novadesk-agent-egent@0.1.0 icon=10822 bytes
  summary=map[en:Connect NovaDesk gateway models to egent zh:把 NovaDesk 网关的模型接入 egent]
```

也就是说：仓库上的 `novadesk-plugin` topic 是让 NovaDesk 找到它的唯一条件，`package.json`
的 `novadesk.agent` / `novadesk.name` / `novadesk.icon` / `novadesk.summary` 决定卡片长什么样。
