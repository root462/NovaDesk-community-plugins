# NovaDesk egent 插件工作规则

## 协议边界

- 本仓库只适配 egent，不复制 egent 的代码，也不让 egent 认识 NovaDesk。egent 只读自己的
  `~/.egent/config.json`；接入和断开都由 NovaDesk 按本插件声明的 `agent` 描述完成。
- `agents/egent.mjs` 由 NovaDesk 的 MoeJS 脚本环境读取，不等同于 Node.js。保持 `agent`
  与 `connect` 为静态 ES module 导出，不使用 `URL`、`import.meta`、`process`、`Buffer`、
  `require` 这类 Node 专有全局。只用数据字面量和对象。
- 不要给包加 `main`、`exports` 或 Bun 轮询逻辑。egent 的配置是 JSON，NovaDesk 的第三方
  Agent 插件协议直接编辑它；加了自己写文件的进程反而会和 NovaDesk 抢同一个文件。
- `agent.config` 写 egent 的真实配置文件，`agent.model` 是 NovaDesk 能认的点路径
  （`llm.model`）。`connect` 返回的键同样是点路径，且只能落在 NovaDesk 拥有的键上：
  `llm.provider`、`llm.base_url`、`llm.api_key`。
- `llm.base_url` 必须是网关的 `/v1` 地址（`gateway.v1`）。egent 自己在该地址后接
  `/responses`、`/models`，写成裸端口会让请求落到 `/responses`，网关不认。
- `agent.settings` 里是 egent 自己的值（现在只有 `llm.web_search`）：NovaDesk 不写默认值，
  接入期间不覆盖用户的取值，断开时也不动。不要在这些路径上再写 NovaDesk 自己的键，也不要
  用 `model`、`provider`、`effort`、`subagent` 当 setting 的 key。
- Agent 的标识保持 `egent`（小写、匹配 `^[a-z0-9][a-z0-9._-]{0,63}$`），不要占用 NovaDesk
  内置 Agent 的 id 或别名。

## 文件与识别

- egent 三个平台共用 `~/.egent/config.json`（Windows 上 `~` 是 `%USERPROFILE%`），所以
  只有一份 `agents/egent.mjs`。不要为了“像别的插件”按平台拆文件。
- `agent.dir` 用 egent 自己创建的配置目录 `~/.egent`，`agent.bin` 用 `egent`；NovaDesk 用
  这两者判断本机是否装了 egent。不要指向 /Applications 或某个 npm 全局目录，用户可能是
  npm、go install 或源码运行。

## 图标

两处图标都用自包含的 data URL，取自 egent 官网的 `favicon.svg`，固定深色皮肤
（`#25103a`，官网 favicon.ico 用的那一版），viewBox 外扩 6% 让四边留白一致：

1. `package.json` 的 `novadesk.icon` 控制“插件 → 已安装”卡片：`viewBox="0 0 24 24"`、
   圆角矩形 `rx="7.636"`、同名 `clipPath` 裁切内嵌 PNG 的 SVG data URL。
2. `agents/egent.mjs` 的 `agent.icon` 控制“使用 → Agent”列表行：128×128、RGBA、四角
   alpha 为 0 的 PNG data URL；源图放在 `assets/egent.png`（256×256）与
   `assets/egent.svg`（矢量）。

data URL 的内容变了哈希就变，NovaDesk 的图标缓存自然失效，所以不需要引用仓库 URL、也不
需要按版本 tag 同步。改图时用官网 `make-icons.py` 同款方式渲染，别手改 PNG。

## 验证与发布

依次完成：

1. `npm test`：覆盖描述符约束、`connect` 的三个键、两处图标的圆角与透明度、发布包内容。
2. 用 NovaDesk 自己的加载器验证：在 NovaDesk 源码里对 `agents/egent.mjs` 跑
   `agentplug.Compile` + `Connect`，确认描述符过 `Desc.check`、键是点路径。
3. 在临时目录里用 `edit.SetJSON` / `DelJSON` 对一份 egent 配置副本写入再删除，确认只动
   `llm.provider`、`llm.base_url`、`llm.api_key`、`llm.model`，其他设置与注释原样。
4. `git diff --check`，并确认发布包里有 `package.json`、`agents/egent.mjs`、
   `assets/egent.png`、`README.md`、`LICENSE`。

`~/.config/novadesk/plugins/node_modules/` 下是 NovaDesk 的本机安装副本，改仓库时不要动它；
由用户在 NovaDesk 里更新插件。
