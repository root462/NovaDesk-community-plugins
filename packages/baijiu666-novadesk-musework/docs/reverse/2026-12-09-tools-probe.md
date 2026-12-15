# 2026-12-09 工具调用实测（MuseWork 不支持客户端 tools）

账号：33***@qq.com（Free 套餐）。模型 `gpt-6-luna`，`BASE=https://museai.im`，只记脱敏原文。

## 1. 请求形状（逐个试，全部 HTTP 200，均未报错）

所有形状都发 `POST /api/v1/chat/completions`（`Accept: text/event-stream`），
prompt 为「调用 get_server_time 获取当前时间，不要用你自己的时间」。

| 试验 | 额外的 payload 字段 | 结果 |
|---|---|---|
| A | `tools:[{type:"function",function:{name:"get_server_time",description:"返回服务器时间",parameters:{type:"object",properties:{}}}}]` + `tool_choice:"auto"` | 忽略 |
| B | AG-UI 扁平 `tools:[{name,description,parameters}]` + `tool_choice:"auto"` | 忽略 |
| C | OpenAI 形状 + `tool_choice:{type:"function",function:{name:"get_server_time"}}`（强制） | 忽略 |
| D | 不传 tools（基线） | 同样行为 |
| E | 把 `tools` 放到 `POST /api/v1/sessions` 建会话请求里 | 忽略 |
| F | `tools:"not-an-array"` + `tool_choice:"required"`（非法类型） | 仍 200，**字段根本没被解析** |

判定依据：F 传非法类型不报错，说明服务端不读 `tools` / `tool_choice`。四个试次里模型都没看到客户端工具。

## 2. 原始响应（SSE）里出现的工具事件

上游确实有工具，但都是**服务端自己执行**的（`mcp`、`browser`），事件形如：

```
event:component.start
{"component_type":"tool_call","id":"d27f…","payload":{"tool_call_group_id":"7702…","tool_name":"mcp"}}

event:component.content
{"component_type":"tool_call","id":"d27f…","payload":{"content":"{\"","tool_name":"mcp"}}   ← 增量参数

event:component.end
{"component_type":"tool_call","id":"d27f…","payload":{
  "response":"{\"page\":{\"catalog_total\":0,\"matched_total\":0,\"total\":0},\"status\":\"ok\"}",
  "timing":{"source":"server_tool_execute", …},
  "tool_call":{"function":{"arguments":"{\"action\":\"list\",\"brief\":\"…\",\"input_desc\":\"…\"}","name":"mcp"},
               "id":"call_2ew19AXZkdgjsO10HZTkGD53","type":"function"},
  "tool_call_group_id":"7702…"}}
```

- 没有 `TOOL_CALL_START` / `TOOL_CALL_ARGS` 这类事件名。
- `component.end(tool_call).payload.tool_call` 是 OpenAI 形状，但 `name` 只会是上游自己的工具（实测 `mcp`、`browser`），且同一 payload 里已带 `response`（服务端执行结果）。
- `event:session.idle` 的 `stats_delta.tool_calls` 计数这些服务端工具（本轮 1–2）。

## 3. 模型原话（四次一致）

- 「当前没有可调用的 `get_server_time` 工具：浏览器里是空白页，可用工具列表也为空。」
- 「我这边当前没有可用的 `get_server_time` 工具，因此没法按你的要求调用它。」

模型在执行 `mcp` 的 `list` 动作后得到 `"catalog_total":0`，确认没有客户端工具可调。

## 4. 结论

- MuseWork 不接受客户端传入的工具；工具来自它自己的页面 / MCP 目录（`mcp` 的 `action:"list"`）。
- 因此 `capabilities.toolcall` 保持 `false`（skill 4.4 第 17 条：流里没有客户端 `TOOL_CALL_START/ARGS`）。
- 插件不把宿主 `tools` 转发给上游（转发只会被静默丢弃），也不把上游服务端工具事件伪装成 OpenAI `tool_calls`（宿主会尝试执行 `mcp`/`browser` 这类它没有的工具）。服务端工具过程继续写进 `reasoning_content`，`finish_reason` 保持 `stop`。
