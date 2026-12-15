const PROVIDER = "google-aistudio";
const API = "https://generativelanguage.googleapis.com/v1beta";

const models = {};

export default async function GoogleAIStudioPlugin() {
  const modelCategories = new Map();
  return {
    async config(config) {
      config.provider ??= {};
      config.provider[PROVIDER] ??= {
        name: "Google AI Studio",
        npm: "@ai-sdk/openai-compatible",
        api: `${API}/openai`,
        models,
      };
    },
    provider: {
      id: PROVIDER,
      async models(provider, { auth } = {}) {
        if (auth?.type !== "api" || !auth.key) return provider.models;
        const discovered = {};
        const categories = new Map();
        const seenTokens = new Set();
        let pageToken;
        do {
          const url = new URL(`${API}/models`);
          url.searchParams.set("pageSize", "100");
          if (pageToken) url.searchParams.set("pageToken", pageToken);
          const response = await fetch(url, { headers: { "x-goog-api-key": auth.key } });
          if (!response.ok) throw new Error(`Google model list returned HTTP ${response.status}`);
          const page = await response.json();
          if (!Array.isArray(page.models)) throw new Error("Google model list has no models array");
          for (const model of page.models) {
            const id = model.name?.replace(/^models\//, "");
            if (!id || !/^[a-zA-Z0-9._-]+$/.test(id)) continue;
            const category = classify(model);
            categories.set(id, category);
            const previous = provider.models?.[id] ?? {};
            discovered[id] = {
              ...previous,
              id,
              name: `[${category}] ${model.displayName || id}`,
              api: { ...(previous.api ?? {}), id, url: `${API}/openai`, npm: "@ai-sdk/openai-compatible" },
              limit: { context: model.inputTokenLimit || previous.limit?.context || 8192, output: model.outputTokenLimit || previous.limit?.output || 1 },
            };
          }
          pageToken = page.nextPageToken;
          if (pageToken && seenTokens.has(pageToken)) throw new Error("Google model list repeated a page token");
          if (pageToken) seenTokens.add(pageToken);
          if (seenTokens.size > 100) throw new Error("Google model list exceeded 100 pages");
        } while (pageToken);
        for (const [id, category] of categories) modelCategories.set(id, category);
        return discovered;
      },
    },
    auth: {
      provider: PROVIDER,
      icon: "https://www.gstatic.com/images/branding/productlogos/ai_studio/v1/web-96dp/logo_ai_studio_color_1x_web_96dp.png",
      methods: [{ type: "api", label: "Google AI Studio API key", placeholder: "Google AI Studio API key" }],
      // NovaDesk's plugin-provider badge reads the usage plan field. Show only
      // the key's masked identifier there; no plan or quota is inferred.
      async usage(getAuth) {
        const auth = await getAuth();
        if (auth?.type !== "api" || typeof auth.key !== "string" || !auth.key) return { windows: [] };
        const masked = auth.key.length > 8 ? `${auth.key.slice(0, 4)}…${auth.key.slice(-4)}` : "••••";
        return { plan: masked, windows: [] };
      },
      async loader(getAuth) {
        const auth = await getAuth();
        if (auth?.type !== "api" || !auth.key) return {};
        return {
          baseURL: `${API}/openai`,
          fetch: (input, init) => handleRequest(input, init, auth.key, modelCategories),
        };
      },
    },
  };
}

function classify(model) {
  const id = model.name?.replace(/^models\//, "").toLowerCase() ?? "";
  const methods = new Set((model.supportedGenerationMethods ?? []).map((method) => method.toLowerCase()));
  if (methods.has("embedcontent") || methods.has("batchembedcontents") || id.includes("embedding")) return "向量";
  if (/(^|[-_.])tts($|[-_.])/.test(id)) return "语音合成";
  if (/^(veo|lyria)/.test(id)) return id.startsWith("veo") ? "视频" : "音乐";
  if (/^imagen/.test(id) || id.includes("nano-banana") || /(^|[-_.])image($|[-_.])/.test(id)) return "图像";
  if (/(^|[-_.])live($|[-_.])/.test(id) || methods.has("bidigeneratecontent")) return "实时音视频";
  if (/(^|[-_.])transcrib(e|er|ing|tion)($|[-_.])/.test(id)) return "语音转录";
  if (methods.has("generatecontent") || methods.has("streamgeneratecontent")) return "对话";
  return "其他";
}

function error(message, status = 400) {
  return Response.json({ error: { message, type: "invalid_request_error" } }, { status });
}

async function handleRequest(input, init, key, modelCategories) {
  const request = new Request(input, init);
  const path = new URL(request.url).pathname.replace(/\/$/, "");
  if (request.method !== "POST") return error("Only POST is supported", 405);
  const route = ["/embeddings", "/audio/speech", "/chat/completions", "/images/generations"].find((suffix) => path.endsWith(suffix));
  if (!route) return error("This API route is not supported by this plugin", 400);
  let body;
  try { body = await request.json(); } catch { return error("Invalid JSON body"); }
  if (!body || typeof body !== "object" || Array.isArray(body)) return error("Expected a JSON object");
  const model = typeof body.model === "string" ? body.model.replace(/^google-aistudio\//, "").replace(/^models\//, "") : "";
  if (!model || !/^[a-zA-Z0-9._-]+$/.test(model)) return error("Invalid model");
  const category = modelCategories.get(model) ?? classify({ name: model });
  if (route === "/chat/completions" && ["向量", "语音合成", "语音转录", "视频", "音乐", "实时音视频"].includes(category)) {
    return error(`${model} is classified as ${category}, and does not support chat completions`);
  }

  if (route !== "/audio/speech") {
    const headers = { "content-type": "application/json", authorization: `Bearer ${key}` };
    return fetch(`${API}/openai${route}`, {
      method: "POST", headers, body: JSON.stringify({ ...body, model }), signal: request.signal,
    });
  }
  return speech(body, model, key, request.signal);
}

async function speech(body, model, key, signal) {
  if (typeof body.input !== "string" || !body.input.trim()) return error("input must be a non-empty string");
  if (body.speed !== undefined && body.speed !== 1) return error("speed is not supported by this adapter");
  if (body.instructions) return error("instructions are not supported by this adapter");
  if (body.stream === true) return error("Streaming speech is not supported by this adapter");
  if (body.stream_format && body.stream_format !== "audio") return error("Only non-streaming audio is supported");
  const format = body.response_format ?? "mp3";
  if (format !== "wav" && format !== "pcm") return error("Set response_format to wav or pcm; other formats are not supported");
  const voices = { alloy: "Kore", echo: "Charon", fable: "Puck", onyx: "Fenrir", nova: "Aoede", shimmer: "Zephyr" };
  const voice = voices[body.voice] ?? body.voice ?? "Kore";
  if (typeof voice !== "string" || !/^[a-zA-Z0-9_-]+$/.test(voice)) return error("Invalid voice");
  const response = await fetch(`${API}/models/${encodeURIComponent(model)}:generateContent`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-goog-api-key": key },
    body: JSON.stringify({
      contents: [{ parts: [{ text: body.input }] }],
      generationConfig: { responseModalities: ["AUDIO"], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } } },
    }),
    signal,
  });
  if (!response.ok) return response;
  const result = await response.json();
  const audio = result.candidates?.flatMap((candidate) => candidate.content?.parts ?? []).find((part) => part.inlineData?.data)?.inlineData;
  if (!audio) return error("Google returned no audio", 502);
  const bytes = Uint8Array.from(atob(audio.data), (char) => char.charCodeAt(0));
  const isWave = bytes.length >= 12 && String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" && String.fromCharCode(...bytes.slice(8, 12)) === "WAVE";
  if (isWave && format === "pcm") return error("Google returned WAV, but raw PCM was requested", 502);
  if (!isWave && !/^audio\/(?:L16|pcm)(?:;|$)/i.test(audio.mimeType ?? "")) return error("Google returned an unsupported audio format", 502);
  const rate = Number(/rate=(\d+)/i.exec(audio.mimeType ?? "")?.[1] ?? 24000);
  const output = format === "wav" && !isWave ? wav(bytes, rate) : bytes;
  return new Response(output, { headers: { "content-type": format === "wav" ? "audio/wav" : "audio/pcm" } });
}

function wav(pcm, rate) {
  const out = new Uint8Array(44 + pcm.length);
  const view = new DataView(out.buffer);
  for (const [offset, text] of [[0, "RIFF"], [8, "WAVE"], [12, "fmt "], [36, "data"]]) {
    for (let i = 0; i < text.length; i++) out[offset + i] = text.charCodeAt(i);
  }
  view.setUint32(4, 36 + pcm.length, true);
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  view.setUint32(40, pcm.length, true);
  out.set(pcm, 44);
  return out;
}
