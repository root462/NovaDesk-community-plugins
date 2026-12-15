import { MAX_JSON_BYTES } from "./constants.mjs";
import { parseErrorBody } from "./util.mjs";

export class HttpError extends Error {
  constructor({ op, status, body = "", contentType = "", headers = null }) {
    const info = parseErrorBody(body);
    super(
      `${op || "request"} -> HTTP ${status}${info.message ? `: ${info.message}` : ""}`,
    );
    this.name = "HttpError";
    this.op = op;
    this.status = status;
    this.body = body;
    this.contentType = contentType;
    this.code = info.code;
    this.upstream = info;
    this.headers = headers;
  }
}

export function retryAfterMs(headers, now = Date.now()) {
  const raw = headers?.get?.("retry-after");
  if (!raw) return 0;
  const text = String(raw).trim();
  const seconds = Number(text);
  if (Number.isFinite(seconds) && seconds >= 0)
    return Math.round(seconds * 1000);
  const at = Date.parse(text);
  if (Number.isFinite(at)) return Math.max(0, at - now);
  return 0;
}

export async function requestJson(
  url,
  {
    method = "GET",
    headers = {},
    body,
    fetchImpl = globalThis.fetch,
    timeoutMs = 15_000,
    signal,
  } = {},
) {
  const finalHeaders = { Accept: "application/json", ...headers };
  const init = { method, headers: finalHeaders, redirect: "error" };
  if (body !== undefined) {
    init.body = typeof body === "string" ? body : JSON.stringify(body);
    if (!finalHeaders["Content-Type"])
      finalHeaders["Content-Type"] = "application/json";
  }
  init.signal = signal ?? AbortSignal.timeout(timeoutMs);

  const res = await fetchImpl(url, init);
  const text = await res.text();
  const trimmed = text.slice(0, MAX_JSON_BYTES);
  let data = null;
  let parsed = false;
  if (trimmed.trim()) {
    try {
      data = JSON.parse(trimmed);
      parsed = true;
    } catch {
      data = null;
    }
  }
  return {
    ok: res.ok,
    status: res.status,
    headers: res.headers,
    data,
    parsed,
    text: trimmed,
    contentType: res.headers.get("content-type") ?? "",
  };
}
