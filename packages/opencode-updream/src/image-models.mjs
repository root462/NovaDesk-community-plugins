// Static image model schemas and parameter validation for UPdream (www.updream.cn).
// Derived from live GET /ai/models, GET /ai/supported-models, and CanvasPage / canvasStore
// image generation payload builders in UPdream's web bundle.

export const DEFAULT_IMAGE_MODEL = "qwen-image-3.0";

// Exact ratio -> { width, height } lookup table matching UPdream's canvasStore `jb` map
// (with extra entries for 1:2, 3:1, 1:3 used by grok-image1.0 and minimax-h3-image).
export const IMAGE_RATIO_DIMENSIONS = {
  "1:1": { width: 1024, height: 1024 },
  "2:1": { width: 1152, height: 576 },
  "1:2": { width: 576, height: 1152 },
  "2:3": { width: 768, height: 1152 },
  "3:2": { width: 1152, height: 768 },
  "3:4": { width: 768, height: 1024 },
  "4:3": { width: 1024, height: 768 },
  "4:5": { width: 896, height: 1120 },
  "5:4": { width: 1120, height: 896 },
  "9:16": { width: 576, height: 1024 },
  "16:9": { width: 1024, height: 576 },
  "21:9": { width: 1344, height: 576 },
  "9:21": { width: 576, height: 1344 },
  "3:1": { width: 1536, height: 512 },
  "1:3": { width: 512, height: 1536 },
  "4:1": { width: 2048, height: 512 },
  "1:4": { width: 512, height: 2048 },
  "8:1": { width: 3072, height: 384 },
  "1:8": { width: 384, height: 3072 },
};

export const IMAGE_MODEL_ALIASES = {
  "banana-pro": "b-pro",
  "banana-2": "b-2",
  "cheap-banana-2": "cheap-b-2",
  "banana-2-lite": "b-2-lite",
  "banana-2.1": "b-2.1",
  "flux-2-0-pro": "flux2.0pro",
  "grok-image-1-0": "grok-image1.0",
  "qwen-image-3-0-pro": "qwen-image-3.0-pro",
  "qwen-image-3-0": "qwen-image-3.0",
  "gpt-image-2.6-sunburst": "gpt-image-2-6-sunburst",
  "gpt-image-2.6-flare": "gpt-image-2-6-flare",
  "gpt-image-2.5-sunburst": "gpt-image-2-5-sunburst",
  "gpt-image-2.5-flare": "gpt-image-2-5-flare",
  midjourneyv7: "midjourney",
  "midjourneyv8-1": "midjourney",
  "midjourneyv8-2": "midjourney",
};

const QWEN_RESOLUTION_SIZE_MAP = {
  "1:1": { "1K": { width: 1328, height: 1328 }, "2K": { width: 2048, height: 2048 } },
  "16:9": { "1K": { width: 1664, height: 936 }, "2K": { width: 2560, height: 1440 } },
  "9:16": { "1K": { width: 936, height: 1664 }, "2K": { width: 1440, height: 2560 } },
  "4:3": { "1K": { width: 1472, height: 1104 }, "2K": { width: 2304, height: 1728 } },
  "3:4": { "1K": { width: 1104, height: 1472 }, "2K": { width: 1728, height: 2304 } },
  "3:2": { "1K": { width: 1584, height: 1056 }, "2K": { width: 2496, height: 1664 } },
  "2:3": { "1K": { width: 1056, height: 1584 }, "2K": { width: 1664, height: 2496 } },
};

const FLUX_RESOLUTION_SIZE_MAP = {
  "1:1": { "1K": { width: 960, height: 960 }, "2K": { width: 1920, height: 1920 }, "4K": { width: 2880, height: 2880 } },
  "2:3": { "1K": { width: 800, height: 1184 }, "2K": { width: 1568, height: 2336 }, "4K": { width: 2368, height: 3552 } },
  "3:2": { "1K": { width: 1184, height: 800 }, "2K": { width: 2336, height: 1568 }, "4K": { width: 3552, height: 2368 } },
  "3:4": { "1K": { width: 832, height: 1120 }, "2K": { width: 1664, height: 2208 }, "4K": { width: 2496, height: 3328 } },
  "4:3": { "1K": { width: 1120, height: 832 }, "2K": { width: 2208, height: 1664 }, "4K": { width: 3328, height: 2496 } },
  "4:5": { "1K": { width: 864, height: 1088 }, "2K": { width: 1696, height: 2112 }, "4K": { width: 2560, height: 3200 } },
  "5:4": { "1K": { width: 1088, height: 864 }, "2K": { width: 2112, height: 1696 }, "4K": { width: 3200, height: 2560 } },
  "9:16": { "1K": { width: 736, height: 1280 }, "2K": { width: 1440, height: 2560 }, "4K": { width: 2176, height: 3840 } },
  "16:9": { "1K": { width: 1280, height: 736 }, "2K": { width: 2560, height: 1440 }, "4K": { width: 3840, height: 2176 } },
  "21:9": { "1K": { width: 1472, height: 640 }, "2K": { width: 2912, height: 1248 }, "4K": { width: 4384, height: 1888 } },
};

const RATIOS_GPT_25_26 = ["auto", "1:1", "4:3", "3:4", "16:9", "9:16", "3:2", "2:3", "21:9", "9:21"];
const RATIOS_BANANA = ["1:1", "2:3", "3:2", "3:4", "4:3", "4:5", "5:4", "9:16", "16:9", "21:9"];
const RATIOS_BANANA_21 = [
  "1:1", "2:3", "3:2", "3:4", "4:3", "4:5", "5:4", "9:16", "16:9", "21:9", "9:21", "1:4", "4:1", "1:8", "8:1",
];
const RATIOS_SEEDREAM = ["1:1", "4:3", "3:4", "16:9", "9:16", "3:2", "2:3", "21:9"];
const RATIOS_QWEN = ["1:1", "16:9", "9:16", "4:3", "3:4", "3:2", "2:3"];
const RATIOS_MINIMAX = ["auto", "1:1", "4:3", "3:4", "16:9", "9:16", "3:2", "2:3", "21:9", "9:21", "3:1", "1:3"];

export const IMAGE_MODELS = [
  {
    id: "gpt-image-2-6-sunburst",
    display_name: "画境 2.6 (专业版) / GPT Image 2.6 Pro",
    active: true,
    min_tier: "pro",
    supports_image: true,
    max_reference_images: 16,
    min_images: 1,
    max_images: 10,
    ratios: RATIOS_GPT_25_26,
    default_ratio: "1:1",
    resolutions: ["1K", "2K", "4K"],
    default_resolution: "1K",
    qualities: ["low", "medium", "high", "xhigh", "max"],
    default_quality: "high",
    supports_transparency: true,
    output_formats: ["png", "jpeg", "webp", "gif"],
    default_output_format: "png",
  },
  {
    id: "gpt-image-2-6-flare",
    display_name: "画境 2.6 (极速版) / GPT Image 2.6 Fast",
    active: true,
    min_tier: "pro",
    supports_image: true,
    max_reference_images: 16,
    min_images: 1,
    max_images: 10,
    ratios: RATIOS_GPT_25_26,
    default_ratio: "1:1",
    resolutions: ["1K", "2K", "4K"],
    default_resolution: "1K",
    qualities: ["low", "medium", "high", "xhigh", "max"],
    default_quality: "high",
    supports_transparency: true,
    output_formats: ["png", "jpeg", "webp", "gif"],
    default_output_format: "png",
  },
  {
    id: "gpt-image-2-5-sunburst",
    display_name: "画境 2.5 (专业版) / GPT Image 2.5 Pro",
    active: true,
    min_tier: "pro",
    supports_image: true,
    max_reference_images: 16,
    min_images: 1,
    max_images: 10,
    ratios: RATIOS_GPT_25_26,
    default_ratio: "1:1",
    resolutions: ["1K", "2K", "4K"],
    default_resolution: "1K",
    qualities: ["low", "medium", "high", "xhigh", "max"],
    default_quality: "high",
    supports_transparency: true,
    output_formats: [],
    default_output_format: null,
  },
  {
    id: "gpt-image-2-5-flare",
    display_name: "画境 2.5 (极速版) / GPT Image 2.5 Fast",
    active: true,
    min_tier: "pro",
    supports_image: true,
    max_reference_images: 16,
    min_images: 1,
    max_images: 10,
    ratios: RATIOS_GPT_25_26,
    default_ratio: "1:1",
    resolutions: ["1K", "2K", "4K"],
    default_resolution: "1K",
    qualities: ["low", "medium", "high", "xhigh", "max"],
    default_quality: "high",
    supports_transparency: true,
    output_formats: [],
    default_output_format: null,
  },
  {
    id: "gpt-image-2",
    display_name: "画境 2 / GPT Image 2",
    active: true,
    min_tier: "pro",
    supports_image: true,
    max_reference_images: 16,
    min_images: 1,
    max_images: 4,
    ratios: ["auto", "1:1", "2:1", "4:3", "3:4", "16:9", "9:16", "21:9", "9:21"],
    default_ratio: "1:1",
    resolutions: ["1K", "2K", "4K"],
    default_resolution: "1K",
    qualities: ["low", "medium", "high"],
    default_quality: "medium",
    supports_transparency: false,
    output_formats: [],
    default_output_format: null,
  },
  {
    id: "b-2.1",
    display_name: "绘梦 2.1 (Nano Banana 2.1)",
    active: true,
    min_tier: "pro",
    supports_image: true,
    max_reference_images: 9,
    min_images: 1,
    max_images: 4,
    ratios: RATIOS_BANANA_21,
    default_ratio: "16:9",
    resolutions: ["1K", "2K", "4K"],
    default_resolution: "1K",
    qualities: [],
    default_quality: "",
    supports_transparency: false,
    output_formats: [],
    default_output_format: null,
  },
  {
    id: "b-pro",
    display_name: "绘梦 (专业版) (Nano Banana Pro)",
    active: true,
    min_tier: "pro",
    supports_image: true,
    max_reference_images: 14,
    min_images: 1,
    max_images: 4,
    ratios: RATIOS_BANANA,
    default_ratio: "16:9",
    resolutions: ["2K", "4K"],
    default_resolution: "2K",
    qualities: [],
    default_quality: "",
    supports_transparency: false,
    output_formats: [],
    default_output_format: null,
  },
  {
    id: "b-2",
    display_name: "绘梦 2 (Nano Banana 2)",
    active: true,
    min_tier: "pro",
    supports_image: true,
    max_reference_images: 14,
    min_images: 1,
    max_images: 4,
    ratios: RATIOS_BANANA,
    default_ratio: "16:9",
    resolutions: ["1K", "2K", "4K"],
    default_resolution: "1K",
    qualities: [],
    default_quality: "",
    supports_transparency: false,
    output_formats: [],
    default_output_format: null,
  },
  {
    id: "cheap-b-2",
    display_name: "绘梦 2 (限时低价)",
    active: true,
    min_tier: "pro",
    supports_image: true,
    max_reference_images: 14,
    min_images: 1,
    max_images: 4,
    ratios: RATIOS_BANANA,
    default_ratio: "16:9",
    resolutions: ["1K", "2K", "4K"],
    default_resolution: "1K",
    qualities: [],
    default_quality: "",
    supports_transparency: false,
    output_formats: [],
    default_output_format: null,
  },
  {
    id: "b-2-lite",
    display_name: "绘梦 2 (极速版)",
    active: true,
    min_tier: "pro",
    supports_image: true,
    max_reference_images: 14,
    min_images: 1,
    max_images: 4,
    ratios: RATIOS_BANANA,
    default_ratio: "16:9",
    resolutions: ["1K"],
    default_resolution: "1K",
    qualities: [],
    default_quality: "",
    supports_transparency: false,
    output_formats: [],
    default_output_format: null,
  },
  {
    id: "seedream-5.5",
    display_name: "Seedream 5.5",
    active: true,
    min_tier: "pro",
    supports_image: true,
    max_reference_images: 10,
    min_images: 1,
    max_images: 1,
    ratios: RATIOS_SEEDREAM,
    default_ratio: "16:9",
    resolutions: ["1K", "1.5K", "2K"],
    default_resolution: "2K",
    qualities: [],
    default_quality: "",
    supports_transparency: true,
    output_formats: [],
    default_output_format: null,
  },
  {
    id: "seedream-5.0-pro",
    display_name: "SeeDream 5.0 Pro",
    active: true,
    min_tier: "pro",
    supports_image: true,
    max_reference_images: 10,
    min_images: 1,
    max_images: 1,
    ratios: RATIOS_SEEDREAM,
    default_ratio: "16:9",
    resolutions: ["1K", "2K"],
    default_resolution: "1K",
    qualities: [],
    default_quality: "",
    supports_transparency: false,
    output_formats: [],
    default_output_format: null,
  },
  {
    id: "seedream-5.0-flash",
    display_name: "Seedream 5.0 Flash",
    active: true,
    min_tier: "origin",
    supports_image: true,
    max_reference_images: 10,
    min_images: 1,
    max_images: 1,
    ratios: RATIOS_SEEDREAM,
    default_ratio: "16:9",
    resolutions: ["1K", "1.5K", "2K"],
    default_resolution: "2K",
    qualities: [],
    default_quality: "",
    supports_transparency: false,
    output_formats: [],
    default_output_format: null,
  },
  {
    id: "qwen-image-3.0-pro",
    display_name: "Qwen Image 3.0 Pro",
    active: true,
    min_tier: "origin",
    supports_image: true,
    max_reference_images: 3,
    min_images: 1,
    max_images: 4,
    ratios: RATIOS_QWEN,
    default_ratio: "1:1",
    resolutions: ["1K", "2K"],
    default_resolution: "2K",
    resolution_size_map: QWEN_RESOLUTION_SIZE_MAP,
    qualities: [],
    default_quality: "",
    supports_transparency: false,
    output_formats: [],
    default_output_format: null,
  },
  {
    id: "qwen-image-3.0",
    display_name: "Qwen Image 3.0",
    active: true,
    min_tier: "origin",
    supports_image: true,
    max_reference_images: 3,
    min_images: 1,
    max_images: 4,
    ratios: RATIOS_QWEN,
    default_ratio: "1:1",
    resolutions: ["1K", "2K"],
    default_resolution: "2K",
    resolution_size_map: QWEN_RESOLUTION_SIZE_MAP,
    qualities: [],
    default_quality: "",
    supports_transparency: false,
    output_formats: [],
    default_output_format: null,
  },
  {
    id: "minimax-h3-image",
    display_name: "MiniMax H3 Image",
    active: true,
    min_tier: "origin",
    supports_image: true,
    max_reference_images: 16,
    min_images: 1,
    max_images: 10,
    ratios: RATIOS_MINIMAX,
    default_ratio: "auto",
    resolutions: ["1K", "2K", "4K"],
    default_resolution: "4K",
    qualities: [],
    default_quality: "",
    supports_transparency: false,
    output_formats: [],
    default_output_format: null,
  },
  {
    id: "minimax-h3-image-highspeed",
    display_name: "MiniMax H3 Image Highspeed",
    active: true,
    min_tier: "origin",
    supports_image: true,
    max_reference_images: 16,
    min_images: 1,
    max_images: 10,
    ratios: RATIOS_MINIMAX,
    default_ratio: "auto",
    resolutions: ["1K", "2K", "4K"],
    default_resolution: "4K",
    qualities: [],
    default_quality: "",
    supports_transparency: false,
    output_formats: [],
    default_output_format: null,
  },
  {
    id: "midjourney",
    display_name: "Midjourney",
    active: true,
    min_tier: "pro",
    supports_image: true,
    max_reference_images: 20,
    min_images: 4,
    max_images: 4,
    ratios: ["1:1", "2:3", "3:2", "4:5", "5:4", "9:16", "16:9", "21:9"],
    default_ratio: "1:1",
    resolutions: ["1k", "2k"],
    default_resolution: "1k",
    qualities: [],
    default_quality: "",
    supports_transparency: false,
    output_formats: [],
    default_output_format: null,
    mj_versions: ["v7", "v8.1", "v8.2"],
    default_mj_version: "v7",
    mj_speed_modes: ["fast", "turbo"],
    default_mj_speed: "fast",
  },
  {
    id: "flux2.0pro",
    display_name: "Flux 2.0 Pro",
    active: false,
    min_tier: "origin",
    supports_image: true,
    max_reference_images: 8,
    min_images: 1,
    max_images: 4,
    ratios: RATIOS_BANANA,
    default_ratio: "1:1",
    resolutions: ["1K", "2K", "4K"],
    default_resolution: "1K",
    resolution_size_map: FLUX_RESOLUTION_SIZE_MAP,
    supports_custom_size: true,
    qualities: [],
    default_quality: "",
    supports_transparency: false,
    output_formats: [],
    default_output_format: null,
  },
  {
    id: "grok-image1.0",
    display_name: "Grok Image 1.0",
    active: false,
    min_tier: "origin",
    supports_image: false,
    max_reference_images: 0,
    min_images: 1,
    max_images: 4,
    ratios: ["1:1", "3:4", "4:3", "9:16", "16:9", "2:3", "3:2", "1:2", "2:1"],
    default_ratio: "4:3",
    resolutions: ["1K", "2K"],
    default_resolution: "1K",
    qualities: [],
    default_quality: "",
    supports_transparency: false,
    output_formats: [],
    default_output_format: null,
  },
];

export const IMAGE_MODELS_BY_ID = Object.fromEntries(IMAGE_MODELS.map((m) => [m.id, m]));
export const SUPPORTED_IMAGE_MODEL_IDS = IMAGE_MODELS.map((m) => m.id);
export const ACTIVE_IMAGE_MODEL_IDS = IMAGE_MODELS.filter((m) => m.active !== false).map((m) => m.id);

export function normalizeImageModelId(modelId) {
  if (typeof modelId !== "string") return modelId;
  const trimmed = modelId.trim();
  if (!trimmed) return "";
  if (IMAGE_MODELS_BY_ID[trimmed]) return trimmed;
  const lower = trimmed.toLowerCase();
  if (IMAGE_MODEL_ALIASES[trimmed]) return IMAGE_MODEL_ALIASES[trimmed];
  if (IMAGE_MODEL_ALIASES[lower]) return IMAGE_MODEL_ALIASES[lower];
  const ci = IMAGE_MODELS.find((m) => m.id.toLowerCase() === lower);
  return ci ? ci.id : trimmed;
}

export function findImageModel(modelId) {
  if (typeof modelId !== "string" || !modelId.trim()) return null;
  const normalized = normalizeImageModelId(modelId);
  return IMAGE_MODELS_BY_ID[normalized] ?? null;
}

function matchCaseInsensitive(options, rawValue) {
  if (!Array.isArray(options) || options.length === 0) return null;
  const s = String(rawValue).trim();
  if (options.includes(s)) return s;
  const lower = s.toLowerCase();
  return options.find((opt) => String(opt).toLowerCase() === lower) ?? null;
}

function cleanStringList(value, fieldName) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) {
    throw new Error(`Invalid '${fieldName}': expected an array of strings.`);
  }
  const out = [];
  for (const item of value) {
    if (typeof item !== "string" || !item.trim()) {
      throw new Error(`Invalid '${fieldName}': every entry must be a non-empty string.`);
    }
    out.push(item.trim());
  }
  return out;
}

export function resolveImageDimensions(schema, { ratio, resolution, width, height } = {}) {
  const wNum = width !== undefined && width !== null && width !== "" ? Number(width) : NaN;
  const hNum = height !== undefined && height !== null && height !== "" ? Number(height) : NaN;
  if (Number.isInteger(wNum) && wNum > 0 && Number.isInteger(hNum) && hNum > 0) {
    return { width: wNum, height: hNum };
  }
  const effectiveRatio = ratio && ratio !== "auto" ? ratio : schema?.default_ratio && schema.default_ratio !== "auto" ? schema.default_ratio : "1:1";
  const resMap = schema?.resolution_size_map;
  if (resMap && resMap[effectiveRatio]) {
    const byRatio = resMap[effectiveRatio];
    const matchedKey = resolution ? matchCaseInsensitive(Object.keys(byRatio), resolution) : null;
    const hit = (matchedKey && byRatio[matchedKey]) || (schema.default_resolution && byRatio[schema.default_resolution]) || Object.values(byRatio)[0];
    if (hit && hit.width && hit.height) {
      return { width: hit.width, height: hit.height };
    }
  }
  return IMAGE_RATIO_DIMENSIONS[effectiveRatio] ?? { width: 1024, height: 1024 };
}

export function resolveAndValidateImageParams(args = {}, { requirePrompt = true } = {}) {
  if (!args || typeof args !== "object") {
    throw new Error("Arguments must be an object.");
  }

  const prompt = typeof args.prompt === "string" ? args.prompt.trim() : "";
  if (requirePrompt && !prompt) {
    throw new Error("Invalid 'prompt': a non-empty string prompt is required.");
  }

  const rawModel =
    args.model === undefined || args.model === null || String(args.model).trim() === ""
      ? DEFAULT_IMAGE_MODEL
      : String(args.model).trim();
  const modelId = normalizeImageModelId(rawModel);
  const schema = IMAGE_MODELS_BY_ID[modelId];
  if (!schema) {
    throw new Error(
      `Invalid image 'model' "${rawModel}". Allowed image models: ${SUPPORTED_IMAGE_MODEL_IDS.join(", ")}.`,
    );
  }

  // Reference images
  const refImages = cleanStringList(args.reference_images, "reference_images");
  if (refImages.length > 0 && (!schema.supports_image || (schema.max_reference_images ?? 0) === 0)) {
    throw new Error(
      `Model "${modelId}" does not support 'reference_images' (text-to-image only).`,
    );
  }
  if (schema.max_reference_images !== undefined && refImages.length > schema.max_reference_images) {
    throw new Error(
      `Invalid 'reference_images' count (${refImages.length}) for model "${modelId}". Maximum allowed: ${schema.max_reference_images}.`,
    );
  }

  // Optional mask
  const mask =
    typeof args.mask === "string" && args.mask.trim() ? args.mask.trim() : undefined;

  // Ratio / aspect_ratio
  const rawRatioInput = args.ratio ?? args.aspect_ratio;
  let ratio;
  if (rawRatioInput === undefined || rawRatioInput === null || String(rawRatioInput).trim() === "") {
    ratio = schema.default_ratio || "1:1";
  } else {
    let rawRatio = String(rawRatioInput).trim();
    if (rawRatio.toLowerCase() === "adaptive") rawRatio = "auto";
    const matched = matchCaseInsensitive(schema.ratios, rawRatio);
    if (!matched) {
      throw new Error(
        `Invalid 'ratio' ("${rawRatioInput}") for model "${modelId}". Allowed values: ${schema.ratios.join(", ")}.`,
      );
    }
    ratio = matched;
  }

  // Resolution (image_resolution)
  const rawResInput = args.image_resolution ?? args.resolution;
  let imageResolution;
  if (Array.isArray(schema.resolutions) && schema.resolutions.length > 0) {
    if (rawResInput === undefined || rawResInput === null || String(rawResInput).trim() === "") {
      imageResolution = schema.default_resolution || schema.resolutions[0];
    } else {
      const matched = matchCaseInsensitive(schema.resolutions, rawResInput);
      if (!matched) {
        throw new Error(
          `Invalid 'resolution' ("${rawResInput}") for model "${modelId}". Allowed values: ${schema.resolutions.join(", ")}.`,
        );
      }
      imageResolution = matched;
    }
  } else if (rawResInput !== undefined && rawResInput !== null && String(rawResInput).trim() !== "") {
    throw new Error(`Model "${modelId}" does not accept 'resolution'.`);
  }

  // Quality (image_quality, used by gpt-image-2*)
  const rawQualityInput = args.image_quality ?? args.quality;
  let imageQuality;
  if (Array.isArray(schema.qualities) && schema.qualities.length > 0) {
    if (rawQualityInput === undefined || rawQualityInput === null || String(rawQualityInput).trim() === "") {
      imageQuality = schema.default_quality || schema.qualities[0];
    } else {
      const matched = matchCaseInsensitive(schema.qualities, rawQualityInput);
      if (!matched) {
        throw new Error(
          `Invalid 'quality' ("${rawQualityInput}") for model "${modelId}". Allowed values: ${schema.qualities.join(", ")}.`,
        );
      }
      imageQuality = matched;
    }
  } else if (rawQualityInput !== undefined && rawQualityInput !== null && String(rawQualityInput).trim() !== "") {
    throw new Error(`Model "${modelId}" does not support 'quality' / 'image_quality'.`);
  }

  // Output format
  const rawFormatInput = args.output_format;
  let outputFormat;
  if (Array.isArray(schema.output_formats) && schema.output_formats.length > 0) {
    if (rawFormatInput === undefined || rawFormatInput === null || String(rawFormatInput).trim() === "") {
      outputFormat = schema.default_output_format || schema.output_formats[0];
    } else {
      const normalizedFmt = String(rawFormatInput).trim().toLowerCase() === "jpg" ? "jpeg" : String(rawFormatInput).trim().toLowerCase();
      const matched = matchCaseInsensitive(schema.output_formats, normalizedFmt);
      if (!matched) {
        throw new Error(
          `Invalid 'output_format' ("${rawFormatInput}") for model "${modelId}". Allowed values: ${schema.output_formats.join(", ")}.`,
        );
      }
      outputFormat = matched;
    }
  }

  // Transparency
  let transparentBackground;
  if (args.transparent_background !== undefined && args.transparent_background !== null) {
    if (!schema.supports_transparency && Boolean(args.transparent_background)) {
      throw new Error(`Model "${modelId}" does not support 'transparent_background'.`);
    }
    transparentBackground = Boolean(args.transparent_background);
  }

  // Number of images (num_images / n / count)
  const rawNumInput = args.num_images ?? args.count ?? args.n;
  const minImages = schema.min_images ?? 1;
  const maxImages = schema.max_images ?? 4;
  let numImages;
  if (rawNumInput === undefined || rawNumInput === null || rawNumInput === "") {
    numImages = minImages;
  } else {
    const parsed = Number(rawNumInput);
    if (!Number.isInteger(parsed) || parsed < 1) {
      throw new Error(`Invalid 'num_images' (${rawNumInput}): must be a positive integer.`);
    }
    if (outputFormat === "gif" && parsed !== 1) {
      throw new Error(`Invalid 'num_images' (${parsed}): GIF output only supports num_images=1.`);
    }
    if (parsed < minImages || parsed > maxImages) {
      throw new Error(
        `Invalid 'num_images' (${parsed}) for model "${modelId}". Allowed range: ${minImages}..${maxImages}.`,
      );
    }
    numImages = parsed;
  }

  // Midjourney version & speed
  let mjVersion;
  let mjSpeed;
  if (modelId === "midjourney") {
    const rawVer = args.mj_version;
    if (rawVer === undefined || rawVer === null || String(rawVer).trim() === "") {
      mjVersion = schema.default_mj_version || "v7";
    } else {
      const matched = matchCaseInsensitive(schema.mj_versions, rawVer);
      if (!matched) {
        throw new Error(
          `Invalid 'mj_version' ("${rawVer}") for midjourney. Allowed values: ${schema.mj_versions.join(", ")}.`,
        );
      }
      mjVersion = matched;
    }

    const rawSpeed = args.mj_speed;
    if (rawSpeed === undefined || rawSpeed === null || String(rawSpeed).trim() === "") {
      mjSpeed = schema.default_mj_speed || "fast";
    } else {
      const matched = matchCaseInsensitive(schema.mj_speed_modes, rawSpeed);
      if (!matched) {
        throw new Error(
          `Invalid 'mj_speed' ("${rawSpeed}") for midjourney. Allowed values: ${schema.mj_speed_modes.join(", ")}.`,
        );
      }
      mjSpeed = matched;
    }
  }

  // Dimensions (width, height)
  const dims = resolveImageDimensions(schema, {
    ratio,
    resolution: imageResolution,
    width: args.width,
    height: args.height,
  });

  // Compute estimate_quality string matching UPdream CanvasPage credit estimation logic
  let estimateQuality;
  if (modelId === "midjourney") {
    estimateQuality = `${imageResolution || "1k"}/${mjSpeed || "fast"}`;
  } else if (imageResolution && imageQuality) {
    estimateQuality = `${imageResolution}/${imageQuality}`;
  } else {
    estimateQuality = imageResolution || imageQuality || "1K";
  }

  return {
    model: modelId,
    model_name: modelId,
    schema,
    prompt,
    ratio,
    width: dims.width,
    height: dims.height,
    num_images: numImages,
    image_resolution: imageResolution,
    image_quality: imageQuality,
    output_format: outputFormat,
    transparent_background: transparentBackground,
    reference_images: refImages.length > 0 ? refImages : undefined,
    mask,
    mj_version: mjVersion,
    mj_speed: mjSpeed,
    mj_negative_prompt:
      typeof args.mj_negative_prompt === "string" && args.mj_negative_prompt.trim()
        ? args.mj_negative_prompt.trim()
        : undefined,
    mj_seed:
      args.mj_seed !== undefined && args.mj_seed !== null && args.mj_seed !== ""
        ? Number(args.mj_seed)
        : undefined,
    estimate_quality: estimateQuality,
  };
}
