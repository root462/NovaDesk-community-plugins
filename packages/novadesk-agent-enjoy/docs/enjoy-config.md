# Enjoy 的配置到底在哪

本文记录插件所依据的事实，全部来自 Enjoy 0.7.9 安装包里的源码
（`D:\Apps\Enjoy\resources\app.asar`，用 sourcemap 还原成 TypeScript 后阅读）。

## 结论速览

Enjoy 的 LLM 配置**只存在 SQLite 数据库里**，没有可以由外部编辑的 JSON 或环境变量路径。

| 位置 | 内容 |
|---|---|
| `<资源库>\<userId>\enjoy_database.sqlite` → `user_settings` 表 | `openai` = `{key, baseUrl, models}`；`gpt_engine` = `{name, models:{default,lookup,translate,analyze,extractStory}}` |
| `%APPDATA%\Enjoy\settings.json`（Windows） | 只有 `library`（资源库路径）、`proxy`、`user`。**没有 LLM 配置** |

`user_settings` 表结构：

```sql
CREATE TABLE `user_settings` (
  `id` UUID NOT NULL PRIMARY KEY,
  `key` VARCHAR(255) NOT NULL,
  `value` TEXT NOT NULL,
  `created_at` DATETIME NOT NULL,
  `updated_at` DATETIME NOT NULL
)
```

`value` 是 JSON 字符串。`key` 没有唯一索引，但 `UserSetting.get()` 用
`findOne({where: {key}})` 取第一行、`UserSetting.set()` 用同样的条件更新，
所以插件始终按 `key` 读写一行。

## 两个关键字段怎么被用

### `openai`：`src/renderer/context/ai-settings-provider.tsx`

```ts
const _openai = await EnjoyApp.userSettings.get(UserSettingKeyEnum.OPENAI);
if (_openai) {
  setOpenai(Object.assign({ name: "openai" }, _openai));
}
```

模型下拉框的来源（`ai-settings-provider.tsx:77-79`）：

```ts
if (openai?.models) {
  providers["openai"].models = openai.models.split(",");
}
```

所以 `models` 是**逗号分隔的字符串**，切分后填进 `providers.openai.models`，
由 `openai-settings.tsx` 的「自定义模型」输入框和 `gpt-form.tsx` 的模型选择器展示。

### `gpt_engine`：`src/renderer/context/ai-settings-provider.tsx:259-267`

```ts
currentGptEngine:
  gptEngine.name === "openai"
    ? Object.assign(gptEngine, { key: openai.key, baseUrl: openai.baseUrl })
    : Object.assign(gptEngine, { key: user?.accessToken, baseUrl: `${apiUrl}/api/ai` }),
```

`gpt_engine.name` 只有 `"enjoyai"` 和 `"openai"` 两个取值
（`default-engine-settings.tsx` 的 zod schema 是 `z.enum(["enjoyai", "openai"])`）。
`name === "openai"` 时，`openai` 那一行的 `key` 和 `baseUrl` 才会被用上；
`enjoyai` 用的是登录令牌和 `${apiUrl}/api/ai`，跟插件无关。

`gpt_engine.models` 的五个子键各对应一项功能：

| 键 | 用在哪 |
|---|---|
| `default` | 聊天智能体、翻译、句子分析等默认模型 |
| `lookup` | 智能词典查词（`use-ai-command.tsx`） |
| `translate` | 翻译 |
| `analyze` | 句子分析 |
| `extractStory` | 从故事里提取生词 |

每个键都写成 `currentGptEngine.models.<键> || currentGptEngine.models.default`，
所以留空是安全的，填一个不存在的模型则会让请求失败——插件因此把每个键都
限制在 NovaDesk 的模型列表内。

## 请求怎么发出去

`src/renderer/hooks/use-chat-session.tsx:340-352`：

```ts
} else if (engine === "openai") {
  if (!openai.key) throw new Error(t("openaiKeyRequired"));
  return new ChatOpenAI({
    openAIApiKey: openai.key,
    configuration: { baseURL: openai.baseUrl },
    modelName: model, ...
  });
}
```

是标准的 OpenAI chat completions 客户端，`baseURL` 直接来自 `openai.baseUrl`。
`src/commands/text.command.ts`（普通文本）和 `src/commands/json.command.ts`
（JSON 模式）也是同一套。

`json.command.ts` 会发 `response_format: {"type": "json_object"}`，
智能词典、故事生词提取、聊天建议三个命令依赖它。

## 已存在的聊天成员不受全局设置影响

新建聊天成员时用全局设置（`chat-list.tsx:88-92`、`chat-settings.tsx:86-90`）：

```ts
config: {
  gpt: { ...DEFAULT_GPT_CONFIG, engine: currentGptEngine.name, model: currentGptEngine.models.default },
  ...
}
```

但**已有的**聊天成员把 engine 和 model 存在自己那一行
（`chat_members.config.gpt`，`chat-member-form.tsx` 里每个成员都有独立的
引擎和模型下拉框）。改全局设置不会改到已有成员。

旧的 `conversations` 表同理，`engine` 和 `configuration.model` 存在行里；
只有用户点「迁移为对话」时才会用全局设置重建（`conversation.ts:84` 的
`migrateToChat()`）。

所以插件只改全局设置，不动任何一行的成员或对话配置。

## 语音识别与合成不动

`stt_engine` 和 `tts_config` 是另外两行。OpenAI 语音识别固定请求
`whisper-1`（`use-transcribe.tsx:307`），NovaDesk 网关没有这个模型，
所以插件**不碰**这两行。

## Enjoy 没有 MCP

在 Enjoy 的源码里搜索 `mcp` 没有任何结果，它不支持 MCP 服务，
所以这个插件没有 MCP 桥接（与 `novadesk-agent-deeptutor` 不同）。

## 怎么找到本机的 Enjoy

Enjoy 自己的设置文件 `%APPDATA%\Enjoy\settings.json` 里写着：

```json
{"library":"D:\\Apps\\EnjoyLibrary","proxy":{"enabled":false,"url":""},"user":{"id":12345678,"name":"someone"}}
```

`library` 是资源库路径，`user.id` 是当前登录用户的 id，而数据库就在
`<library>\<user.id>\enjoy_database.sqlite`。这是最可靠的一条线索，
`lib/discovery.mjs` 优先用它。

其它路径（`LIBRARY_PATH` 环境变量、`Documents\EnjoyLibrary` 等）只作兜底。
