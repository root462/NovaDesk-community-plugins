// Transport for the migrated PC endpoint: cookie auth only (never
// Authorization), `node` UA, and the billing query parameters on every call.

import {
  BASE,
  HOST,
  LLM_QUERY,
  NODE_UA,
  QUOTA_PATH,
  SERVICE_TOKEN_TTL_MS,
} from "./config.mjs";

export function cookieHeader(session) {
  const parts = [];
  if (session.cUserId) parts.push(`cUserId=${session.cUserId}`);
  if (session.userId) parts.push(`userId=${session.userId}`);
  parts.push(`serviceToken=${session.serviceToken}`);
  return parts.join("; ");
}

export function upstreamHeaders(session) {
  return {
    "user-agent": NODE_UA,
    accept: "*/*",
    "accept-language": "*",
    "sec-fetch-mode": "cors",
    "accept-encoding": "gzip",
    cookie: cookieHeader(session),
  };
}

export function withLLMQuery(url) {
  const u = new URL(url);
  for (const [k, v] of Object.entries(LLM_QUERY)) {
    if (!u.searchParams.has(k)) u.searchParams.set(k, v);
  }
  return u.href;
}

export const stale = (session, now = Date.now()) =>
  !session?.serviceToken ||
  now - Number(session.refreshedAt || 0) > SERVICE_TOKEN_TTL_MS;

export function postJSON(session, path, body, signal) {
  return fetch(withLLMQuery(`${HOST}${path}`), {
    method: "POST",
    headers: {
      ...upstreamHeaders(session),
      "content-type": "application/json",
    },
    body,
    signal,
  });
}

export async function fetchQuota(session, signal) {
  const res = await fetch(`${HOST}${QUOTA_PATH}`, {
    headers: upstreamHeaders(session),
    signal,
  });
  const text = await res.text();
  if (!res.ok) {
    const error = new Error(`quota endpoint answered ${res.status}`);
    error.status = res.status;
    throw error;
  }
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    throw new Error(
      `quota endpoint returned unreadable body: ${text.slice(0, 200)}`,
    );
  }
  if (Number(body?.code ?? -1) !== 0)
    throw new Error(`quota endpoint returned code ${body?.code}`);
  if (!body.data) throw new Error("quota endpoint returned no data");
  return body.data;
}

export { BASE };
