# 2026-12-09 生图实测（MuseWork 用对话里的 generate_image 工具）

账号：33***@qq.com（Free 套餐）。`BASE=https://museai.im`，脱敏记录，不含 token / uid。

## 1. 触发方式

对话里发「生成一张 512x512 的红色圆形图片」（`gpt-6-luna`）即可，不需要单独的图片模型。
上游先读内置生图技能，再调 `generate_image`，最后把图片作为 `reply` 工件发回：

```
component.end (tool_call, tool_name:"read")
  args {"envid":"kae:default","path":"/share/skills/en-US/image-generation/SKILL.md",…}
  response {"document":{…,"source_kind":"builtin_versioned_mount"},"query_intent":"create_image",…}
component.end (tool_call, tool_name:"read")   ← gallery.md / craft.md / gallery-*.md
component.end (tool_call, tool_name:"generate_image")
  args {"envid":"kae:default","prompt":"A minimalist 1:1 square graphic…","aspect":"1:1","size":"1K",
        "output_path":"/home/user/workspace/outputs/red-circle/red-circle.png","title":"红色圆形",…}
  response {"created_at":1796808883992,"envid":"kae:default","height":1024,"width":1024,
            "media_type":"image/png","path":"/home/user/workspace/outputs/red-circle/red-circle.png",
            "status":"success", "message":"Image generated successfully. Use deliver(type=image, …)…"}
  timing {"source":"server_tool_execute","duration_ms":12386}
```

## 2. 图片结果帧（关键）

图片走 `component.end` + `component_type:"reply"`，payload 本身是图片工件（不是 `tool_calls`）：

```json
{"type":"image","media_type":"image/png","summary":"512×512 红色圆形图片","size":199077,
 "file_name":"red-circle.png","artifact_id":"12278149048238125",
 "path":"workspace/<uid>/<agent>/outputs/red-circle/red-circle.png",
 "url":"https://assets.muse.ing/workspace/…/red-circle.png?X-Amz-…&X-Amz-Expires=604800&response-content-type=image%2Fpng",
 "thumbnail_url":"https://assets.muse.ing/…&x-image-process=image%2Fresize%2Cm_lfit%2Cw_600%2Ch_600…"}
```

- URL 是 S3 预签名地址，`X-Amz-Expires=604800`（7 天），GET 直接返回 `image/png`。
- 没有 `data:image/…` base64，也没有独立的「图片结果」事件类型。
- 回复正文只有一句「红色圆形图片已生成并发送」。

## 3. 耗时与扣费

| 试次 | 总耗时 | 图片工具耗时 | credits | tool_calls |
|---|---|---|---|---|
| 中文 prompt | 35.5 s | 12.4 s | 10 | 5（4×read + generate_image） |
| 英文 prompt | 31.2 s | ~12 s | 10 | 5 |

## 4. 尺寸行为

要求 512×512，`generate_image` 的 `size` 仍是 `1K`，产物是 1024×1024 PNG（199–320 KB）。
`size` 只有 1K/2K/4K 三档（2K→2048×2048、4K→2176×2176），精确像素靠 `size`+`aspect`；宿主会按请求尺寸再缩放。
完整表格与参考图编辑见 `docs/reverse/2026-12-09-imagegen-extra.md`。

## 5. 一个协议细节

`POST /api/v1/sessions` 不带 `reasoning_effort` 时返回 400：

```json
{"code":"BAD_REQUEST","fields":null,"message":"Invalid request. Please check your input.","result":"error"}
```

实测 `gpt-6-luna` + `model_key` 有值、只缺 `reasoning_effort`。生图链路固定带 `reasoning_effort:"low"`。

## 6. 宿主契约（novadesk 0.1.5976）

- 插件提供图像模型要同时满足（`HOOKS.md`「插件供图（draw）」）：模型 id 命中 `DrawsID`（含 `image` 等）、
  走 images API（不是 chat 回图）、npm 为 `@ai-sdk/openai-compatible`。
- 满足后宿主把生图请求发到 `/v1/images/generations`（编辑是 `/v1/images/edits`），走插件 `fetch`。
- 宿主把结果重新托管：`novadesk tool generate_image` 返回 `http://<gateway>/mcp/novadesk/image/files/<id>.png?t=…`，
  并把图片按要求的尺寸缩放。

## 7. 实现

- `src/catalog.mjs`：新增 `gpt-image-2`（`output.image:true`、`output.text:false`、`tag:"10-12积分/张"`），只加在实时目录里，不进静态兜底。
- `src/images.mjs`：`generateImages` 建会话 → 发 `content` 文本 → 解析 SSE 的 `reply` 图片工件 → 返回 OpenAI images 形状 `{created,data:[{url,revised_prompt}]}`；`n` 逐张生成；`references` 先上传到 `workspace/uploads/<i>.<ext>` 再随 `content` 发送。
- `index.mjs`：loader 支持 `POST /v1/images/generations` 与 `POST /v1/images/edits`（multipart 或 JSON）；chat 选到 `gpt-image-2` 返回 400 指向生图接口。
- `src/translate.mjs`：chat 里出现的图片工件转成 markdown `![摘要](url)`，`finish_reason` 仍为 `stop`。

## 8. 真机验证
- 插件 loader 直连：`POST /v1/images/generations` → HTTP 200，53.7 s，URL 下载得到 `image/png` 320 KB、1024×1024，肉眼为白底红圆。
- 宿主：`novadesk tool generate_image --model musework/gpt-image-2 -o …` → 成功，保存 512×512 PNG（76 KB），回答「Generated with musework/gpt-image-2」。
