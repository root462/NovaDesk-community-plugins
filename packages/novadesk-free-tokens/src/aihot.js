import { parseFreeTokensMarkdown } from "./freeTokensMd.js";

// 站点改版：网页私有端点 /free-tokens.data 现对程序请求一律 403（use_open_interfaces），
// llms.txt 与 /api/v1/agent 指向的机器可读入口是 /free-tokens.md；
// 且 UA 含 novadesk-free-tokens 会被站点级 567 拦截，故 UA 只声明宿主本身。
const URL = "https://aihot.news/free-tokens.md";
const UA = "novadesk/0.1 (+local-desktop-plugin)";
const TIMEOUT_MS = 15000;

function errorDetail(body) {
  try {
    const j = JSON.parse(body);
    return [j.error, j.message].filter(Boolean).join("：");
  } catch { return ""; }
}

async function httpError(res) {
  const head = `AIHOT ${res.status}${res.statusText ? " " + res.statusText : ""}`;
  let body = "";
  if (typeof res.text === "function") {
    try { const t = await res.text(); body = typeof t === "string" ? t.slice(0, 400) : ""; } catch { body = ""; }
  }
  const detail = body ? errorDetail(body) : "";
  return new Error(detail ? `${head}：${detail}` : body ? `${head}：${body}` : head);
}

// fetchImpl 可注入，方便离线单测
export async function fetchFreeTokens(fetchImpl) {
  const f = fetchImpl || globalThis.fetch;
  const signal = (typeof AbortSignal !== "undefined" && AbortSignal.timeout) ? AbortSignal.timeout(TIMEOUT_MS) : undefined;
  let res;
  try {
    res = await f(URL, {
      signal,
      headers: {
        "User-Agent": UA,
        "Accept": "text/markdown",
        "Accept-Encoding": "gzip, br",
      },
    });
  } catch (e) {
    if (e && (e.name === "TimeoutError" || e.name === "AbortError")) throw new Error(`AIHOT 请求超时（${TIMEOUT_MS / 1000}s）：${e.message}`, { cause: e });
    throw e;
  }
  if (!res.ok) throw await httpError(res);
  return parseFreeTokensMarkdown(await res.text());
}
