# 2026-12-09 生图补测（编辑 / 尺寸 / 扣费 / 图片模型清单）

账号：33***@qq.com。`BASE=https://museai.im`，模型 `gpt-6-luna`。脱敏，无 token / uid。

## 1. 参考图编辑（`ref`）

上游编辑不是独立接口，而是 `generate_image` 的 `ref` 参数；`ref` 指向 agent 工作区里的文件。
直接把图片塞进对话 `content` 时，模型会引用 `uploads/0.png`，但服务端没有这个文件：

```json
{"error":"NOT_FOUND params: [action=mount_content_length, path=workspace/<uid>/<agent>/uploads/0.png]
 <- stat /mnt/workspace/<uid>/<agent>/uploads/0.png: no such file or directory"}
```

上游随后**静默退回文生图**（照样生成、照样扣费）。正确做法是先上传参考图：

```http
POST /api/v1/workspace/files/upload?agent_id=<agent_id>     multipart/form-data
  file=<png bytes>, path=uploads/0.png

HTTP/1.1 200
{"data":{"path":"/home/user/workspace/uploads/0.png","id":"12278228393590828"},"result":"ok"}
```

（该接口来自桌面端 bundle：`c35.js` 的 `uploadFile(agentId, file, "uploads/<name>")`。）

上传后同一提示词即可编辑成功：

```json
generate_image args  {"ref":["/home/user/workspace/uploads/0.png"],"prompt":"Edit the provided image: replace the red square with a single solid blue circle…","aspect":"1:1","size":"1K",…}
generate_image resp  {"status":"success","path":"…/blue-circle.png","media_type":"image/png","width":1024,"height":1024}
reply 工件            {"type":"image","url":"https://assets.muse.ing/…","size":230084,"summary":"…"}
```

- 结果：HTTP 200，47.7 s，credits 11；图片为白底蓝色圆形（肉眼确认）。
- 结论：编辑可用，前提是把参考图先写进 `workspace/uploads/<i>.<ext>`，并让对话里的第 i 张图与之一一对应。

## 2. 尺寸实测（`size` 参数与提示词）

| 请求 | 模型选的 size / aspect | 实际输出 | credits |
|---|---|---|---|
| 「512x512 红色圆形」 | 1K / 1:1 | 1024×1024 | 10 |
| 「2K 蓝色圆形」 | 2K / 1:1 | 2048×2048 | 12 |
| 「4K 蓝色圆形」 | 4K / 1:1 | 2176×2176 | 12 |
| 「1536x1024 蓝色圆形」 | 2K / 3:2 | 2048×1360 | 10 |

- `size` 只有 `1K` / `2K` / `4K` 三档；精确像素由 `size` + `aspect` 决定，`4K` 实际是 2176×2176，不是 4096。
- 「512x512」不会被当成 size，模型仍用 1K（1024×1024）；宿主会按请求尺寸再缩放。
- 提示里的尺寸词会影响模型选择 `size`/`aspect`（1536×1024 → 2K + 3:2）。

## 3. 扣费

同一账号连续 6 次生图：10、10、10、12、12、10、11（1K 3 次 = 10/10/10，2K 2 次 = 12/10，4K = 12，编辑 1K = 11）。
**不是恒为 10 积分**，1K 约 10、2K/4K 约 12，编辑与生成同价档；单次 10–12 积分。

## 4. 图片模型 / 图片工具清单

- `GET /api/v1/sessions/models`：只有 5 个对话模型，**没有任何图片模型**。
- `/api/v1/images/models`、`/api/v1/images/generations`（GET/POST）：全部 404，上游没有 OpenAI images 接口。
- 前端 bundle（73 个 chunk，`c5.js` 的 `TOOL_ICONS` / `c24.js` 的渲染分支）只有两个图片相关工具：
  - `generate_image`：文生图 + `ref` 参考图编辑（本例）。
  - `image_search`：搜图，不是生图。
- 没有 `generate_video`、`generate_audio` 之类工具（bundle 与目录都没有）。
- 结论：上游只有一个图片生成工具；插件只暴露一个图像模型 `gpt-image-2` 是对的，没有遗漏的图片模型。

## 5. 本轮实现改动

- `src/images.mjs`：`readImageEditBody`（multipart / JSON）、`uploadReference`（`POST /api/v1/workspace/files/upload?agent_id=…`，`path=uploads/<i>.<ext>`）、`generateImages` 支持 `references`。
- `index.mjs`：`POST /v1/images/edits` 由 400 改为可用；与 generations 共用 `serveImage`。
- `src/constants.mjs`：`PATHS.upload`。
- `src/catalog.mjs`：图像模型 `input.image` 改为 true（支持参考图）。
- 真机：插件 loader 编辑 200（146.6 s，1024×1024，蓝色圆形）；宿主 `novadesk tool generate_image --reference_images …` 成功产出绿色圆形（1024×1024）。
