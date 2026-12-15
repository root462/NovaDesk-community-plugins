// Static image model schemas, ratio enum mappings, live model normalization,
// and parameter validation for XiaoYunQue (小云雀 / Pippit CN, scene: "web_image_agent").
// Derived from live POST /api/biz/v1/skill/get_available_model_list (scene="web_image_agent")
// and official Pippit CLI (pippit-dev/cli internal/common/ratio.go & internal/generate_image).

export const DEFAULT_IMAGE_MODEL = "seedream_5.0_flash";
export const DEFAULT_IMAGE_SCENE = "web_image_agent";
export const DEFAULT_IMAGE_AGENT = "pippit_nest_agent";

export const DEFAULT_IMAGE_ACCEPTED_FORMATS = ["jpg", "jpeg", "png", "webp", "bmp", "gif"];
export const DEFAULT_IMAGE_MAX_BYTES = 18 * 1024 * 1024; // 18 MB (server max_image_size=18000000)

// Exact capcut_business_common.Ratio integer enum from pippit-dev/cli/internal/common/ratio.go
export const IMAGE_RATIO_CODE_MAP = {
  0: "adaptive",
  2: "16:9",
  3: "9:16",
  4: "4:3",
  5: "3:4",
  6: "1:1",
  7: "2:1",
  8: "2.35:1",
  9: "1.85:1",
  10: "1.125:2.436",
  11: "3:2",
  12: "2:3",
  13: "21:9",
};

export const IMAGE_RATIO_LABEL_TO_CODE = {
  adaptive: 0,
  auto: 0,
  "16:9": 2,
  "9:16": 3,
  "4:3": 4,
  "3:4": 5,
  "1:1": 6,
  "2:1": 7,
  "2.35:1": 8,
  "1.85:1": 9,
  "1.125:2.436": 10,
  "3:2": 11,
  "2:3": 12,
  "21:9": 13,
};

export function mapImageRatioCodes(codes) {
  if (!Array.isArray(codes)) return [];
  const out = [];
  for (const code of codes) {
    const num = Number(code);
    if (Number.isInteger(num) && IMAGE_RATIO_CODE_MAP[num]) {
      const label = IMAGE_RATIO_CODE_MAP[num];
      if (!out.includes(label)) out.push(label);
    } else if (typeof code === "string" && code.trim()) {
      const s = code.trim().toLowerCase() === "auto" ? "adaptive" : code.trim();
      if (!out.includes(s)) out.push(s);
    }
  }
  return out;
}

export function resolveImageRatioInput(rawRatio) {
  if (rawRatio === undefined || rawRatio === null || String(rawRatio).trim() === "") {
    return { code: undefined, label: undefined };
  }
  const str = String(rawRatio).trim();
  if (/^\d+$/.test(str)) {
    const code = Number(str);
    if (IMAGE_RATIO_CODE_MAP[code] !== undefined) {
      return { code, label: IMAGE_RATIO_CODE_MAP[code] };
    }
    return { code: null, label: null };
  }
  const lower = str.toLowerCase();
  if (IMAGE_RATIO_LABEL_TO_CODE[lower] !== undefined) {
    const code = IMAGE_RATIO_LABEL_TO_CODE[lower];
    return { code, label: IMAGE_RATIO_CODE_MAP[code] };
  }
  return { code: null, label: null };
}

const STANDARD_6_RATIO_CODES = [2, 3, 4, 5, 6, 13];
const STANDARD_7_RATIO_CODES = [0, 2, 13, 3, 4, 5, 6];
const SEEDREAM_5_RATIO_CODES = [0, 2, 3, 4, 5];
const SEEDREAM_4_RATIO_CODES = [2, 3, 4, 5];

// Complete static table of all 18 live image models from scene="web_image_agent"
export const STATIC_IMAGE_MODELS = [
  {
    key: "gpt_image_2_5_sunburst",
    name: "智能图片V2.5 Pro",
    description: "精准生成与编辑，image 2.5水准",
    supported_ratio_codes: STANDARD_6_RATIO_CODES,
    ratios: mapImageRatioCodes(STANDARD_6_RATIO_CODES),
    default_ratio_code: 2,
    default_ratio: "16:9",
    resolutions: ["1K", "2K", "4K"],
    default_resolution: "1K",
    efforts: ["low", "medium", "high", "xhigh", "max"],
    default_effort: "low",
    image_total_limit: 16,
    max_image_bytes: DEFAULT_IMAGE_MAX_BYTES,
    accepted_image_formats: DEFAULT_IMAGE_ACCEPTED_FORMATS,
  },
  {
    key: "gpt_image_2_5_flare",
    name: "智能图片V2.5 Fast",
    description: "高速高质量图片生成，image 2.5水准",
    supported_ratio_codes: STANDARD_6_RATIO_CODES,
    ratios: mapImageRatioCodes(STANDARD_6_RATIO_CODES),
    default_ratio_code: 2,
    default_ratio: "16:9",
    resolutions: ["1K", "2K", "4K"],
    default_resolution: "1K",
    efforts: ["low", "medium", "high", "xhigh", "max"],
    default_effort: "low",
    image_total_limit: 16,
    max_image_bytes: DEFAULT_IMAGE_MAX_BYTES,
    accepted_image_formats: DEFAULT_IMAGE_ACCEPTED_FORMATS,
  },
  {
    key: "gpt_image_2",
    name: "智能图片V2",
    description: "高质量生成与编辑，image 2水准",
    supported_ratio_codes: STANDARD_6_RATIO_CODES,
    ratios: mapImageRatioCodes(STANDARD_6_RATIO_CODES),
    default_ratio_code: 2,
    default_ratio: "16:9",
    resolutions: ["1K", "2K", "4K"],
    default_resolution: "1K",
    efforts: ["low", "medium", "high"],
    default_effort: "low",
    image_total_limit: 9,
    max_image_bytes: DEFAULT_IMAGE_MAX_BYTES,
    accepted_image_formats: DEFAULT_IMAGE_ACCEPTED_FORMATS,
  },
  {
    key: "NanoPro",
    name: "旗舰生图模型 V2-Pro",
    description: "擅长图片编辑，还原复杂场景",
    supported_ratio_codes: [],
    ratios: [],
    default_ratio_code: null,
    default_ratio: null,
    resolutions: ["1K", "2K", "4K"],
    default_resolution: "2K",
    efforts: [],
    default_effort: null,
    image_total_limit: 10,
    max_image_bytes: DEFAULT_IMAGE_MAX_BYTES,
    accepted_image_formats: DEFAULT_IMAGE_ACCEPTED_FORMATS,
  },
  {
    key: "nova2_1",
    name: "旗舰生图模型 V2.1-Flash",
    description: "专业级可控编辑，主体更一致，文字更清晰",
    supported_ratio_codes: [],
    ratios: [],
    default_ratio_code: null,
    default_ratio: null,
    resolutions: ["1K", "2K", "4K"],
    default_resolution: "2K",
    efforts: [],
    default_effort: null,
    image_total_limit: 10,
    max_image_bytes: DEFAULT_IMAGE_MAX_BYTES,
    accepted_image_formats: DEFAULT_IMAGE_ACCEPTED_FORMATS,
  },
  {
    key: "Nano2",
    name: "旗舰生图模型 V2-Flash",
    description: "精准指令推理，速度更快",
    supported_ratio_codes: [],
    ratios: [],
    default_ratio_code: null,
    default_ratio: null,
    resolutions: ["1K", "2K", "4K"],
    default_resolution: "2K",
    efforts: [],
    default_effort: null,
    image_total_limit: 10,
    max_image_bytes: DEFAULT_IMAGE_MAX_BYTES,
    accepted_image_formats: DEFAULT_IMAGE_ACCEPTED_FORMATS,
  },
  {
    key: "ali_midjourney_8_2",
    name: "图片美学模型 V8.2",
    description: "专注美学创作，生成高美感、艺术感图片",
    supported_ratio_codes: STANDARD_6_RATIO_CODES,
    ratios: mapImageRatioCodes(STANDARD_6_RATIO_CODES),
    default_ratio_code: 2,
    default_ratio: "16:9",
    resolutions: ["1K", "2K"],
    default_resolution: "1K",
    efforts: [],
    default_effort: null,
    image_total_limit: null,
    max_image_bytes: DEFAULT_IMAGE_MAX_BYTES,
    accepted_image_formats: DEFAULT_IMAGE_ACCEPTED_FORMATS,
  },
  {
    key: "seedream_5.5",
    name: "Seedream 5.5",
    description: "真实感与多轮编辑一致性提升，支持原生透明背景",
    supported_ratio_codes: STANDARD_7_RATIO_CODES,
    ratios: mapImageRatioCodes(STANDARD_7_RATIO_CODES),
    default_ratio_code: 2,
    default_ratio: "16:9",
    resolutions: ["1.5K", "2K", "3K"],
    default_resolution: "1.5K",
    efforts: [],
    default_effort: null,
    image_total_limit: 10,
    max_image_bytes: DEFAULT_IMAGE_MAX_BYTES,
    accepted_image_formats: DEFAULT_IMAGE_ACCEPTED_FORMATS,
  },
  {
    key: "seedream_5.0_pro",
    name: "Seedream 5.0 Pro",
    description: "商业设计、影视、高密度图文等场景效果全面提升",
    supported_ratio_codes: STANDARD_7_RATIO_CODES,
    ratios: mapImageRatioCodes(STANDARD_7_RATIO_CODES),
    default_ratio_code: 2,
    default_ratio: "16:9",
    resolutions: ["1K", "1.5K", "2K", "4K"],
    default_resolution: "1K",
    efforts: [],
    default_effort: null,
    image_total_limit: 10,
    max_image_bytes: DEFAULT_IMAGE_MAX_BYTES,
    accepted_image_formats: DEFAULT_IMAGE_ACCEPTED_FORMATS,
  },
  {
    key: "seedream_5.0_flash",
    name: "Seedream 5.0 Flash",
    description: "轻量化版 Seedream 5.0 Pro，更快更便宜",
    supported_ratio_codes: STANDARD_7_RATIO_CODES,
    ratios: mapImageRatioCodes(STANDARD_7_RATIO_CODES),
    default_ratio_code: 0,
    default_ratio: "adaptive",
    resolutions: ["1.5K", "2K"],
    default_resolution: "2K",
    efforts: [],
    default_effort: null,
    image_total_limit: 10,
    max_image_bytes: DEFAULT_IMAGE_MAX_BYTES,
    accepted_image_formats: DEFAULT_IMAGE_ACCEPTED_FORMATS,
  },
  {
    key: "seedream_5.0",
    name: "Seedream 5.0 Lite",
    description: "指令响应更精准，生成效果更智能",
    supported_ratio_codes: SEEDREAM_5_RATIO_CODES,
    ratios: mapImageRatioCodes(SEEDREAM_5_RATIO_CODES),
    default_ratio_code: 2,
    default_ratio: "16:9",
    resolutions: ["2K"],
    default_resolution: "2K",
    efforts: [],
    default_effort: null,
    image_total_limit: null,
    max_image_bytes: DEFAULT_IMAGE_MAX_BYTES,
    accepted_image_formats: DEFAULT_IMAGE_ACCEPTED_FORMATS,
  },
  {
    key: "seedream_4.3",
    name: "Seedream 4.0 美感版",
    description: "图像画质美感提升",
    supported_ratio_codes: SEEDREAM_4_RATIO_CODES,
    ratios: mapImageRatioCodes(SEEDREAM_4_RATIO_CODES),
    default_ratio_code: 2,
    default_ratio: "16:9",
    resolutions: ["2K", "4K"],
    default_resolution: "2K",
    efforts: [],
    default_effort: null,
    image_total_limit: null,
    max_image_bytes: DEFAULT_IMAGE_MAX_BYTES,
    accepted_image_formats: DEFAULT_IMAGE_ACCEPTED_FORMATS,
  },
  {
    key: "seedream_4.5",
    name: "Seedream 4.5",
    description: "强化一致性、风格与图文响应",
    supported_ratio_codes: SEEDREAM_5_RATIO_CODES,
    ratios: mapImageRatioCodes(SEEDREAM_5_RATIO_CODES),
    default_ratio_code: 2,
    default_ratio: "16:9",
    resolutions: ["2K", "4K"],
    default_resolution: "2K",
    efforts: [],
    default_effort: null,
    image_total_limit: null,
    max_image_bytes: DEFAULT_IMAGE_MAX_BYTES,
    accepted_image_formats: DEFAULT_IMAGE_ACCEPTED_FORMATS,
  },
  {
    key: "qwen_image_3.0_pro",
    name: "Qwen Image 3.0 Pro",
    description: "支持图中图密集信息排版，支持 12 国语言、多种字体原生渲染",
    supported_ratio_codes: STANDARD_6_RATIO_CODES,
    ratios: mapImageRatioCodes(STANDARD_6_RATIO_CODES),
    default_ratio_code: 2,
    default_ratio: "16:9",
    resolutions: ["1K", "2K"],
    default_resolution: "1K",
    efforts: [],
    default_effort: null,
    image_total_limit: 3,
    max_image_bytes: DEFAULT_IMAGE_MAX_BYTES,
    accepted_image_formats: DEFAULT_IMAGE_ACCEPTED_FORMATS,
  },
  {
    key: "qwen_image_3.0",
    name: "Qwen Image 3.0",
    description: "文字渲染稳定，成本更优，海报、网页、界面等任务可批量生成",
    supported_ratio_codes: STANDARD_6_RATIO_CODES,
    ratios: mapImageRatioCodes(STANDARD_6_RATIO_CODES),
    default_ratio_code: 2,
    default_ratio: "16:9",
    resolutions: ["1K", "2K"],
    default_resolution: "1K",
    efforts: [],
    default_effort: null,
    image_total_limit: 3,
    max_image_bytes: DEFAULT_IMAGE_MAX_BYTES,
    accepted_image_formats: DEFAULT_IMAGE_ACCEPTED_FORMATS,
  },
  {
    key: "anydream_2",
    name: "Anycook影视版",
    description: "专为剧情打造，角色逼真，影视质感",
    supported_ratio_codes: STANDARD_6_RATIO_CODES,
    ratios: mapImageRatioCodes(STANDARD_6_RATIO_CODES),
    default_ratio_code: 2,
    default_ratio: "16:9",
    resolutions: ["3K", "4K"],
    default_resolution: "3K",
    efforts: [],
    default_effort: null,
    image_total_limit: null,
    max_image_bytes: DEFAULT_IMAGE_MAX_BYTES,
    accepted_image_formats: DEFAULT_IMAGE_ACCEPTED_FORMATS,
  },
  {
    key: "anycook_1_standard",
    name: "Anycook标准版",
    description: "整合影视化风格与人像编辑能力",
    supported_ratio_codes: [],
    ratios: [],
    default_ratio_code: null,
    default_ratio: null,
    resolutions: ["3K", "4K"],
    default_resolution: "3K",
    efforts: [],
    default_effort: null,
    image_total_limit: null,
    max_image_bytes: DEFAULT_IMAGE_MAX_BYTES,
    accepted_image_formats: DEFAULT_IMAGE_ACCEPTED_FORMATS,
  },
  {
    key: "anycook_1_creative",
    name: "Anycook创意版",
    description: "专注创意风格化，具备「趣味生活感」人格特征与表达能力",
    supported_ratio_codes: [],
    ratios: [],
    default_ratio_code: null,
    default_ratio: null,
    resolutions: [],
    default_resolution: null,
    efforts: [],
    default_effort: null,
    image_total_limit: null,
    max_image_bytes: DEFAULT_IMAGE_MAX_BYTES,
    accepted_image_formats: DEFAULT_IMAGE_ACCEPTED_FORMATS,
  },
];

export const STATIC_IMAGE_MODELS_BY_KEY = Object.fromEntries(STATIC_IMAGE_MODELS.map((m) => [m.key, m]));
export const ALL_IMAGE_MODEL_KEYS = STATIC_IMAGE_MODELS.map((m) => m.key);

export function findStaticImageModel(rawKeyOrName) {
  if (typeof rawKeyOrName !== "string") return null;
  const trimmed = rawKeyOrName.trim();
  if (!trimmed) return null;
  if (STATIC_IMAGE_MODELS_BY_KEY[trimmed]) return STATIC_IMAGE_MODELS_BY_KEY[trimmed];
  const lower = trimmed.toLowerCase();
  for (const m of STATIC_IMAGE_MODELS) {
    if (m.key.toLowerCase() === lower || (m.name && m.name.toLowerCase() === lower)) {
      return m;
    }
  }
  return null;
}

export function normalizeLiveImageModelItem(raw) {
  if (!raw || typeof raw !== "object") return null;
  const key = String(raw.key ?? raw.id ?? "").trim();
  if (!key) return null;

  const supportedRatioCodes = Array.isArray(raw.supported_ratio_list)
    ? raw.supported_ratio_list.map(Number).filter((n) => Number.isInteger(n) && IMAGE_RATIO_CODE_MAP[n])
    : [];
  const ratios = mapImageRatioCodes(supportedRatioCodes);
  const defaultRatioCode =
    raw.default_ratio !== undefined && raw.default_ratio !== null && Number.isInteger(Number(raw.default_ratio))
      ? Number(raw.default_ratio)
      : null;

  const dims = Array.isArray(raw.parameter_config?.dimensions) ? raw.parameter_config.dimensions : [];
  const resDim = dims.find((d) => d && d.key === "resolution");
  const effortDim = dims.find((d) => d && d.key === "effort");

  const resolutions = Array.isArray(resDim?.option_list)
    ? resDim.option_list.filter((o) => !o?.disabled && o?.value).map((o) => String(o.value).trim().toUpperCase())
    : [];
  const defaultResolution =
    (typeof resDim?.default_value === "string" && resDim.default_value.trim().toUpperCase()) ||
    (typeof raw.parameter_config?.default_combination?.resolution === "string" &&
      raw.parameter_config.default_combination.resolution.trim().toUpperCase()) ||
    resolutions[0] ||
    null;

  const efforts = Array.isArray(effortDim?.option_list)
    ? effortDim.option_list.filter((o) => !o?.disabled && o?.value).map((o) => String(o.value).trim().toLowerCase())
    : [];
  const defaultEffort =
    (typeof effortDim?.default_value === "string" && effortDim.default_value.trim().toLowerCase()) ||
    (typeof raw.parameter_config?.default_combination?.effort === "string" &&
      raw.parameter_config.default_combination.effort.trim().toLowerCase()) ||
    efforts[0] ||
    null;

  return {
    key,
    name: String(raw.name ?? raw.abbreviated_name ?? key).trim(),
    description: typeof raw.description === "string" ? raw.description : "",
    disabled: Boolean(raw.disabled),
    supported_ratio_codes: supportedRatioCodes,
    ratios,
    default_ratio_code: defaultRatioCode,
    default_ratio: defaultRatioCode !== null ? IMAGE_RATIO_CODE_MAP[defaultRatioCode] ?? null : null,
    resolutions,
    default_resolution: defaultResolution,
    efforts,
    default_effort: defaultEffort,
    image_total_limit:
      typeof raw.image_total_limit === "number" && Number.isFinite(raw.image_total_limit)
        ? raw.image_total_limit
        : null,
    max_image_bytes:
      typeof raw.max_image_size === "number" && Number.isFinite(raw.max_image_size) && raw.max_image_size > 0
        ? raw.max_image_size
        : DEFAULT_IMAGE_MAX_BYTES,
    accepted_image_formats:
      Array.isArray(raw.image_material_accepted_extensions) && raw.image_material_accepted_extensions.length > 0
        ? raw.image_material_accepted_extensions.map((e) => String(e).toLowerCase())
        : DEFAULT_IMAGE_ACCEPTED_FORMATS,
  };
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

export function resolveAndValidateImageParams(
  args = {},
  { defaultModel = DEFAULT_IMAGE_MODEL, requirePrompt = true, liveModelItem = null } = {}
) {
  if (!args || typeof args !== "object") {
    throw new Error("Arguments must be an object.");
  }

  const prompt = typeof args.prompt === "string" ? args.prompt.trim() : "";
  if (requirePrompt && !prompt) {
    throw new Error("Invalid 'prompt': a non-empty string prompt is required.");
  }

  const rawModel =
    args.model === undefined || args.model === null || String(args.model).trim() === ""
      ? defaultModel
      : String(args.model).trim();

  let schema = findStaticImageModel(rawModel);
  let warning;
  if (!schema && liveModelItem) {
    schema = normalizeLiveImageModelItem(liveModelItem);
    if (schema) {
      warning = `Image model "${schema.key}" is not in the built-in static schema table; validated against live server capabilities.`;
    }
  }
  if (!schema) {
    throw new Error(
      `Invalid image 'model' "${rawModel}". Allowed image models: ${ALL_IMAGE_MODEL_KEYS.join(", ")}.`
    );
  }

  // Reference images
  const refImages = cleanStringList(args.reference_images, "reference_images");
  if (schema.image_total_limit !== null && schema.image_total_limit !== undefined && refImages.length > schema.image_total_limit) {
    throw new Error(
      `Invalid 'reference_images' count (${refImages.length}) for image model "${schema.key}". Maximum allowed: ${schema.image_total_limit}.`
    );
  }

  // Ratio (accepts string label like "16:9"/"1:1"/"adaptive"/"auto" or integer enum like 2/6/0)
  // Models whose server capability list exposes no supported_ratio_list (e.g. Nano2, NanoPro,
  // nova2_1, anycook_1_standard, anycook_1_creative) reject any ratio param with ret=2.
  const modelSupportsRatio = Array.isArray(schema.supported_ratio_codes) && schema.supported_ratio_codes.length > 0;
  const rawRatioInput = args.ratio ?? args.aspect_ratio;
  const warnings = warning ? [warning] : [];
  let ratioCode;
  let ratioLabel;
  if (!modelSupportsRatio) {
    if (rawRatioInput !== undefined && rawRatioInput !== null && String(rawRatioInput).trim() !== "") {
      warnings.push(
        `Image model "${schema.key}" does not expose selectable ratios on XiaoYunQue; omitted ratio "${rawRatioInput}".`
      );
    }
  } else if (rawRatioInput === undefined || rawRatioInput === null || String(rawRatioInput).trim() === "") {
    if (schema.default_ratio_code !== null && schema.default_ratio_code !== undefined) {
      ratioCode = schema.default_ratio_code;
      ratioLabel = IMAGE_RATIO_CODE_MAP[ratioCode];
    }
  } else {
    const parsed = resolveImageRatioInput(rawRatioInput);
    if (parsed.code === null || parsed.code === undefined) {
      const allowedStr =
        schema.ratios.length > 0 ? schema.ratios.join(", ") : Object.values(IMAGE_RATIO_CODE_MAP).join(", ");
      throw new Error(
        `Invalid 'ratio' ("${rawRatioInput}") for image model "${schema.key}". Allowed values: ${allowedStr}.`
      );
    }
    if (!schema.supported_ratio_codes.includes(parsed.code)) {
      throw new Error(
        `Invalid 'ratio' ("${rawRatioInput}" -> ${parsed.label}) for image model "${schema.key}". Allowed values: ${schema.ratios.join(", ")}.`
      );
    }
    ratioCode = parsed.code;
    ratioLabel = parsed.label;
  }

  // Resolution (uppercase e.g. "1K", "1.5K", "2K", "3K", "4K")
  const modelSupportsResolution =
    (Array.isArray(schema.resolutions) && schema.resolutions.length > 0) || Boolean(schema.default_resolution);
  let resolution;
  if (!modelSupportsResolution) {
    if (args.resolution !== undefined && args.resolution !== null && String(args.resolution).trim() !== "") {
      warnings.push(
        `Image model "${schema.key}" does not expose selectable resolutions on XiaoYunQue; omitted resolution "${args.resolution}".`
      );
    }
  } else if (args.resolution !== undefined && args.resolution !== null && String(args.resolution).trim() !== "") {
    const upper = String(args.resolution).trim().toUpperCase();
    if (Array.isArray(schema.resolutions) && schema.resolutions.length > 0 && !schema.resolutions.includes(upper)) {
      throw new Error(
        `Invalid 'resolution' ("${args.resolution}") for image model "${schema.key}". Allowed values: ${schema.resolutions.join(", ")}.`
      );
    }
    resolution = upper;
  } else if (schema.default_resolution) {
    resolution = schema.default_resolution;
  }

  // Effort (image_effort, lowercase e.g. "low", "medium", "high", "xhigh", "max")
  const rawEffort = args.effort ?? args.image_effort ?? args.quality;
  let effort;
  if (Array.isArray(schema.efforts) && schema.efforts.length > 0) {
    if (rawEffort !== undefined && rawEffort !== null && String(rawEffort).trim() !== "") {
      const lower = String(rawEffort).trim().toLowerCase();
      if (!schema.efforts.includes(lower)) {
        throw new Error(
          `Invalid 'effort' ("${rawEffort}") for image model "${schema.key}". Allowed values: ${schema.efforts.join(", ")}.`
        );
      }
      effort = lower;
    } else if (schema.default_effort) {
      effort = schema.default_effort;
    }
  } else if (args.effort !== undefined && args.effort !== null && String(args.effort).trim() !== "") {
    throw new Error(`Image model "${schema.key}" does not support 'effort'.`);
  }

  // Count (generate_image_count)
  const rawCount = args.generate_image_count ?? args.count ?? args.n;
  let generateImageCount;
  if (rawCount !== undefined && rawCount !== null && String(rawCount).trim() !== "") {
    const parsedCount = Number(rawCount);
    if (!Number.isInteger(parsedCount) || parsedCount < 1 || parsedCount > 10) {
      throw new Error(`Invalid 'count' (${rawCount}): must be an integer between 1 and 10.`);
    }
    generateImageCount = parsedCount;
  }

  return {
    model: schema.key,
    schema,
    prompt,
    ratio_code: ratioCode,
    ratio: ratioLabel,
    resolution,
    effort,
    generate_image_count: generateImageCount,
    reference_images: refImages,
    warning: warnings.length > 0 ? warnings.join(" ") : undefined,
  };
}
