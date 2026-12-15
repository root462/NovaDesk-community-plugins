import {
  SUPPORTED_VIDEO_MODEL_IDS,
  VIDEO_MODELS_BY_ID,
  inferGenerateType,
  normalizeVideoModelId,
} from "./models.mjs";
import { combineAbortSignal } from "./client.mjs";
import {
  ACTIVE_IMAGE_MODEL_IDS,
  DEFAULT_IMAGE_MODEL,
  IMAGE_MODELS_BY_ID,
  SUPPORTED_IMAGE_MODEL_IDS,
  findImageModel,
  normalizeImageModelId,
} from "./image-models.mjs";
import { createImageHelper, createVideoHelper, getTaskHelper, waitTaskHelper } from "./tools.mjs";

const KNOWN_UPDREAM_MODEL_IDS = new Set(SUPPORTED_VIDEO_MODEL_IDS);
const KNOWN_UPDREAM_IMAGE_MODEL_IDS = new Set(SUPPORTED_IMAGE_MODEL_IDS);

function whitelistUPdreamModel(raw) {
  if (typeof raw !== "string" || !raw.trim()) return "";
  const normalized = normalizeVideoModelId(raw.trim());
  return KNOWN_UPDREAM_MODEL_IDS.has(normalized) ? normalized : "";
}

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
  if (!Array.isArray(allowedRatios) || allowedRatios.length === 0) return "1:1";
  const logTarget = Math.log(targetRatioVal);
  let best = allowedRatios.find((r) => r !== "auto") || allowedRatios[0];
  let bestDiff = Infinity;
  for (const label of allowedRatios) {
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
  const exact = allowedResolutions.find((r) => String(r).toLowerCase() === String(inferredRes).toLowerCase());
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
  if (s === "auto" || s === "adaptive") {
    if (schema?.ratios?.includes("auto")) return { ratio: "auto" };
    return {};
  }
  if (/^\d+(?:\.\d+)?:\d+(?:\.\d+)?$/.test(s)) {
    const allowed = schema?.ratios;
    if (Array.isArray(allowed) && allowed.length > 0) {
      const exact = allowed.find((r) => r.toLowerCase() === s);
      if (exact) return { ratio: exact };
      const val = parseRatioNumeric(s);
      if (val) return { ratio: snapImageRatio(val, allowed) };
    }
    return { ratio: s };
  }
  if (/^(1k|1\.5k|2k|3k|4k)$/.test(s)) {
    return { resolution: snapImageResolution(s.toUpperCase(), schema?.resolutions) ?? s.toUpperCase() };
  }
  const m = s.match(/^(\d+)\s*[x×*]\s*(\d+)$/);
  if (!m) return {};
  const w = Number(m[1]);
  const h = Number(m[2]);
  if (!w || !h) return {};

  const ratio = schema?.ratios?.length
    ? snapImageRatio(w / h, schema.ratios)
    : snapImageRatio(w / h, ["1:1", "16:9", "9:16", "4:3", "3:4", "3:2", "2:3", "21:9"]);

  const longSide = Math.max(w, h);
  let inferredRes = "1K";
  if (longSide >= 3200) inferredRes = "4K";
  else if (longSide >= 1700) inferredRes = "2K";
  else if (longSide >= 1400) inferredRes = "1.5K";

  const resolution = schema?.resolutions?.length
    ? snapImageResolution(inferredRes, schema.resolutions)
    : undefined;

  return {
    ratio,
    ...(resolution ? { resolution } : {}),
  };
}

export function mapUPdreamImageRequestArgs(body = {}) {
  const rawModel =
    body?.model !== undefined && body?.model !== null && String(body.model).trim() !== ""
      ? String(body.model).trim()
      : DEFAULT_IMAGE_MODEL;
  const schema = findImageModel(rawModel);
  if (!schema) {
    throw new Error(
      `Model "${rawModel}" is not a supported UPdream image model. Allowed: ${SUPPORTED_IMAGE_MODEL_IDS.join(", ")}.`,
    );
  }

  const sizeParsed = body?.size ? parseOpenAISizeToImageParams(body.size, schema) : {};
  const explicitRatio = body?.ratio ?? body?.aspect_ratio;
  const ratio =
    explicitRatio !== undefined && explicitRatio !== null && String(explicitRatio).trim() !== ""
      ? String(explicitRatio).trim()
      : sizeParsed.ratio;

  const explicitRes = body?.image_resolution ?? body?.resolution;
  let resolution =
    explicitRes !== undefined && explicitRes !== null && String(explicitRes).trim() !== ""
      ? String(explicitRes).trim()
      : sizeParsed.resolution;

  // Map OpenAI quality values cleanly
  const rawQuality = body?.image_quality ?? body?.quality;
  let quality;
  if (rawQuality !== undefined && rawQuality !== null && String(rawQuality).trim() !== "") {
    const qLower = String(rawQuality).trim().toLowerCase();
    if (Array.isArray(schema.qualities) && schema.qualities.length > 0) {
      if (qLower === "auto") {
        quality = undefined;
      } else if (qLower === "standard") {
        quality = schema.qualities.includes("medium") ? "medium" : schema.default_quality;
      } else if (qLower === "hd") {
        quality = schema.qualities.includes("high") ? "high" : schema.default_quality;
      } else {
        quality = qLower;
      }
    } else if (resolution === undefined && (qLower === "hd" || qLower === "high") && Array.isArray(schema.resolutions) && schema.resolutions.length > 0) {
      resolution = snapImageResolution("2K", schema.resolutions);
    }
  }

  // Handle transparent background
  let transparent_background = body?.transparent_background;
  if (transparent_background === undefined && typeof body?.background === "string") {
    const bg = body.background.trim().toLowerCase();
    if (bg === "transparent" && schema.supports_transparency) {
      transparent_background = true;
    }
  }

  // Handle output_format only if model supports it
  let output_format;
  if (
    typeof body?.output_format === "string" &&
    body.output_format.trim() &&
    Array.isArray(schema.output_formats) &&
    schema.output_formats.length > 0
  ) {
    const fmt = body.output_format.trim().toLowerCase() === "jpg" ? "jpeg" : body.output_format.trim().toLowerCase();
    if (schema.output_formats.includes(fmt)) {
      output_format = fmt;
    }
  }

  // Handle n / num_images (clamp Midjourney min_images=4 cleanly and track requested count for slicing)
  let requestedCount;
  let num_images;
  const rawN = body?.num_images ?? body?.n ?? body?.count;
  if (rawN !== undefined && rawN !== null && String(rawN).trim() !== "") {
    const parsedN = Number(rawN);
    if (!Number.isInteger(parsedN) || parsedN < 1) {
      throw new Error(`Invalid 'n' (${rawN}): must be a positive integer.`);
    }
    requestedCount = parsedN;
    if (schema.min_images > 1 && parsedN < schema.min_images) {
      num_images = schema.min_images;
    } else {
      num_images = parsedN;
    }
  }

  const reference_images = Array.isArray(body?.reference_images) && body.reference_images.length > 0
    ? body.reference_images
    : undefined;

  return {
    args: {
      prompt: body?.prompt ?? "",
      model: schema.id,
      ...(ratio !== undefined ? { ratio } : {}),
      ...(resolution !== undefined ? { resolution } : {}),
      ...(quality !== undefined ? { quality } : {}),
      ...(num_images !== undefined ? { num_images } : {}),
      ...(output_format !== undefined ? { output_format } : {}),
      ...(transparent_background !== undefined ? { transparent_background } : {}),
      ...(reference_images !== undefined ? { reference_images } : {}),
      ...(body?.mask !== undefined ? { mask: body.mask } : {}),
      ...(body?.mj_version !== undefined ? { mj_version: body.mj_version } : {}),
      ...(body?.mj_speed !== undefined ? { mj_speed: body.mj_speed } : {}),
      ...(body?.mj_negative_prompt !== undefined ? { mj_negative_prompt: body.mj_negative_prompt } : {}),
      ...(body?.mj_seed !== undefined ? { mj_seed: body.mj_seed } : {}),
      ...(body?.project_id !== undefined ? { project_id: body.project_id } : {}),
    },
    requestedCount,
    schema,
  };
}

const ASPECT_RATIO_CANDIDATES = [
  ["16:9", 16 / 9],
  ["9:16", 9 / 16],
  ["1:1", 1],
  ["4:3", 4 / 3],
  ["3:4", 3 / 4],
  ["21:9", 21 / 9],
  ["3:2", 3 / 2],
  ["2:3", 2 / 3],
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
  { type = "invalid_request_error", code = "invalid_request", param = null, headers = {} } = {},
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
    },
  );
}

export function buildUPdreamModelsConfig() {
  const models = {};

  for (const id of ACTIVE_IMAGE_MODEL_IDS) {
    const schema = IMAGE_MODELS_BY_ID[id];
    if (!schema) continue;
    const inputs = ["text"];
    if (schema.supports_image && (schema.max_reference_images ?? 0) > 0) {
      inputs.push("image");
    }
    models[id] = {
      name: schema.display_name || id,
      limit: { context: 0, output: 0 },
      tool_call: false,
      reasoning: false,
      attachment: inputs.includes("image"),
      modalities: {
        input: inputs,
        output: ["image"],
      },
    };
  }

  for (const id of SUPPORTED_VIDEO_MODEL_IDS) {
    const schema = VIDEO_MODELS_BY_ID[id];
    if (!schema) continue;
    const modes = Array.isArray(schema.modes) ? schema.modes : [];
    const limits = Object.values(schema.media_limits || {});
    const hasImage =
      limits.some((l) => (l?.images?.max ?? 0) > 0) ||
      modes.includes("i2v") ||
      modes.includes("firstlast") ||
      modes.includes("multiframe");
    const hasVideo =
      limits.some((l) => (l?.videos?.max ?? 0) > 0) ||
      modes.includes("video_edit") ||
      modes.includes("clip2v");
    const hasAudio = limits.some((l) => (l?.audios?.max ?? 0) > 0);

    const inputs = ["text"];
    if (hasImage) inputs.push("image");
    if (hasVideo) inputs.push("video");
    if (hasAudio) inputs.push("audio");

    models[id] = {
      name: schema.display_name || id,
      limit: { context: 0, output: 0 },
      tool_call: false,
      reasoning: false,
      attachment: inputs.includes("image") || inputs.includes("video"),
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
  if (/^(360p|480p|540p|720p|768p|1080p|2k|4k)$/.test(s)) {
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
  else if (shortSide >= 740 && shortSide < 900) resolution = shortSide >= 750 ? "768p" : "720p";
  else if (shortSide >= 640) resolution = "720p";
  else if (shortSide >= 510) resolution = "540p";
  else if (shortSide >= 400) resolution = "480p";
  else resolution = "360p";

  return { aspect_ratio, resolution };
}

function snapResolutionForSchema(inferredRes, schema, duration) {
  if (!inferredRes || !schema?.resolutions) return undefined;
  let options = schema.resolutions.options;
  if (duration !== undefined && schema.resolutions.duration_constraints?.[String(duration)]) {
    options = schema.resolutions.duration_constraints[String(duration)];
  }
  if (!Array.isArray(options) || options.length === 0) return inferredRes;
  const exact = options.find((opt) => String(opt).toLowerCase() === inferredRes.toLowerCase());
  if (exact) return exact;
  const targetPx = RESOLUTION_PIXELS[inferredRes.toLowerCase()] ?? 720;
  let best = options[0];
  let bestDist = Infinity;
  for (const opt of options) {
    const px = RESOLUTION_PIXELS[String(opt).toLowerCase()] ?? 720;
    const dist = Math.abs(px - targetPx);
    if (dist < bestDist) {
      bestDist = dist;
      best = opt;
    }
  }
  return best;
}

function snapQualityModeForSchema(inferredRes, schema) {
  if (!inferredRes || !schema?.quality_mode?.options?.length) return undefined;
  const options = schema.quality_mode.options;
  const lower = inferredRes.toLowerCase();
  let wanted = "std";
  if (lower === "4k" && options.includes("4k")) wanted = "4k";
  else if ((lower === "1080p" || lower === "2k" || lower === "4k") && options.includes("pro")) wanted = "pro";
  return options.includes(wanted) ? wanted : options[0];
}

function normalizeStringOrArray(v) {
  if (v === undefined || v === null) return undefined;
  if (Array.isArray(v)) return v;
  if (typeof v === "string" && v.trim()) return [v.trim()];
  return undefined;
}

export function mapUPdreamRequestArgs(body = {}) {
  const model = body?.model !== undefined && body?.model !== null && String(body.model).trim() !== ""
    ? String(body.model).trim()
    : "sed2-5";
  const normalizedId = normalizeVideoModelId(model);
  const schema = VIDEO_MODELS_BY_ID[normalizedId];

  let duration;
  if (body?.duration !== undefined && body?.duration !== null && body?.duration !== "") {
    duration = Number(body.duration);
  } else if (body?.seconds !== undefined && body?.seconds !== null && String(body.seconds).trim() !== "") {
    duration = Number(body.seconds);
  }

  let first_frame = body?.first_frame ?? body?.input_reference ?? undefined;
  const last_frame = body?.last_frame ?? undefined;
  let reference_images = normalizeStringOrArray(body?.reference_images);
  const reference_videos = normalizeStringOrArray(body?.reference_videos);
  const reference_audios = normalizeStringOrArray(body?.reference_audios);

  if (schema && !first_frame && !reference_images && body?.input_reference) {
    first_frame = body.input_reference;
  }
  const modes = Array.isArray(schema?.modes) ? schema.modes : [];
  if (
    schema &&
    first_frame &&
    !modes.includes("i2v") &&
    !modes.includes("firstlast") &&
    modes.includes("ref2v") &&
    !reference_images
  ) {
    reference_images = [first_frame];
    first_frame = undefined;
  }

  const inferredMode = schema
    ? inferGenerateType({
        mode: body?.mode,
        first_frame,
        last_frame,
        reference_images,
        reference_videos,
        reference_audios,
      })
    : undefined;

  const sizeParsed = body?.size ? parseOpenAISizeToVendor(body.size) : {};

  let resolution =
    body?.resolution !== undefined && body?.resolution !== null && String(body.resolution).trim() !== ""
      ? String(body.resolution).trim()
      : undefined;
  let quality_mode =
    body?.quality_mode !== undefined && body?.quality_mode !== null && String(body.quality_mode).trim() !== ""
      ? String(body.quality_mode).trim()
      : undefined;

  if (resolution === undefined && quality_mode === undefined && sizeParsed.resolution && schema) {
    if (schema.resolutions) {
      const effectiveDur = duration ?? schema.durations?.default;
      resolution = snapResolutionForSchema(sizeParsed.resolution, schema, effectiveDur);
    } else if (schema.quality_mode) {
      quality_mode = snapQualityModeForSchema(sizeParsed.resolution, schema);
    }
  } else if (resolution === undefined && sizeParsed.resolution && !schema) {
    resolution = sizeParsed.resolution;
  }

  let aspect_ratio;
  if (body?.aspect_ratio !== undefined && body?.aspect_ratio !== null && String(body.aspect_ratio).trim() !== "") {
    aspect_ratio = String(body.aspect_ratio).trim();
  } else if (sizeParsed.aspect_ratio && schema?.aspect_ratios) {
    const arSpec = schema.aspect_ratios;
    const omitted = Boolean(arSpec.omitted_modes?.includes(inferredMode));
    const forcedAdaptive = Boolean(arSpec.forced_adaptive_modes?.includes(inferredMode));
    const allowed = arSpec.mode_options?.[inferredMode]?.options ?? arSpec.options;
    if (!omitted && !forcedAdaptive && Array.isArray(allowed) && allowed.includes(sizeParsed.aspect_ratio)) {
      aspect_ratio = sizeParsed.aspect_ratio;
    }
  } else if (sizeParsed.aspect_ratio && !schema) {
    aspect_ratio = sizeParsed.aspect_ratio;
  }

  let audio = body?.audio;
  if (audio === undefined && body?.sound !== undefined) {
    audio = body.sound;
  }

  return {
    prompt: body?.prompt ?? "",
    model,
    ...(duration !== undefined ? { duration } : {}),
    ...(resolution !== undefined ? { resolution } : {}),
    ...(quality_mode !== undefined ? { quality_mode } : {}),
    ...(aspect_ratio !== undefined ? { aspect_ratio } : {}),
    ...(body?.mode !== undefined ? { mode: body.mode } : {}),
    ...(audio !== undefined ? { audio } : {}),
    ...(body?.output_format !== undefined ? { output_format: body.output_format } : {}),
    ...(body?.bitrate_mode !== undefined ? { bitrate_mode: body.bitrate_mode } : {}),
    ...(body?.num_videos !== undefined ? { num_videos: body.num_videos } : {}),
    ...(body?.negative_prompt !== undefined ? { negative_prompt: body.negative_prompt } : {}),
    ...(body?.cfg_scale !== undefined ? { cfg_scale: body.cfg_scale } : {}),
    ...(body?.prompt_extend !== undefined ? { prompt_extend: body.prompt_extend } : {}),
    ...(body?.enhance_prompt !== undefined ? { enhance_prompt: body.enhance_prompt } : {}),
    ...(body?.shot_type !== undefined ? { shot_type: body.shot_type } : {}),
    ...(body?.keep_original_sound !== undefined ? { keep_original_sound: body.keep_original_sound } : {}),
    ...(body?.project_id !== undefined ? { project_id: body.project_id } : {}),
    ...(first_frame !== undefined ? { first_frame } : {}),
    ...(last_frame !== undefined ? { last_frame } : {}),
    ...(reference_images !== undefined ? { reference_images } : {}),
    ...(reference_videos !== undefined ? { reference_videos } : {}),
    ...(reference_audios !== undefined ? { reference_audios } : {}),
  };
}

export function mapUPdreamErrorToOpenAI(err, redactFn) {
  const redact = typeof redactFn === "function" ? redactFn : (s) => String(s || "");
  const rawMessage = redact(err?.message || String(err || "Unknown error"));
  const httpStatus = Number(err?.status || 0);

  if (httpStatus === 401 || /token.*expired|unauthorized|refresh failed|invalid.*token|missing.*credentials/i.test(rawMessage)) {
    return openAIErrorResponse(401, rawMessage, {
      type: "authentication_error",
      code: "authentication_error",
      headers: { "X-NovaDesk-Sign-In": "expired" },
    });
  }
  const isTaskNotFound =
    httpStatus === 404 ||
    /\b(?:task|video)(?:\s+(?:id|record))?\s*(?:not\s*found|does\s*not\s*exist|missing)\b|任务不存在|找不到该任务|视频不存在/i.test(
      rawMessage,
    );
  if (isTaskNotFound) {
    return openAIErrorResponse(404, rawMessage, {
      type: "invalid_request_error",
      code: "video_not_found",
      headers: { "X-NovaDesk-Sign-In": "kept" },
    });
  }
  if (httpStatus === 402 || /credit|balance|insufficient|积分不足|余额不足|点数不足/i.test(rawMessage)) {
    return openAIErrorResponse(402, rawMessage, {
      type: "insufficient_quota",
      code: "insufficient_credits",
      headers: { "X-NovaDesk-Sign-In": "kept" },
    });
  }
  if (/audit|review|safety|moderation|nsfw|sensitive|policy|审核|违规|敏感/i.test(rawMessage)) {
    return openAIErrorResponse(422, rawMessage, {
      type: "invalid_request_error",
      code: "content_policy_violation",
      headers: { "X-NovaDesk-Sign-In": "kept" },
    });
  }
  if (
    err?.isNetworkError ||
    err?.name === "UPdreamNetworkError" ||
    err?.name === "TimeoutError" ||
    /ECONNRESET|ETIMEDOUT|ECONNREFUSED|EPIPE|EAI_AGAIN|ENOTFOUND|socket connection was closed|unexpected eof|TLS connect error|SSL routines|unable to connect|other side closed|connection reset|fetch failed|timed?\s*out/i.test(
      rawMessage,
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
    err?.name !== "UPdreamApiError" ||
    httpStatus === 400 ||
    /^(?:Invalid|Missing|Mode|Parameter|Model)/i.test(rawMessage)
  ) {
    return openAIErrorResponse(400, rawMessage, {
      type: "invalid_request_error",
      code: "invalid_request",
      headers: { "X-NovaDesk-Sign-In": "kept" },
    });
  }
  return openAIErrorResponse(httpStatus >= 400 ? httpStatus : 502, rawMessage, {
    type: "api_error",
    code: "upstream_error",
    headers: { "X-NovaDesk-Sign-In": "kept" },
  });
}

function mapTaskToOpenAIVideo(task, fallbackId, model) {
  let status = "queued";
  let progress = 0;

  if (task.status === "completed") {
    status = "completed";
    progress = 100;
  } else if (task.status === "failed" || task.status === "waiting_asset_review" || task.status === "canceled") {
    status = "failed";
    progress = 0;
  } else if (task.status === "processing") {
    status = "in_progress";
    progress = Math.max(10, Math.min(99, Number(task.progress) || 25));
  } else {
    status = "queued";
    progress = Math.max(0, Math.min(99, Number(task.progress) || 0));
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
    const code = task.status === "waiting_asset_review" ? "waiting_asset_review" : "video_generation_failed";
    const message =
      task.error ||
      (task.status === "waiting_asset_review"
        ? "Asset moderation / safety review rejected this task (waiting_asset_review)."
        : "UPdream video generation task failed.");
    out.error = { message, code };
  }
  if (Array.isArray(task.videos) && task.videos[0]?.video_url) {
    out.url = task.videos[0].video_url;
    out.videos = task.videos;
  }
  return out;
}

export function createUPdreamOpenAIFetch({
  getClient,
  getSlot = null,
  pool = null,
  slot = null,
  downloadFetch = fetch,
  imagePollTimeoutSeconds = 240,
  imagePollIntervalSeconds = 2,
} = {}) {
  const taskMeta = new Map();
  const rememberTaskMeta = (id, meta) => {
    if (!id || !meta) return;
    if (taskMeta.size >= 500) {
      const oldest = taskMeta.keys().next().value;
      if (oldest) taskMeta.delete(oldest);
    }
    taskMeta.set(String(id), meta);
  };

  async function blobPartToDataUrl(part) {
    const buf = Buffer.from(await part.arrayBuffer());
    if (!buf.length) return "";
    const mime = (typeof part.type === "string" && part.type.trim()) || "image/png";
    return `data:${mime};base64,${buf.toString("base64")}`;
  }

  return async function updreamOpenAIFetch(input, init = {}) {
    const reqUrl = typeof input === "string" ? input : input?.url || String(input);
    const method = String(init?.method || (input && typeof input === "object" && input.method) || "GET").toUpperCase();
    const pathname = new URL(reqUrl).pathname.replace(/\/+$/, "");

    if (/\/(?:chat\/completions|responses|messages)$/.test(pathname)) {
      let modelHint = "updream media model";
      let isImg = false;
      if (init?.body) {
        try {
          const parsed = JSON.parse(typeof init.body === "string" ? init.body : Buffer.from(init.body).toString("utf8"));
          if (parsed?.model) {
            modelHint = String(parsed.model);
            isImg = Boolean(findImageModel(modelHint)) && !VIDEO_MODELS_BY_ID[normalizeVideoModelId(modelHint)];
          }
        } catch {}
      }
      const expected = isImg ? "POST /v1/images/generations or POST /v1/images/edits" : "POST /v1/videos";
      return openAIErrorResponse(
        400,
        `Model "${modelHint}" is ${isImg ? "an image" : "a video"} generation model and does not support ${pathname.split("/").slice(-2).join("/")}. Use ${expected} instead.`,
        { type: "invalid_request_error", param: "model", code: "unsupported_endpoint" },
      );
    }

    let client;
    try {
      client = await getClient();
    } catch (err) {
      return mapUPdreamErrorToOpenAI(err);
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
            n: strField("n") ?? strField("num_images"),
            size: strField("size"),
            ratio: strField("ratio"),
            aspect_ratio: strField("aspect_ratio"),
            resolution: strField("resolution") ?? strField("image_resolution"),
            quality: strField("quality") ?? strField("image_quality"),
            background: strField("background"),
            output_format: strField("output_format"),
            mj_version: strField("mj_version"),
            mj_speed: strField("mj_speed"),
            project_id: strField("project_id"),
          };
          if (strField("response_format")) {
            responseFormat = strField("response_format").toLowerCase();
          }

          const refImages = [];
          for (const [k, v] of form.entries()) {
            if (k === "image" || k === "image[]") {
              if (v && typeof v === "object" && typeof v.arrayBuffer === "function") {
                const dataUrl = await blobPartToDataUrl(v);
                if (dataUrl) refImages.push(dataUrl);
              } else if (typeof v === "string" && v.trim()) {
                refImages.push(v.trim());
              }
            } else if (k === "mask") {
              if (v && typeof v === "object" && typeof v.arrayBuffer === "function") {
                const dataUrl = await blobPartToDataUrl(v);
                if (dataUrl) body.mask = dataUrl;
              } else if (typeof v === "string" && v.trim()) {
                body.mask = v.trim();
              }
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

          if (body?.mask && typeof body.mask === "object") {
            body.mask = body.mask.image_url || body.mask.url || undefined;
          }
        }

        if (isEdit && (!Array.isArray(body.reference_images) || body.reference_images.length === 0)) {
          return openAIErrorResponse(400, "POST /v1/images/edits requires at least one image.", {
            param: "image",
            code: "missing_image",
          });
        }

        const activeSlot = typeof getSlot === "function" ? await getSlot() : slot;
        const { args: mappedArgs, requestedCount } = mapUPdreamImageRequestArgs(body);
        const created = await createImageHelper(client, mappedArgs, {
          pool,
          slot: activeSlot,
          signal: init?.signal,
        });

        const polled = await waitTaskHelper(
          client,
          {
            task_id: created.task_id,
            node_id: created.node_id,
            timeout_seconds: imagePollTimeoutSeconds,
            interval_seconds: imagePollIntervalSeconds,
            max_timeout_seconds: Math.max(240, imagePollTimeoutSeconds),
          },
          init?.signal,
        );

        if (polled.status === "failed" || polled.status === "cancelled" || polled.status === "canceled" || polled.status === "waiting_asset_review") {
          const msg = polled.error || `UPdream image generation failed (status: ${polled.status}).`;
          const isPolicy = polled.status === "waiting_asset_review" || /audit|review|safety|moderation|nsfw|sensitive|policy|审核|违规|敏感/i.test(msg);
          return openAIErrorResponse(422, msg, {
            type: isPolicy ? "invalid_request_error" : "api_error",
            code: isPolicy ? "content_policy_violation" : "image_generation_failed",
            headers: { "X-NovaDesk-Sign-In": "kept" },
          });
        }

        if (polled.status !== "completed") {
          const progressNote = typeof polled.progress === "number" ? `, progress: ${polled.progress}%` : "";
          return openAIErrorResponse(
            504,
            `UPdream image task "${created.task_id}" timed out after ${imagePollTimeoutSeconds}s while in status "${polled.status}"${progressNote}.`,
            { type: "api_error", code: "image_generation_timeout", headers: { "X-NovaDesk-Sign-In": "kept" } },
          );
        }

        let outImages = Array.isArray(polled.images) ? polled.images : [];
        if (requestedCount && outImages.length > requestedCount) {
          outImages = outImages.slice(0, requestedCount);
        }
        if (outImages.length === 0) {
          return openAIErrorResponse(502, `Completed UPdream image task "${created.task_id}" returned no image URLs.`, {
            type: "api_error",
            code: "no_output",
          });
        }

        const data = [];
        for (const img of outImages) {
          const url = img?.image_url;
          if (!url) continue;
          if (responseFormat === "url") {
            data.push({ url });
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
              throw lastDlErr || new Error("Failed to download generated image from UPdream CDN.");
            }
            if (!mediaRes.ok) {
              const txt = await mediaRes.text().catch(() => "");
              return openAIErrorResponse(
                mediaRes.status >= 400 ? mediaRes.status : 502,
                client.redact(txt || `Failed to download image from upstream (HTTP ${mediaRes.status})`),
                { type: "api_error", code: "image_download_failed" },
              );
            }
            const buf = Buffer.from(await mediaRes.arrayBuffer());
            data.push({ b64_json: buf.toString("base64") });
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
              "x-updream-task-id": String(created.task_id),
            },
          },
        );
      } catch (err) {
        return mapUPdreamErrorToOpenAI(err, (s) => client.redact(s));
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
        const mappedArgs = mapUPdreamRequestArgs(body);
        const created = await createVideoHelper(client, mappedArgs, {
          pool,
          slot: activeSlot,
          signal: init?.signal,
        });
        rememberTaskMeta(created.task_id, {
          model: created.model,
          node_id: created.node_id,
        });
        return new Response(
          JSON.stringify({
            id: created.task_id,
            object: "video",
            status: "queued",
            progress: 0,
            model: created.model,
            created_at: Math.floor(Date.now() / 1000),
            ...(created.params_sent?.duration !== undefined ? { seconds: String(created.params_sent.duration) } : {}),
            ...(body?.size ? { size: String(body.size) } : {}),
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      } catch (err) {
        return mapUPdreamErrorToOpenAI(err, (s) => client.redact(s));
      }
    }

    const contentMatch = pathname.match(/\/videos\/([^/]+)\/content$/);
    if (method === "GET" && contentMatch) {
      const id = decodeURIComponent(contentMatch[1]);
      const mem = taskMeta.get(id);
      const persisted = pool?.getTaskBinding?.(id);
      const nodeId = mem?.node_id ?? persisted?.node_id;
      try {
        const task = await getTaskHelper(client, { task_id: id, node_id: nodeId }, init?.signal);
        if (task.status === "failed" || task.status === "waiting_asset_review" || task.status === "canceled") {
          const code = task.status === "waiting_asset_review" ? "waiting_asset_review" : "video_generation_failed";
          const msg =
            task.error ||
            (task.status === "waiting_asset_review"
              ? "Asset review failed (waiting_asset_review)."
              : "Video generation failed.");
          return openAIErrorResponse(422, msg, { type: "api_error", code });
        }
        if (task.status !== "completed") {
          return openAIErrorResponse(409, `Video task "${id}" is not completed yet (status: ${task.status}).`, {
            type: "invalid_request_error",
            code: "video_not_ready",
          });
        }
        const videoUrl = task.videos?.[0]?.video_url;
        if (!videoUrl) {
          return openAIErrorResponse(502, `Completed UPdream task "${id}" did not include a downloadable video URL.`, {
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
            { type: "api_error", code: "video_download_failed" },
          );
        }
        const outHeaders = new Headers();
        outHeaders.set("content-type", mediaRes.headers.get("content-type") || "video/mp4");
        const cl = mediaRes.headers.get("content-length");
        if (cl) outHeaders.set("content-length", cl);
        return new Response(mediaRes.body, { status: 200, headers: outHeaders });
      } catch (err) {
        return mapUPdreamErrorToOpenAI(err, (s) => client.redact(s));
      }
    }

    const getMatch = pathname.match(/\/videos\/([^/]+)$/);
    if (method === "GET" && getMatch) {
      const id = decodeURIComponent(getMatch[1]);
      const mem = taskMeta.get(id);
      const persisted = pool?.getTaskBinding?.(id);
      const nodeId = mem?.node_id ?? persisted?.node_id;
      try {
        const task = await getTaskHelper(client, { task_id: id, node_id: nodeId }, init?.signal);
        const upstreamKnownModel = whitelistUPdreamModel(task.model);
        const model = mem?.model || persisted?.model || upstreamKnownModel || "sed2-5";
        return new Response(JSON.stringify(mapTaskToOpenAIVideo(task, id, model)), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      } catch (err) {
        return mapUPdreamErrorToOpenAI(err, (s) => client.redact(s));
      }
    }

    return openAIErrorResponse(404, `Unsupported endpoint: ${method} ${pathname}`, {
      type: "invalid_request_error",
      code: "unsupported_endpoint",
    });
  };
}
