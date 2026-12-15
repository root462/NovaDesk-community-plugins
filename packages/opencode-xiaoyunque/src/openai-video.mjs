import { STATIC_VIDEO_MODELS, findStaticModel } from "./models.mjs";
import { combineAbortSignal } from "./client.mjs";
import {
  DEFAULT_IMAGE_MODEL,
  STATIC_IMAGE_MODELS,
  findStaticImageModel,
} from "./image-models.mjs";
import { createImageHelper, createVideoHelper, getTaskHelper, isTaskNotFoundError, waitTaskHelper } from "./tools.mjs";

const IMAGE_RESOLUTION_PIXELS = {
  "1k": 1024,
  "1.5k": 1536,
  "2k": 2048,
  "3k": 3072,
  "4k": 4096,
};

function parseRatioNumeric(label) {
  const m = String(label || "").match(/^(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/);
  if (!m) return null;
  const w = Number(m[1]);
  const h = Number(m[2]);
  return w > 0 && h > 0 ? w / h : null;
}

function snapImageRatio(targetRatioVal, allowedRatios = []) {
  const pool =
    Array.isArray(allowedRatios) && allowedRatios.length > 0
      ? allowedRatios
      : ["16:9", "9:16", "4:3", "3:4", "1:1", "21:9"];
  const logTarget = Math.log(targetRatioVal);
  let best = pool.find((r) => r !== "adaptive" && r !== "auto") || pool[0];
  let bestDiff = Infinity;
  for (const label of pool) {
    const val = parseRatioNumeric(label);
    if (!val) continue;
    const diff = Math.abs(Math.log(val) - logTarget);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = label;
    }
  }
  return best;
}

function snapImageResolution(inferredRes, allowedResolutions = []) {
  if (!inferredRes || !Array.isArray(allowedResolutions) || allowedResolutions.length === 0) {
    return undefined;
  }
  const exact = allowedResolutions.find((r) => String(r).toUpperCase() === String(inferredRes).toUpperCase());
  if (exact) return exact;
  const targetPx = IMAGE_RESOLUTION_PIXELS[String(inferredRes).toLowerCase()] ?? 1024;
  let best = allowedResolutions[0];
  let bestDist = Infinity;
  for (const opt of allowedResolutions) {
    const px = IMAGE_RESOLUTION_PIXELS[String(opt).toLowerCase()] ?? 1024;
    const dist = Math.abs(px - targetPx);
    if (dist < bestDist) {
      bestDist = dist;
      best = opt;
    }
  }
  return best;
}

export function parseOpenAISizeToImageParams(rawSize, schema = null) {
  const s = String(rawSize || "").trim().toLowerCase();
  if (!s) return {};
  const modelDisallowsRatio = Boolean(
    schema && Array.isArray(schema.supported_ratio_codes) && schema.supported_ratio_codes.length === 0
  );
  if (s === "auto" || s === "adaptive") {
    if (modelDisallowsRatio) return {};
    if (!schema?.ratios?.length || schema.ratios.includes("adaptive")) {
      return { ratio: "adaptive" };
    }
    return {};
  }
  if (/^\d+(?:\.\d+)?:\d+(?:\.\d+)?$/.test(s)) {
    if (modelDisallowsRatio) return {};
    if (schema?.ratios?.length) {
      const exact = schema.ratios.find((r) => r.toLowerCase() === s);
      if (exact) return { ratio: exact };
      const val = parseRatioNumeric(s);
      if (val) return { ratio: snapImageRatio(val, schema.ratios) };
    }
    return { ratio: s };
  }
  if (/^(1k|1\.5k|2k|3k|4k)$/.test(s)) {
    const resolution = schema?.resolutions?.length
      ? snapImageResolution(s.toUpperCase(), schema.resolutions)
      : schema
      ? undefined
      : s.toUpperCase();
    return resolution ? { resolution } : {};
  }
  const m = s.match(/^(\d+)\s*[x×*]\s*(\d+)$/);
  if (!m) return {};
  const w = Number(m[1]);
  const h = Number(m[2]);
  if (!w || !h) return {};

  const ratio = modelDisallowsRatio ? undefined : snapImageRatio(w / h, schema?.ratios);
  const longSide = Math.max(w, h);
  let inferredRes = "1K";
  if (longSide >= 3200) inferredRes = "4K";
  else if (longSide >= 2600) inferredRes = "3K";
  else if (longSide >= 1700) inferredRes = "2K";
  else if (longSide >= 1400) inferredRes = "1.5K";

  const resolution = schema?.resolutions?.length
    ? snapImageResolution(inferredRes, schema.resolutions)
    : undefined;

  return {
    ...(ratio ? { ratio } : {}),
    ...(resolution ? { resolution } : {}),
  };
}

export function mapXiaoYunQueImageRequestArgs(body = {}, defaultModel = DEFAULT_IMAGE_MODEL) {
  const rawModel =
    body?.model !== undefined && body?.model !== null && String(body.model).trim() !== ""
      ? String(body.model).trim()
      : defaultModel;
  const schema = findStaticImageModel(rawModel);

  const sizeParsed = body?.size ? parseOpenAISizeToImageParams(body.size, schema) : {};
  const explicitRatio = body?.ratio ?? body?.aspect_ratio;
  const ratio =
    explicitRatio !== undefined && explicitRatio !== null && String(explicitRatio).trim() !== ""
      ? String(explicitRatio).trim()
      : sizeParsed.ratio;

  const explicitRes = body?.resolution;
  let resolution =
    explicitRes !== undefined && explicitRes !== null && String(explicitRes).trim() !== ""
      ? String(explicitRes).trim().toUpperCase()
      : sizeParsed.resolution;

  // Map OpenAI quality / effort cleanly
  const rawEffort = body?.effort ?? body?.image_effort ?? body?.quality;
  let effort;
  if (rawEffort !== undefined && rawEffort !== null && String(rawEffort).trim() !== "") {
    const lower = String(rawEffort).trim().toLowerCase();
    if (schema?.efforts?.length > 0) {
      if (lower === "auto") {
        effort = undefined;
      } else if (lower === "standard") {
        effort = schema.efforts.includes("low") ? "low" : schema.default_effort;
      } else if (lower === "hd") {
        effort = schema.efforts.includes("high") ? "high" : schema.default_effort;
      } else if (schema.efforts.includes(lower)) {
        effort = lower;
      } else {
        effort = lower;
      }
    } else if (resolution === undefined && (lower === "hd" || lower === "high") && schema?.resolutions?.length > 0) {
      resolution = snapImageResolution("2K", schema.resolutions);
    }
  }

  let count;
  const rawN = body?.count ?? body?.generate_image_count ?? body?.n;
  if (rawN !== undefined && rawN !== null && String(rawN).trim() !== "") {
    count = Number(rawN);
  }

  const reference_images = Array.isArray(body?.reference_images) && body.reference_images.length > 0
    ? body.reference_images
    : undefined;

  return {
    prompt: body?.prompt ?? "",
    model: schema?.key || rawModel,
    ...(ratio !== undefined ? { ratio } : {}),
    ...(resolution !== undefined ? { resolution } : {}),
    ...(effort !== undefined ? { effort } : {}),
    ...(count !== undefined ? { count } : {}),
    ...(reference_images !== undefined ? { reference_images } : {}),
  };
}

const ASPECT_RATIO_CANDIDATES = [
  ["16:9", 16 / 9],
  ["9:16", 9 / 16],
  ["1:1", 1],
  ["4:3", 4 / 3],
  ["3:4", 3 / 4],
  ["21:9", 21 / 9],
];

const RESOLUTION_PIXELS = {
  "360p": 360,
  "480p": 480,
  "540p": 540,
  "720p": 720,
  "768p": 768,
  "1080p": 1080,
  "2k": 1440,
  "4k": 2160,
};

export function openAIErrorResponse(
  status,
  message,
  { type = "invalid_request_error", code = "invalid_request", param = null, headers = {} } = {}
) {
  return new Response(
    JSON.stringify({
      error: {
        message: String(message || "Request failed"),
        type,
        param,
        code,
      },
    }),
    {
      status,
      headers: {
        "content-type": "application/json",
        ...headers,
      },
    }
  );
}

export function buildXiaoYunQueModelsConfig() {
  const models = {};

  for (const m of STATIC_IMAGE_MODELS) {
    models[m.key] = {
      name: m.name || m.key,
      limit: { context: 0, output: 0 },
      tool_call: false,
      reasoning: false,
      attachment: true,
      modalities: {
        input: ["text", "image"],
        output: ["image"],
      },
    };
  }

  for (const m of STATIC_VIDEO_MODELS) {
    const inputs = ["text", "image"];
    if (m.reference_limits?.video > 0) inputs.push("video");
    if (m.reference_limits?.audio > 0) inputs.push("audio");
    models[m.key] = {
      name: m.name || m.key,
      limit: { context: 0, output: 0 },
      tool_call: false,
      reasoning: false,
      attachment: true,
      modalities: {
        input: inputs,
        output: ["video"],
      },
    };
  }
  return models;
}

export function parseOpenAISizeToVendor(rawSize) {
  const s = String(rawSize || "").trim().toLowerCase();
  if (!s) return {};
  if (/^\d+:\d+$/.test(s) || s === "adaptive") {
    return { aspect_ratio: s };
  }
  if (/^(480p|720p|1080p|4k|2k|540p|360p|768p)$/.test(s)) {
    return { resolution: s };
  }
  const m = s.match(/^(\d+)\s*[x×*]\s*(\d+)$/);
  if (!m) return {};
  const w = Number(m[1]);
  const h = Number(m[2]);
  if (!w || !h) return {};

  const ratioVal = w / h;
  let aspect_ratio = "16:9";
  let bestDiff = Infinity;
  for (const [label, target] of ASPECT_RATIO_CANDIDATES) {
    const diff = Math.abs(ratioVal - target);
    if (diff < bestDiff) {
      bestDiff = diff;
      aspect_ratio = label;
    }
  }

  const shortSide = Math.min(w, h);
  const longSide = Math.max(w, h);
  let resolution = "480p";
  if (longSide >= 3200 || shortSide >= 1800) resolution = "4k";
  else if (shortSide >= 1300) resolution = "2k";
  else if (shortSide >= 900) resolution = "1080p";
  else if (shortSide >= 640) resolution = "720p";
  else if (shortSide >= 400) resolution = "480p";
  else resolution = "360p";

  return { aspect_ratio, resolution };
}

function snapResolutionForModel(inferredRes, schema) {
  if (!inferredRes) return undefined;
  if (!schema) return inferredRes;
  if (schema.has_resolution_dimension === false) return undefined;
  const allowed = Array.isArray(schema.allowed_resolutions) && schema.allowed_resolutions.length
    ? schema.allowed_resolutions
    : Array.isArray(schema.resolutions) && schema.resolutions.length
    ? schema.resolutions
    : null;
  if (!allowed || allowed.length === 0) return inferredRes;
  const exact = allowed.find((r) => String(r).toLowerCase() === inferredRes.toLowerCase());
  if (exact) return exact;
  const targetPx = RESOLUTION_PIXELS[inferredRes.toLowerCase()] ?? 720;
  let best = allowed[0];
  let bestDist = Infinity;
  for (const opt of allowed) {
    const px = RESOLUTION_PIXELS[String(opt).toLowerCase()] ?? 720;
    const dist = Math.abs(px - targetPx);
    if (dist < bestDist) {
      bestDist = dist;
      best = opt;
    }
  }
  return best;
}

function normalizeStringOrArray(v) {
  if (v === undefined || v === null) return undefined;
  if (Array.isArray(v)) return v;
  if (typeof v === "string" && v.trim()) return [v.trim()];
  return undefined;
}

export function mapXiaoYunQueRequestArgs(body = {}, defaultModel = "Seedance_2.5") {
  const model = body?.model !== undefined && body?.model !== null && String(body.model).trim() !== ""
    ? String(body.model).trim()
    : defaultModel;
  const schema = findStaticModel(model);

  let duration;
  if (body?.duration !== undefined && body?.duration !== null && body?.duration !== "") {
    duration = Number(body.duration);
  } else if (body?.seconds !== undefined && body?.seconds !== null && String(body.seconds).trim() !== "") {
    duration = Number(body.seconds);
  }

  const sizeParsed = body?.size ? parseOpenAISizeToVendor(body.size) : {};
  const resolution =
    body?.resolution !== undefined && body?.resolution !== null && String(body.resolution).trim() !== ""
      ? String(body.resolution).trim()
      : snapResolutionForModel(sizeParsed.resolution, schema);

  let aspect_ratio;
  if (body?.aspect_ratio !== undefined && body?.aspect_ratio !== null && String(body.aspect_ratio).trim() !== "") {
    aspect_ratio = String(body.aspect_ratio).trim();
  } else if (sizeParsed.aspect_ratio) {
    if (!schema?.ratios || schema.ratios.includes(sizeParsed.aspect_ratio)) {
      aspect_ratio = sizeParsed.aspect_ratio;
    }
  }

  let first_frame = body?.first_frame ?? undefined;
  const last_frame = body?.last_frame ?? undefined;
  let reference_images = normalizeStringOrArray(body?.reference_images);

  const inputRef = body?.input_reference;
  if (!first_frame && inputRef) {
    const supportsFirstFrame = schema ? Boolean(schema.first_last_frame_support?.first_frame) : true;
    if (supportsFirstFrame) {
      first_frame = inputRef;
    } else if (!reference_images || reference_images.length === 0) {
      reference_images = [inputRef];
    }
  }

  return {
    prompt: body?.prompt ?? "",
    model,
    ...(duration !== undefined ? { duration } : {}),
    ...(resolution !== undefined ? { resolution } : {}),
    ...(aspect_ratio !== undefined ? { aspect_ratio } : {}),
    ...(body?.mode !== undefined ? { mode: body.mode } : {}),
    ...(body?.audio !== undefined ? { audio: body.audio } : {}),
    ...(body?.seed !== undefined ? { seed: body.seed } : {}),
    ...(body?.output_format !== undefined ? { output_format: body.output_format } : {}),
    ...(body?.draft_task_id !== undefined ? { draft_task_id: body.draft_task_id } : {}),
    ...(body?.ref_video_seconds !== undefined ? { ref_video_seconds: body.ref_video_seconds } : {}),
    ...(first_frame !== undefined ? { first_frame } : {}),
    ...(last_frame !== undefined ? { last_frame } : {}),
    ...(reference_images !== undefined ? { reference_images } : {}),
    ...(body?.reference_videos !== undefined ? { reference_videos: normalizeStringOrArray(body.reference_videos) } : {}),
    ...(body?.reference_audios !== undefined ? { reference_audios: normalizeStringOrArray(body.reference_audios) } : {}),
  };
}

const INSUFFICIENT_CREDIT_CODES = new Set(["16001", "16002", "16008", "16009"]);

export function mapXiaoYunQueErrorToOpenAI(err, redactFn) {
  const redact = typeof redactFn === "function" ? redactFn : (s) => String(s || "");
  const rawMessage = redact(err?.message || String(err || "Unknown error"));
  const ret = err?.ret !== undefined && err?.ret !== null ? String(err.ret) : "";

  if (err?.isLoginError) {
    return openAIErrorResponse(401, rawMessage, {
      type: "authentication_error",
      code: "authentication_error",
      headers: { "X-NovaDesk-Sign-In": "expired" },
    });
  }
  if (err?.isAntiBot) {
    return openAIErrorResponse(403, rawMessage, {
      type: "permission_error",
      code: "antibot_verification_required",
      headers: { "X-NovaDesk-Sign-In": "kept" },
    });
  }
  if (isTaskNotFoundError(err)) {
    return openAIErrorResponse(404, rawMessage, {
      type: "invalid_request_error",
      code: ret ? `ret_${ret}` : "video_not_found",
      headers: { "X-NovaDesk-Sign-In": "kept" },
    });
  }
  if (
    err?.status === 402 ||
    INSUFFICIENT_CREDIT_CODES.has(ret) ||
    /credit|balance|insufficient|积分不足|余额不足|点数不足/i.test(rawMessage)
  ) {
    return openAIErrorResponse(402, rawMessage, {
      type: "insufficient_quota",
      code: ret ? `insufficient_credits_${ret}` : "insufficient_credits",
      headers: { "X-NovaDesk-Sign-In": "kept" },
    });
  }
  if (
    /audit|safety|moderation|nsfw|sensitive|risk|policy|审核|违规|敏感|违禁/i.test(rawMessage)
  ) {
    return openAIErrorResponse(422, rawMessage, {
      type: "invalid_request_error",
      code: ret ? `content_audit_${ret}` : "content_policy_violation",
      headers: { "X-NovaDesk-Sign-In": "kept" },
    });
  }
  if (
    err?.isNetworkError ||
    err?.name === "XiaoYunQueNetworkError" ||
    err?.name === "TimeoutError" ||
    /ECONNRESET|ETIMEDOUT|ECONNREFUSED|EPIPE|EAI_AGAIN|ENOTFOUND|socket connection was closed|unexpected eof|TLS connect error|SSL routines|unable to connect|other side closed|connection reset|fetch failed|timed?\s*out/i.test(
      rawMessage
    )
  ) {
    const isTimeout =
      Boolean(err?.isTimeout) ||
      err?.name === "TimeoutError" ||
      /ETIMEDOUT|timed?\s*out|TimeoutError/i.test(rawMessage);
    return openAIErrorResponse(isTimeout ? 504 : 502, rawMessage, {
      type: "api_error",
      code: isTimeout ? "upstream_timeout" : "upstream_network_error",
      headers: { "X-NovaDesk-Sign-In": "kept" },
    });
  }
  if (
    err?.name !== "XiaoYunQueApiError" ||
    /^(?:Invalid|Missing|Mode|Too many|Total reference|Unsupported|Combined reference|Parameter)/i.test(rawMessage) ||
    err?.status === 400
  ) {
    return openAIErrorResponse(400, rawMessage, {
      type: "invalid_request_error",
      code: ret ? `ret_${ret}` : "invalid_request",
      headers: { "X-NovaDesk-Sign-In": "kept" },
    });
  }
  const status = Number(err?.status) >= 400 ? Number(err.status) : 502;
  return openAIErrorResponse(status, rawMessage, {
    type: "api_error",
    code: ret ? `ret_${ret}` : "upstream_error",
    headers: { "X-NovaDesk-Sign-In": "kept" },
  });
}

function mapTaskResultToOpenAIVideo(task, fallbackId, model) {
  let status = "queued";
  let progress = 0;

  if (task.status === "completed") {
    status = "completed";
    progress = 100;
  } else if (task.status === "failed" || task.status === "canceled") {
    status = "failed";
    progress = 0;
  } else if (task.status === "running") {
    status = "in_progress";
    if (typeof task.predict_duration_ms === "number" && task.predict_duration_ms > 0 && typeof task.eta_seconds === "number") {
      const totalSec = task.predict_duration_ms / 1000;
      const doneSec = Math.max(0, totalSec - task.eta_seconds);
      progress = Math.max(15, Math.min(95, Math.round((doneSec / totalSec) * 100)));
    } else {
      progress = 50;
    }
  } else {
    status = "queued";
    progress = task.predict_duration_ms ? 10 : 0;
  }

  const out = {
    id: task.task_id || fallbackId,
    object: "video",
    status,
    progress,
    model,
    created_at: Math.floor(Date.now() / 1000),
  };

  if (status === "failed") {
    const code = task.fail_reason?.code !== null && task.fail_reason?.code !== undefined
      ? String(task.fail_reason.code)
      : task.status === "canceled"
      ? "task_canceled"
      : "video_generation_failed";
    const message =
      task.fail_reason?.message ||
      (task.status === "canceled" ? "Video generation task was canceled." : `Video generation failed (code: ${code}).`);
    out.error = { message, code };
  }
  if (Array.isArray(task.videos) && task.videos[0]?.video_url) {
    out.url = task.videos[0].video_url;
    out.videos = task.videos;
  }
  return out;
}

export function createXiaoYunQueOpenAIFetch({
  getClient,
  getSlot = null,
  pool = null,
  slot = null,
  downloadFetch = fetch,
  imagePollTimeoutSeconds = 240,
  imagePollIntervalSeconds = 2,
} = {}) {
  const taskModels = new Map();
  const rememberTaskModel = (id, model) => {
    if (!id || !model) return;
    if (taskModels.size >= 500) {
      const oldest = taskModels.keys().next().value;
      if (oldest) taskModels.delete(oldest);
    }
    taskModels.set(String(id), String(model));
  };

  async function blobPartToDataUrl(part) {
    const buf = Buffer.from(await part.arrayBuffer());
    if (!buf.length) return "";
    const mime = (typeof part.type === "string" && part.type.trim()) || "image/png";
    return `data:${mime};base64,${buf.toString("base64")}`;
  }

  return async function xiaoYunQueOpenAIFetch(input, init = {}) {
    const reqUrl = typeof input === "string" ? input : input?.url || String(input);
    const method = String(init?.method || (input && typeof input === "object" && input.method) || "GET").toUpperCase();
    const pathname = new URL(reqUrl).pathname.replace(/\/+$/, "");

    if (/\/(?:chat\/completions|responses|messages)$/.test(pathname)) {
      let modelHint = "xiaoyunque media model";
      let isImg = false;
      if (init?.body) {
        try {
          const parsed = JSON.parse(typeof init.body === "string" ? init.body : Buffer.from(init.body).toString("utf8"));
          if (parsed?.model) {
            modelHint = String(parsed.model);
            isImg = Boolean(findStaticImageModel(modelHint)) && !findStaticModel(modelHint);
          }
        } catch {}
      }
      const expected = isImg ? "POST /v1/images/generations or POST /v1/images/edits" : "POST /v1/videos";
      return openAIErrorResponse(
        400,
        `Model "${modelHint}" is ${isImg ? "an image" : "a video"} generation model and does not support ${pathname.split("/").slice(-2).join("/")}. Use ${expected} instead.`,
        { type: "invalid_request_error", param: "model", code: "unsupported_endpoint" }
      );
    }

    let client;
    try {
      client = await getClient();
    } catch (err) {
      return mapXiaoYunQueErrorToOpenAI(err);
    }

    // Images API: POST /images/generations & POST /images/edits (sync -> b64_json or url)
    if (method === "POST" && /\/images\/(generations|edits)$/.test(pathname)) {
      const isEdit = /\/images\/edits$/.test(pathname);
      const reqHeaders = new Headers(init?.headers || (input && typeof input === "object" ? input.headers : undefined));
      const ct = (reqHeaders.get("content-type") || "").toLowerCase();

      try {
        let body = {};
        let responseFormat = "b64_json";

        if (ct.includes("multipart/form-data") || (typeof FormData !== "undefined" && init?.body instanceof FormData)) {
          const form =
            init.body instanceof FormData
              ? init.body
              : await new Request(reqUrl, { method, headers: reqHeaders, body: init.body }).formData();

          const strField = (k) => {
            const v = form.get(k);
            return typeof v === "string" && v.trim() ? v.trim() : undefined;
          };
          body = {
            prompt: strField("prompt") || "",
            model: strField("model"),
            n: strField("n") ?? strField("count"),
            size: strField("size"),
            ratio: strField("ratio"),
            aspect_ratio: strField("aspect_ratio"),
            resolution: strField("resolution"),
            quality: strField("quality"),
            effort: strField("effort") ?? strField("image_effort"),
          };
          if (strField("response_format")) {
            responseFormat = strField("response_format").toLowerCase();
          }

          const refImages = [];
          for (const [k, v] of form.entries()) {
            if (k !== "image" && k !== "image[]") continue;
            if (v && typeof v === "object" && typeof v.arrayBuffer === "function") {
              const dataUrl = await blobPartToDataUrl(v);
              if (dataUrl) refImages.push(dataUrl);
            } else if (typeof v === "string" && v.trim()) {
              refImages.push(v.trim());
            }
          }
          if (refImages.length > 0) body.reference_images = refImages;
        } else {
          if (init?.body !== undefined) {
            try {
              const raw = typeof init.body === "string" ? init.body : Buffer.from(init.body).toString("utf8");
              body = JSON.parse(raw);
            } catch {
              return openAIErrorResponse(400, "Invalid JSON body for image generation request.", { code: "invalid_json" });
            }
          }
          if (typeof body?.response_format === "string" && body.response_format.trim()) {
            responseFormat = body.response_format.trim().toLowerCase();
          }

          const refImages = [];
          if (Array.isArray(body?.reference_images)) {
            for (const item of body.reference_images) {
              if (typeof item === "string" && item.trim()) refImages.push(item.trim());
            }
          }
          if (Array.isArray(body?.images)) {
            for (const item of body.images) {
              if (typeof item === "string" && item.trim()) refImages.push(item.trim());
              else if (item?.image_url) refImages.push(String(item.image_url).trim());
              else if (item?.url) refImages.push(String(item.url).trim());
            }
          }
          if (typeof body?.image === "string" && body.image.trim()) {
            refImages.push(body.image.trim());
          }
          if (refImages.length > 0) body.reference_images = refImages;
        }

        if (isEdit && (!Array.isArray(body.reference_images) || body.reference_images.length === 0)) {
          return openAIErrorResponse(400, "POST /v1/images/edits requires at least one image.", {
            param: "image",
            code: "missing_image",
          });
        }

        const activeSlot = typeof getSlot === "function" ? await getSlot() : slot;
        const mappedArgs = mapXiaoYunQueImageRequestArgs(body);
        const created = await createImageHelper(client, mappedArgs, {
          pool,
          slot: activeSlot,
          liveModelCheck: true,
          signal: init?.signal,
        });

        const polled = await waitTaskHelper(
          client,
          {
            task_id: created.task_id,
            timeout_seconds: imagePollTimeoutSeconds,
            interval_seconds: imagePollIntervalSeconds,
            max_timeout_seconds: Math.max(240, imagePollTimeoutSeconds),
          },
          init?.signal
        );

        if (polled.status === "failed" || polled.status === "canceled" || polled.status === "interrupted") {
          const code = polled.fail_reason?.code ?? null;
          const msg =
            polled.fail_reason?.message ||
            `XiaoYunQue image generation failed (status: ${polled.status}).`;
          const isPolicy = /safety|moderation|risk|nsfw|policy|审核|违规|敏感|14005/i.test(`${code ?? ""} ${msg}`);
          return openAIErrorResponse(422, code !== null ? `[code ${code}] ${msg}` : msg, {
            type: isPolicy ? "invalid_request_error" : "api_error",
            code: isPolicy ? "content_policy_violation" : "image_generation_failed",
            headers: { "X-NovaDesk-Sign-In": "kept" },
          });
        }

        if (polled.status !== "completed") {
          return openAIErrorResponse(
            504,
            `XiaoYunQue image task "${created.task_id}" timed out while in status "${polled.status}".`,
            { type: "api_error", code: "image_generation_timeout", headers: { "X-NovaDesk-Sign-In": "kept" } }
          );
        }

        const outImages = Array.isArray(polled.images) ? polled.images : [];
        if (outImages.length === 0) {
          return openAIErrorResponse(502, `Completed XiaoYunQue image task "${created.task_id}" returned no image URLs.`, {
            type: "api_error",
            code: "no_output",
          });
        }

        const data = [];
        for (const img of outImages) {
          const url = img?.image_url;
          if (!url) continue;
          const revised = img?.revised_prompt ? { revised_prompt: img.revised_prompt } : {};
          if (responseFormat === "url") {
            data.push({ url, ...revised });
          } else {
            let mediaRes;
            let lastDlErr;
            for (let dlAttempt = 0; dlAttempt < 3; dlAttempt++) {
              try {
                const headers = dlAttempt > 0 ? { Connection: "close" } : undefined;
                mediaRes = await downloadFetch(url, {
                  method: "GET",
                  ...(headers ? { headers } : {}),
                  signal: combineAbortSignal(init?.signal, 60_000),
                });
                if (mediaRes.ok || (mediaRes.status < 500 && mediaRes.status !== 429)) break;
              } catch (dlErr) {
                lastDlErr = dlErr;
                if (init?.signal?.aborted) throw dlErr;
              }
              if (dlAttempt < 2) {
                await new Promise((r) => setTimeout(r, 800 * (dlAttempt + 1)));
              }
            }
            if (!mediaRes) {
              throw lastDlErr || new Error("Failed to download generated image from XiaoYunQue CDN.");
            }
            if (!mediaRes.ok) {
              const txt = await mediaRes.text().catch(() => "");
              return openAIErrorResponse(
                mediaRes.status >= 400 ? mediaRes.status : 502,
                client.redact(txt || `Failed to download image from upstream (HTTP ${mediaRes.status})`),
                { type: "api_error", code: "image_download_failed" }
              );
            }
            const buf = Buffer.from(await mediaRes.arrayBuffer());
            data.push({ b64_json: buf.toString("base64"), ...revised });
          }
        }

        return new Response(
          JSON.stringify({
            created: Math.floor(Date.now() / 1000),
            data,
          }),
          {
            status: 200,
            headers: {
              "content-type": "application/json",
              "x-xiaoyunque-task-id": String(created.task_id),
            },
          }
        );
      } catch (err) {
        return mapXiaoYunQueErrorToOpenAI(err, (s) => client.redact(s));
      }
    }

    if (method === "POST" && /\/videos$/.test(pathname)) {
      let body = {};
      if (init?.body !== undefined) {
        try {
          const raw = typeof init.body === "string" ? init.body : Buffer.from(init.body).toString("utf8");
          body = JSON.parse(raw);
        } catch {
          return openAIErrorResponse(400, "Invalid JSON body for video generation request.", { code: "invalid_json" });
        }
      }

      try {
        const activeSlot = typeof getSlot === "function" ? await getSlot() : slot;
        const mappedArgs = mapXiaoYunQueRequestArgs(body, client.defaultModel);
        const created = await createVideoHelper(client, mappedArgs, {
          pool,
          slot: activeSlot,
          liveModelCheck: true,
          signal: init?.signal,
        });
        rememberTaskModel(created.task_id, created.model);
        if (created.run_id) rememberTaskModel(created.run_id, created.model);
        return new Response(
          JSON.stringify({
            id: created.task_id,
            object: "video",
            status: "queued",
            progress: 0,
            model: created.model,
            created_at: Math.floor(Date.now() / 1000),
            ...(created.params_sent?.duration_sec !== undefined ? { seconds: String(created.params_sent.duration_sec) } : {}),
            ...(body?.size ? { size: String(body.size) } : {}),
            ...(created.estimated_credits !== undefined ? { estimated_credits: created.estimated_credits } : {}),
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      } catch (err) {
        return mapXiaoYunQueErrorToOpenAI(err, (s) => client.redact(s));
      }
    }

    const contentMatch = pathname.match(/\/videos\/([^/]+)\/content$/);
    if (method === "GET" && contentMatch) {
      const id = decodeURIComponent(contentMatch[1]);
      try {
        const task = await getTaskHelper(client, { task_id: id }, init?.signal);
        if (task.status === "failed" || task.status === "canceled") {
          const code = task.fail_reason?.code ?? null;
          const msg =
            task.fail_reason?.message ||
            (task.status === "canceled" ? "Video task was canceled." : "Video generation failed.");
          return openAIErrorResponse(422, code !== null ? `[code ${code}] ${msg}` : msg, {
            type: "api_error",
            code: code !== null ? `video_failed_${code}` : "video_generation_failed",
          });
        }
        if (task.status !== "completed") {
          return openAIErrorResponse(409, `Video task "${id}" is not completed yet (status: ${task.status}).`, {
            type: "invalid_request_error",
            code: "video_not_ready",
          });
        }
        const videoUrl = task.videos?.[0]?.video_url || task.videos?.[0]?.preview_url;
        if (!videoUrl) {
          return openAIErrorResponse(502, `Completed XiaoYunQue task "${id}" did not contain a downloadable video URL.`, {
            type: "api_error",
            code: "missing_video_url",
          });
        }
        const mediaRes = await downloadFetch(videoUrl, { method: "GET", signal: init?.signal });
        if (!mediaRes.ok) {
          const txt = await mediaRes.text().catch(() => "");
          return openAIErrorResponse(
            mediaRes.status >= 400 ? mediaRes.status : 502,
            client.redact(txt || `Failed to download video from upstream (HTTP ${mediaRes.status})`),
            { type: "api_error", code: "video_download_failed" }
          );
        }
        const outHeaders = new Headers();
        outHeaders.set("content-type", mediaRes.headers.get("content-type") || "video/mp4");
        const cl = mediaRes.headers.get("content-length");
        if (cl) outHeaders.set("content-length", cl);
        return new Response(mediaRes.body, { status: 200, headers: outHeaders });
      } catch (err) {
        return mapXiaoYunQueErrorToOpenAI(err, (s) => client.redact(s));
      }
    }

    const getMatch = pathname.match(/\/videos\/([^/]+)$/);
    if (method === "GET" && getMatch) {
      const id = decodeURIComponent(getMatch[1]);
      try {
        const task = await getTaskHelper(client, { task_id: id }, init?.signal);
        const memModel = taskModels.get(id) || taskModels.get(task.task_id) || "";
        const persistedModel =
          (pool?.getTaskBinding?.(id) ?? pool?.getTaskBinding?.(task.task_id))?.model || "";
        const upstreamKnownModel = task.model ? findStaticModel(task.model)?.key || "" : "";
        const model =
          memModel ||
          persistedModel ||
          upstreamKnownModel ||
          client.defaultModel ||
          "Seedance_2.5";
        return new Response(JSON.stringify(mapTaskResultToOpenAIVideo(task, id, model)), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      } catch (err) {
        return mapXiaoYunQueErrorToOpenAI(err, (s) => client.redact(s));
      }
    }

    return openAIErrorResponse(404, `Unsupported endpoint: ${method} ${pathname}`, {
      type: "invalid_request_error",
      code: "unsupported_endpoint",
    });
  };
}
