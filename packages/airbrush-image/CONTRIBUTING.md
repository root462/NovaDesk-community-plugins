# NovaDesk Plugins 开发与入驻规范

本仓库收录给 [NovaDesk](https://github.com/yetone/novadesk) 网关的插件。本文件是**改动的验收标准**——PR 违反任何一条硬规则都不会被合并。

---

## 0. 本仓库里有什么

NovaDesk 插件是 **OpenCode 形态的 npm 包**：入口导出一个插件函数，返回 `{ tool: { … } }`，由 NovaDesk 的插件宿主（Bun）加载。装上后工具自动出现在：

| 位置 | 命名 |
| :--- | :--- |
| `/mcp/novadesk/tools`（全部插件的工具） | `<短名>_<工具名>`，如 `airbrush-image_generate_image` |
| `/mcp/novadesk/tools/<短名>`（单插件） | 工具原名，如 `generate_image` |
| **Library → MCP**（资源库） | 服务名 = 插件短名，如 `airbrush-image` |
| `/mcp/novadesk/hub`（MCP router 聚合） | `<短名>__<工具名>`，如 `airbrush-image__generate_image` |

## 1. 根目录硬规则

**NovaDesk 只能从 GitHub 仓库根安装插件**：`novadesk plugin add github:<owner>/<repo>` 走 bun 的 git 依赖，`#` 后缀是 git ref（分支/标签/commit），不是子目录——实测 `github:owner/repo#plugins/xxx` 会 404。官方文档也要求 *Keep package.json at the repository's root*。

因此：

- **当前仓库根 = `airbrush-image` 插件本身**（`package.json` / `index.js` 在根目录）。
- 收录第二个插件时：要么给独立仓库，要么放在 `plugins/<name>/` 并在 README 写明「clone 后 `novadesk plugin add ./novadesk-plugins/plugins/<name>` 按路径安装」。**仓库根只能属于一个插件。**

## 2. 插件形态硬规则

| 规则 | 原因 |
| :--- | :--- |
| 入口（`package.json` 的 `main`）**只导出插件函数**（推荐 `export default`） | 入口模块导出的每个函数都会被宿主当作插件调用 |
| 工具名匹配 `^[A-Za-z0-9_-]{1,48}$` | 宿主（host.js）的 `TOOL_NAME` 过滤 |
| 每个工具有 `description`（≤ 2000 字符）与 `execute(args, ctx)` | 宿主只收这样的工具 |
| `args` 用**纯 JSON Schema 对象**（`type: "object"` + `properties` + `required`） | 宿主对 JSON Schema 原样放行，不做 zod 默认值填充——**默认值必须在 `execute` 里自己补**，且 `required` 是唯一防线 |
| 零运行时依赖 | 宿主会装依赖但不跑安装脚本；能用 `fetch` 就不引包 |
| 密钥走插件选项（`novadesk.options` 建议 + `novadesk plugin options` 保存）或环境变量，**不进代码、不进工具返回** | 安全底线 |
| `execute` 里把 `ctx.abort` 传给 `fetch`；`AbortError` 转成友好话术 | 工具调用上限 55 秒，超时要给模型可行动的提示 |
| 供应商错误原样带回（Airbrush 的 `message` + HTTP 状态） | `429` 带「等 N 秒重试」、`402` 带余额不足，模型需要原文 |

## 3. 目录结构

```text
（仓库根 = 插件本体）
├── package.json        # name/version/main/type: module/novadesk:{icon,options}/keywords
├── index.js            # 插件入口（只导出插件函数）
├── <service>.js        # API 客户端与常量表
├── icon.svg            # 图标源文件；package.json 内嵌 data URI 版本
├── scripts/check.mjs   # 按宿主方式加载并检查（bun / node 均可运行）
├── tests/              # bun test；本地起假服务，不消耗真实额度
│   ├── <service>.test.js
│   └── plugin.test.js
└── .github/workflows/test.yml
```

## 4. 测试硬规则

- `bun test` 全绿才能合并；CI 在 PR 上跑同样内容。
- 测试**必须**覆盖：请求体字段与默认值、成功路径、供应商拒绝路径（4xx/5xx + `success:false`）、网络失败、本地参数校验、超时/中止、密钥来源（选项 → 环境变量 → 无密钥报错）。
- 对真实 API 的调用**不进 CI**；冒烟测试放 README 的沙箱流程，人工执行。

## 5. 发版

1. 改动代码与测试 → `bun test` 与 `bun scripts/check.mjs` 全绿。
2. `package.json` 的 `version` 语义化递增（`0.x` 阶段：不兼容改动升次版本）。
3. GitHub 仓库打 tag `v<version>`，README 里插件表格与价格表同步更新。
4. 云端网关升级：`novadesk plugin rm airbrush-image && novadesk plugin add github:otaku-say/novadesk-plugins`（或 `novadesk plugin update`），选项不会被删，装回即生效。

> 价格表（`airbrush.js` 的 `CREDITS`）变动时：同步更新 `index.js` 工具描述、README 表格，并加一条测试断言新数值。
