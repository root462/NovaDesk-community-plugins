const BASE_URL = "https://generativelanguage.googleapis.com/v1beta";

function parseKeys(raw) {
  if (!raw) return [];
  const text = Array.isArray(raw) ? raw.join(" ") : String(raw);
  return text.split(/[,;\s]+/).map((k) => k.trim()).filter((k) => k.length > 0);
}

async function callGrounding(apiKey, model, query, signal, baseUrl = BASE_URL) {
  const url = `${baseUrl}/models/${encodeURIComponent(model)}:generateContent`;
  const body = JSON.stringify({
    contents: [{ role: "user", parts: [{ text: query }] }],
    tools: [{ google_search: {} }],
  });

  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
    body,
    signal,
  });

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    const err = new Error(`Google AI Studio API error: HTTP ${res.status}`);
    err.status = res.status;
    err.body = text;
    throw err;
  }

  return res.json();
}

function extractResults(data, { includeSummary }) {
  const results = [];
  const seenUrls = new Set();
  const chunkIndexToResult = new Map();
  const candidate = data.candidates?.[0];
  const groundingMetadata = candidate?.groundingMetadata;

  if (groundingMetadata?.groundingChunks) {
    for (let i = 0; i < groundingMetadata.groundingChunks.length; i++) {
      const chunk = groundingMetadata.groundingChunks[i];
      const web = chunk.web;
      if (!web) continue;
      const url = web.uri || web.url || "";
      const title = web.title || url;
      if (url && !seenUrls.has(url)) {
        seenUrls.add(url);
        const result = { title, url, text: "" };
        results.push(result);
        chunkIndexToResult.set(i, result);
      }
    }
  }

  if (groundingMetadata?.groundingSupports) {
    for (const support of groundingMetadata.groundingSupports) {
      const segmentText = support.segment?.text || "";
      if (!segmentText) continue;
      for (const idx of support.groundingChunkIndices || []) {
        const result = chunkIndexToResult.get(idx);
        if (result && !result.text.includes(segmentText)) {
          result.text = result.text ? `${result.text}\n${segmentText}` : segmentText;
        }
      }
    }
  }

  for (const result of results) {
    if (!result.text) {
      result.text = result.title;
    }
  }

  if (results.length === 0 && includeSummary) {
    const text = candidate?.content?.parts?.map((p) => p.text || "").filter(Boolean).join(" ");
    if (text) {
      results.push({ title: "Summary", url: "", text: text.slice(0, 500) });
    }
  }

  return results;
}

async function resolveRedirect(url, signal) {
  if (!url || !url.includes("grounding-api-redirect")) return url;
  try {
    const res = await fetch(url, { method: "HEAD", redirect: "manual", signal: AbortSignal.any([signal, AbortSignal.timeout(1200)].filter(Boolean)) });
    const location = res.headers.get("location");
    return location || url;
  } catch {
    return url;
  }
}

async function GeminiSearchPlugin(input = {}, options = {}) {
  const merged = { ...options, ...(input?.options || {}), ...(input?.novadesk?.options || {}) };

  return {
    search: {
      "gemini-grounding": {
        name: "Google Search Grounding (AI Studio)",
        keysURL: "https://aistudio.google.com/apikey",
        keyOptional: false,
        url: false,
        async execute({ query, count, key }, ctx = {}) {
          const keys = parseKeys(key);
          if (keys.length === 0) {
            const err = new Error("No API key provided for Google Search Grounding");
            err.status = 401;
            throw err;
          }

          const model = merged.model || "gemini-3.8-flash";
          const signal = ctx.abort || undefined;
          const maxAttempts = keys.length;
          let lastError = null;

          for (let attempt = 0; attempt < maxAttempts; attempt++) {
            const apiKey = keys[attempt % keys.length];
            try {
              const data = await callGrounding(apiKey, model, query, signal, merged.baseUrl || BASE_URL);
              let results = extractResults(data, { includeSummary: merged.includeSummary !== false });

              if (merged.resolveRedirects) {
                await Promise.all(results.filter((r) => r.url).map(async (r) => {
                  r.url = await resolveRedirect(r.url, signal);
                }));
              }

              if (count && count > 0) {
                results = results.slice(0, count);
              }

              return results;
            } catch (err) {
              lastError = err;
              if (err.status && err.status !== 429 && err.status !== 503) break;
            }
          }

          throw lastError || new Error("All API keys exhausted");
        },
      },
    },
  };
}

export const _internal = Object.freeze({
  parseKeys,
  callGrounding,
  extractResults,
  resolveRedirect,
});

export { GeminiSearchPlugin };
