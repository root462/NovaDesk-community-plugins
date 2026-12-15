import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export const DEFAULT_GATEWAY = "http://127.0.0.1:3425";

export function gatewayCandidates(options = {}) {
  const out = [];
  const add = (value) => {
    if (!value) return;
    const url = String(value).trim().replace(/\/+$/, "");
    if (/^https?:\/\//.test(url) && !out.includes(url)) out.push(url);
  };
  add(options.gateway || process.env.NOVADESK_HEALTH_GATEWAY);
  const address = process.env.NOVADESK_ADDR;
  if (address && /^[\w.-]+:\d+$/.test(address)) add(`http://${address}`);
  add(DEFAULT_GATEWAY);
  return out;
}

let keyCache;
export function callerKey(env = process.env) {
  if (env !== process.env) return env.NOVADESK_API_KEY || env.NOVADESK_GATEWAY_KEY || "";
  if (keyCache !== undefined) return keyCache;
  keyCache = env.NOVADESK_API_KEY || env.NOVADESK_GATEWAY_KEY || "";
  if (keyCache) return keyCache;
  try {
    const root = env.XDG_CONFIG_HOME ? join(env.XDG_CONFIG_HOME, "novadesk") : join(homedir(), ".config", "novadesk");
    const keys = JSON.parse(readFileSync(join(root, "caller-keys.json"), "utf8"));
    const match = Array.isArray(keys) ? keys.find((item) => item?.secret && item.name) || keys.find((item) => item?.secret) : null;
    if (match?.secret) keyCache = String(match.secret);
  } catch { /* 桌面版通常不需要 key */ }
  return keyCache;
}

export function gatewayHeaders(extra = {}) {
  const headers = { "content-type": "application/json", ...extra };
  const key = callerKey();
  if (key) headers.authorization = `Bearer ${key}`;
  return headers;
}

let picked = { at: 0, url: "" };
export async function resolveGateway(options = {}) {
  if (picked.url && Date.now() - picked.at < 60_000) return picked.url;
  for (const url of gatewayCandidates(options)) {
    try {
      const response = await fetch(`${url}/v1/models`, {
        headers: gatewayHeaders(),
        signal: AbortSignal.timeout(2500),
      });
      if (response.ok) {
        picked = { at: Date.now(), url };
        return url;
      }
    } catch { /* 尝试下一个候选地址 */ }
  }
  return gatewayCandidates(options)[0] || DEFAULT_GATEWAY;
}

export function normalizeModel(model) {
  const id = String(model?.id || "");
  const input = model?.modalities?.input || model?.input_modalities || [];
  return {
    id,
    name: String(model?.display_name || model?.novadesk_label || model?.name || id),
    provider: id.includes("/") ? id.slice(0, id.indexOf("/")) : "",
    owner: String(model?.owned_by || model?.provider_source_id || ""),
    reasoning: Boolean(model?.reasoning),
    context: Number(model?.max_input_tokens || model?.context_length || model?.context_window || 0) || 0,
    output: Number(model?.max_output_tokens || 0) || 0,
    images: Array.isArray(input) && input.includes("image"),
  };
}

export async function listModels(options = {}) {
  const base = await resolveGateway(options);
  const response = await fetch(`${base}/v1/models`, {
    headers: gatewayHeaders(),
    signal: AbortSignal.timeout(5000),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`模型列表请求失败 · HTTP ${response.status} · ${text.slice(0, 200)}`);
  let body;
  try { body = JSON.parse(text); } catch { throw new Error("模型列表不是合法 JSON"); }
  const models = Array.isArray(body?.data) ? body.data : Array.isArray(body) ? body : [];
  return models.map(normalizeModel).filter((model) => model.id);
}

export async function probeModel(model, { timeoutMs = 20_000, signal, gateway } = {}) {
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error("timeout")), timeoutMs);
  const abort = () => controller.abort(signal?.reason || new Error("cancelled"));
  if (signal?.aborted) abort();
  else signal?.addEventListener("abort", abort, { once: true });

  let firstTokenMs = null;
  let text = "";
  try {
    const base = gateway || await resolveGateway();
    const response = await fetch(`${base}/v1/chat/completions`, {
      method: "POST",
      headers: gatewayHeaders(),
      body: JSON.stringify({
        model,
        messages: [{ role: "user", content: "Reply with exactly: OK" }],
        stream: true,
        max_tokens: 8,
        temperature: 0,
      }),
      signal: controller.signal,
    });
    if (!response.ok) {
      const detail = (await response.text()).slice(0, 600);
      const error = new Error(detail || response.statusText || "请求失败");
      error.status = response.status;
      throw error;
    }
    if (!response.body) throw new Error("网关没有返回响应流");

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let done = false;
    const consumeLine = (line) => {
      const clean = line.replace(/\r$/, "");
      if (!clean.startsWith("data:")) return;
      const data = clean.slice(5).trim();
      if (!data) return;
      if (data === "[DONE]") { done = true; return; }
      let chunk;
      try { chunk = JSON.parse(data); } catch { return; }
      if (chunk?.error) throw new Error(chunk.error.message || JSON.stringify(chunk.error));
      const choice = chunk?.choices?.[0];
      const delta = choice?.delta?.content ?? choice?.message?.content ?? choice?.text ?? "";
      const piece = typeof delta === "string" ? delta : Array.isArray(delta) ? delta.map((part) => part?.text || "").join("") : "";
      if (piece) {
        if (firstTokenMs === null) firstTokenMs = Date.now() - started;
        text += piece;
      }
    };

    while (!done) {
      const { value, done: ended } = await reader.read();
      if (ended) break;
      buffer += decoder.decode(value, { stream: true });
      let newline;
      while ((newline = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + 1);
        consumeLine(line);
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) consumeLine(buffer);
    if (!text.trim()) throw new Error("请求已返回，但没有检测到正文 token（可能仅返回思考内容或空响应）");
    return { firstTokenMs: firstTokenMs ?? Date.now() - started, totalMs: Date.now() - started, preview: text.trim().slice(0, 80) };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  }
}
