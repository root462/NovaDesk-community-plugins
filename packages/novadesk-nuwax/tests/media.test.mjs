import test, { afterEach } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chat } from "../src/chat.mjs"
import {
  AUDIO_REJECTED_TEXT,
  MAX_IMAGE_BYTES,
  MAX_MEDIA_BYTES,
  MAX_MEDIA_PER_MESSAGE,
  contentParts,
  uploadAttachments,
} from "../src/media.mjs"

process.env.XDG_CONFIG_HOME = mkdtempSync(join(tmpdir(), "nuwax-media-"))

const JWT = "eyJhbGciOiJIUzI1NiJ9.eyJ1aWQiOiIxNzk3MjM1NDMxIn0.c2lnbmF0dXJl"
const AUTH = { access: JWT }
const originalFetch = globalThis.fetch

afterEach(() => {
  globalThis.fetch = originalFetch
})

const PNG_BYTES = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(16, 0x7f)])
const PNG_DATA_URL = `data:image/png;base64,${PNG_BYTES.toString("base64")}`
const MP4_BYTES = Buffer.concat([
  Buffer.from([0x00, 0x00, 0x00, 0x18]),
  Buffer.from("ftypisom", "latin1"),
  Buffer.alloc(16, 0x11),
])
const MP4_DATA_URL = `data:video/mp4;base64,${MP4_BYTES.toString("base64")}`

function uploadResponse() {
  return new Response(
    JSON.stringify({ code: "0000", data: { key: "files/media-01", url: "https://cdn.nuwax.com/files/media-01", fileName: "media-01", mimeType: "application/octet-stream" } }),
    { status: 200, headers: { "content-type": "application/json; charset=utf-8" } },
  )
}

function stubUpload(handler = () => uploadResponse()) {
  const calls = []
  globalThis.fetch = async (input, init = {}) => {
    calls.push({ url: String(input), init })
    return handler(String(input), init)
  }
  return calls
}

test("图片 data URL 解码成二进制并作为 multipart 文件上传", async () => {
  const calls = stubUpload()
  const attachments = await uploadAttachments({ auth: AUTH, media: [{ kind: "image", url: PNG_DATA_URL }] })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, "https://agent.nuwax.com/api/file/upload")
  assert.equal(calls[0].init.method, "POST")
  assert.equal(calls[0].init.headers.cookie, `ticket=${JWT}`)
  assert.equal(calls[0].init.headers["x-client-type"], "nuwax")

  const form = calls[0].init.body
  assert.ok(form instanceof FormData)
  const file = form.get("file")
  assert.ok(file instanceof Blob)
  assert.equal(file.type, "image/png")
  assert.equal(file.name, "img-01.png")
  assert.equal(file.size, PNG_BYTES.length)
  assert.deepEqual(Buffer.from(await file.arrayBuffer()), PNG_BYTES)
  assert.equal(attachments[0].fileKey, "files/media-01")
})

test("视频 data URL 按 mp4 魔数上传，文件名 video-01.mp4", async () => {
  const calls = stubUpload()
  const attachments = await uploadAttachments({ auth: AUTH, media: [{ kind: "video", url: MP4_DATA_URL }] })
  assert.equal(calls.length, 1)
  const file = calls[0].init.body.get("file")
  assert.equal(file.type, "video/mp4")
  assert.equal(file.name, "video-01.mp4")
  assert.deepEqual(Buffer.from(await file.arrayBuffer()), MP4_BYTES)
  assert.equal(attachments.length, 1)
})

test("视频声明为 octet-stream 时靠 ftyp 魔数认出 mp4", async () => {
  const calls = stubUpload()
  await uploadAttachments({
    auth: AUTH,
    media: [{ kind: "video", url: `data:application/octet-stream;base64,${MP4_BYTES.toString("base64")}` }],
  })
  assert.equal(calls[0].init.body.get("file").type, "video/mp4")
})

test("九张图被拒为 400 too_many_media，且不发起上传", async () => {
  const calls = stubUpload()
  const media = Array.from({ length: MAX_MEDIA_PER_MESSAGE + 1 }, () => ({ kind: "image", url: PNG_DATA_URL }))
  await assert.rejects(
    () => uploadAttachments({ auth: AUTH, media }),
    (error) => error.status === 400 && error.code === "too_many_media",
  )
  assert.equal(calls.length, 0)
})

test("超过 10 MB 的图片被拒为 400 media_too_large，且不发起上传", async () => {
  const calls = stubUpload()
  const huge = Buffer.alloc(MAX_IMAGE_BYTES + 1).toString("base64")
  await assert.rejects(
    () => uploadAttachments({ auth: AUTH, media: [{ kind: "image", url: `data:image/png;base64,${huge}` }] }),
    (error) => error.status === 400 && error.code === "media_too_large",
  )
  assert.equal(calls.length, 0)
})

test("超过 50 MB 的视频被拒为 400 media_too_large，且不发起上传", async () => {
  const calls = stubUpload()
  const huge = Buffer.alloc(MAX_MEDIA_BYTES + 1).toString("base64")
  await assert.rejects(
    () => uploadAttachments({ auth: AUTH, media: [{ kind: "video", url: `data:video/mp4;base64,${huge}` }] }),
    (error) => error.status === 400 && error.code === "media_too_large",
  )
  assert.equal(calls.length, 0)
})

test("input_audio 部件返回 400，且不发起上传", async () => {
  const calls = stubUpload()
  const parts = contentParts([{ type: "input_audio", input_audio: { data: "QUJD", format: "wav" } }])
  assert.deepEqual(parts.media, [{ kind: "audio", data: "QUJD", mime: "audio/wav" }])
  await assert.rejects(
    () => uploadAttachments({ auth: AUTH, media: parts.media }),
    (error) => error.status === 400 && error.code === "audio_not_supported" && error.message === AUDIO_REJECTED_TEXT,
  )
  assert.equal(calls.length, 0)
})

test("上传失败透传状态码与上游原文", async () => {
  stubUpload(() => new Response(JSON.stringify({ code: "4020", message: "积分不足" }), { status: 200 }))
  await assert.rejects(
    () => uploadAttachments({ auth: AUTH, media: [{ kind: "image", url: PNG_DATA_URL }] }),
    (error) => error.status === 402 && error.signIn === "kept" && error.body === "积分不足",
  )

  stubUpload(() => new Response("boom", { status: 500 }))
  await assert.rejects(
    () => uploadAttachments({ auth: AUTH, media: [{ kind: "image", url: PNG_DATA_URL }] }),
    (error) => error.status === 500 && error.message === "boom",
  )

  stubUpload(() => new Response(JSON.stringify({ code: "0000", data: {} }), { status: 200 }))
  await assert.rejects(
    () => uploadAttachments({ auth: AUTH, media: [{ kind: "image", url: PNG_DATA_URL }] }),
    (error) => error.status === 502 && error.code === "invalid_upload",
  )
})

test("非 data URL 且非 http(s) 的媒体地址被拒", async () => {
  const calls = stubUpload()
  await assert.rejects(
    () => uploadAttachments({ auth: AUTH, media: [{ kind: "image", url: "file:///tmp/a.png" }] }),
    (error) => error.status === 400 && error.code === "invalid_media",
  )
  assert.equal(calls.length, 0)
})

test("contentParts 分离文本、图片与视频", () => {
  assert.deepEqual(contentParts("纯文本"), { text: "纯文本", media: [] })
  assert.deepEqual(contentParts([{ type: "text", text: "A" }, "B"]), { text: "A\nB", media: [] })
  assert.deepEqual(contentParts([{ type: "image_url", image_url: { url: "https://x/a.png" } }]), {
    text: "",
    media: [{ kind: "image", url: "https://x/a.png" }],
  })
  assert.deepEqual(contentParts([{ type: "image", source: { data: "QUJD", mime_type: "image/png" } }]), {
    text: "",
    media: [{ kind: "image", data: "QUJD", mime: "image/png" }],
  })
  assert.deepEqual(contentParts([{ type: "video_url", video_url: { url: "https://x/a.mp4" } }]), {
    text: "",
    media: [{ kind: "video", url: "https://x/a.mp4" }],
  })
  assert.deepEqual(contentParts([{ type: "video", source: { data: "QUJD", media_type: "video/mp4" } }]), {
    text: "",
    media: [{ kind: "video", data: "QUJD", mime: "video/mp4" }],
  })
})

test("只发媒体时补兜底文案，并随 attachments 送上游", async () => {
  const chatBodies = []
  globalThis.fetch = async (input, init = {}) => {
    const request = new Request(input, init)
    const path = new URL(request.url).pathname
    if (path === "/api/file/upload") return uploadResponse()
    if (path === "/api/tenant/config") {
      return new Response(JSON.stringify({ code: "0000", data: { defaultAgentId: 44 } }), { status: 200 })
    }
    if (path === "/api/agent/conversation/create") {
      return new Response(JSON.stringify({ code: "0000", data: { id: 700001 } }), { status: 200 })
    }
    if (path === "/api/agent/conversation/chat") {
      chatBodies.push(JSON.parse(await request.text()))
      return new Response(`data: {"eventType":"MESSAGE","data":{"type":"CHAT","text":"蓝色"}}\n\ndata: {"eventType":"FINAL_RESULT","data":{"success":true}}\n\n`, {
        status: 200,
        headers: { "content-type": "text/event-stream" },
      })
    }
    throw new Error(`未预期的请求：${path}`)
  }
  const response = await chat({
    auth: AUTH,
    sessionId: "t-media-only",
    body: {
      messages: [
        {
          role: "user",
          content: [
            { type: "image_url", image_url: { url: PNG_DATA_URL } },
            { type: "video_url", video_url: { url: MP4_DATA_URL } },
          ],
        },
      ],
    },
  })
  assert.equal((await response.json()).choices[0].message.content, "蓝色")
  assert.equal(chatBodies[0].message, "请查看附件")
  assert.equal(chatBodies[0].attachments.length, 2)
  assert.equal(chatBodies[0].attachments[0].fileKey, "files/media-01")
})

test("视频历史在压缩文本里记成 [视频] 占位", async () => {
  const chatBodies = []
  globalThis.fetch = async (input, init = {}) => {
    const request = new Request(input, init)
    const path = new URL(request.url).pathname
    if (path === "/api/tenant/config") {
      return new Response(JSON.stringify({ code: "0000", data: { defaultAgentId: 44 } }), { status: 200 })
    }
    if (path === "/api/agent/conversation/create") {
      return new Response(JSON.stringify({ code: "0000", data: { id: 700002 } }), { status: 200 })
    }
    if (path === "/api/agent/conversation/chat") {
      chatBodies.push(JSON.parse(await request.text()))
      return new Response(`data: {"eventType":"MESSAGE","data":{"type":"CHAT","text":"好"}}\n\ndata: {"eventType":"FINAL_RESULT","data":{"success":true}}\n\n`, {
        status: 200,
        headers: { "content-type": "text/event-stream" },
      })
    }
    throw new Error(`未预期的请求：${path}`)
  }
  await chat({
    auth: AUTH,
    sessionId: "t-media-history",
    body: {
      messages: [
        { role: "user", content: [{ type: "text", text: "看视频" }, { type: "video_url", video_url: { url: "https://x/a.mp4" } }] },
        { role: "assistant", content: "看了" },
        { role: "user", content: "再说一次" },
      ],
    },
  })
  assert.equal(chatBodies[0].message, "[之前的对话]\n用户: 看视频\n[视频]\n助手: 看了\n[本次消息]\n再说一次")
})

test("没有媒体时不发上传请求", async () => {
  const calls = stubUpload()
  assert.deepEqual(await uploadAttachments({ auth: AUTH, media: [] }), [])
  assert.equal(calls.length, 0)
})

test("八张图（上限）全部上传", async () => {
  const calls = stubUpload()
  const media = Array.from({ length: MAX_MEDIA_PER_MESSAGE }, () => ({ kind: "image", url: PNG_DATA_URL }))
  const attachments = await uploadAttachments({ auth: AUTH, media })
  assert.equal(calls.length, MAX_MEDIA_PER_MESSAGE)
  assert.equal(attachments.length, MAX_MEDIA_PER_MESSAGE)
})
