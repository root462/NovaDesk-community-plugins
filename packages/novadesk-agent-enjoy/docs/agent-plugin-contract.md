# NovaDesk agent 插件契约

本文记录这个插件所依据的 NovaDesk 行为，来源是 NovaDesk 自己的源码
（`yetone/novadesk`，`internal/agentplug/agentplug.go`、`internal/agent/plugged.go`、
`internal/agent/agent.go`），以及官方文档
<https://raw.githubusercontent.com/yetone/novadesk/main/docs/reference.md>。

## 1. 怎么声明一个 agent 插件

`package.json` 里：

```json
{
  "type": "module",
  "main": "./index.mjs",
  "novadesk": { "agent": "./enjoy.agent.mjs" }
}
```

`main` 由 NovaDesk 的 **Bun 插件宿主**加载；`novadesk.agent` 指向的模块由
**moejs 沙箱**加载。两者是分开的。

## 2. 描述符的字段

```js
export const agent = {
  id: 'enjoy',
  name: 'Enjoy',
  icon: 'data:image/svg+xml;base64,...',
  dir: '~/.config/novadesk/enjoy',
  config: '~/.config/novadesk/enjoy-novadesk.json',
  format: 'json',
  notice: '...',
};
```

| 字段 | 含义 |
|---|---|
| `id` | 小写字母、数字、`.`、`_`、`-`。不能和内置 agent 撞名（`enjoy` 不在内置列表里） |
| `name` | Agent 页上显示的名字 |
| `icon` | `data:image/...` 或 https URL。**相对路径会被拒绝**（`internal/provider/plugin_icon.go` 的 `ownIcon`） |
| `dir` | 配置目录，存在即视为已安装 |
| `config` | NovaDesk 要写的**那一个文件** |
| `format` | `json` / `yaml` / `env`（不支持 toml） |
| `model` | 配置文件里存"当前模型 id"的点分路径。**不写就没有模型选择器** |
| `prefix` | 写模型 id 时加在前面（LiteLLM 风格，如 `openai/`） |
| `bin` | 需要在 PATH 上的命令，用于判断"已安装" |
| `ua` | 用来认出这个 agent 请求的 User-Agent 前缀 |
| `notice` | 改动后显示的提示（如"需要重启"） |
| `library` | `{instructions, mcp, mcpFormat, skills}`，可以整个不写 |

## 3. connect-only 模式

`internal/agent/plugged.go:408`：

```go
// only: the agent picks its model itself among those connect writes
// (#2374), so novadesk writes no model, and the switch is its one field
only := d.Model == ""
```

**描述符不写 `model` 字段时**：

- Agent 页上该行显示的是一个 **provider 开关**（`novadesk`），不是模型选择器；
- `a.ListsModels = true`，这一行会列出 NovaDesk 的模型；
- `connect()` 被调用时**不带 `model`**，只有 `{gateway, models, agent}`。

这正是 Enjoy 需要的：模型在 Enjoy 自己的下拉框里选。

`connect()` 返回**点分键路径 → 值**的扁平对象，NovaDesk 把它就地合并进
`agent.config` 指向的文件。数组是叶子，整体替换。

## 4. NovaDesk 写文件的方式

`internal/agent/plugged.go` 的 `pluggedFile.put`：

- 每个键路径单独写入，缺失的中间对象会被创建；
- 写之前按类型备份每个键的原值（`st.Had[k]`），原本没有的键记为 `"\x00"`；
- 断开时 `restore` 把原值写回去，原本没有的键被删掉；
- NovaDesk 写的文件用临时文件加重命名的方式落盘（`edit.SetJSON`）。

**插件不能要求 NovaDesk 写数据库**：`config` 只能是一个文件。

## 5. 检测（`internal/agent/agent.go` 的 `Detected()`）

没有插件专用的检测回调，用统一的启发式，命中任一即为"已安装"：

1. `dir` 存在，且不是别的应用的目录；
2. **`config` 指向的文件存在**；
3. `bin` 在 PATH 上。

所以 `dir` 指向插件自己的目录时，agent 一定出现在 Agent 页上。

## 6. connect 什么时候被调用

`internal/agent/plugged.go` 的 `wire(ref)`：

- 用户在 Agent 页上把 provider 打开（connect-only 模式）→ `wire("")`；
- 用户给这个 agent 选了 NovaDesk 的模型 → `wire(ref)`；
- NovaDesk 的模型目录变了 → `Sync()` → `wire(...)`。

每次都会先把该文件每个键的原值存进 NovaDesk 的 stash，断开时还原。

## 7. Bun 插件宿主

`package.json` 的 `main` 由 Bun 加载，`default` 导出形如：

```js
export default { id: 'enjoy-agent', server: runPlugin };
```

`runPlugin(input, options, env)` 在插件加载时被调用，是做安装期副作用
（找目标应用、监听文件、写数据库）的地方。NovaDesk 的宿主运行时是
**Bun 1.4.4**（`~/.cache/novadesk/bun/<version>/novadesk-bun.exe`），
`node:sqlite` 和 `bun:sqlite` 都能用（本插件优先 `node:sqlite`，
没有它的运行时退回 `bun:sqlite`）。

## 8. 没有给插件的接口

NovaDesk 没有给插件写任意文件的接口，插件只能：

- 让 NovaDesk 写它声明的那些键路径（`config` / `base` / `startup` 里的文件）；
- 在自己的 `main` 模块里用 Node/Bun 的 API 做别的事。

## 9. 内置 agent 的 id

`internal/agent` 里内置的 agent 包括 claude、codex、gemini、cursor、
deepseek-harness、astrabot、minimax-code、cline、qoder、qoder-cn、
grok、zcode、workbuddy、workbuddy-ai、codebuddy、kiro-crew、obsidian、
paimon、ante、mothx 等。`enjoy` 不在其中。
