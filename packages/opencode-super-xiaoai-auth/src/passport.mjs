// Xiaomi Passport. Two legs: password + 2FA on account.xiaomi.com (yields the
// long-lived passToken), then a serviceToken mint for sid=miclaw.

import { createHash, randomBytes } from "node:crypto";

import { Jar } from "./jar.mjs";
import {
  ACCOUNT,
  ANDROID_UA,
  AUTH2_URL,
  PC_UA,
  SID,
  SERVICE_LOGIN_URL,
} from "./config.mjs";

const START = "&&&START&&&";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export const stripPrefix = (s) =>
  String(s ?? "")
    .trimStart()
    .replace(START, "");

export function accountJSON(text) {
  try {
    return JSON.parse(stripPrefix(text));
  } catch {
    return undefined;
  }
}

export const md5Upper = (s) =>
  createHash("md5").update(s, "utf8").digest("hex").toUpperCase();

export const sha1b64 = (s) =>
  createHash("sha1").update(s, "utf8").digest("base64");

// `pc_<32 hex>`; anything stable per install works, it need not be the real
// machine id the desktop client hashes.
export const newDeviceId = () => "pc_" + randomBytes(16).toString("hex");

export const uDevIdFor = (userId, deviceId) =>
  sha1b64(`${userId ?? ""}${deviceId}`);

export function formEncode(s) {
  let out = "";
  for (const b of Buffer.from(String(s), "utf8")) {
    const safe =
      (b >= 0x30 && b <= 0x39) ||
      (b >= 0x41 && b <= 0x5a) ||
      (b >= 0x61 && b <= 0x7a) ||
      b === 0x2d ||
      b === 0x5f ||
      b === 0x2e ||
      b === 0x7e;
    out += safe
      ? String.fromCharCode(b)
      : "%" + b.toString(16).toUpperCase().padStart(2, "0");
  }
  return out;
}

// `nonce` is a 64-bit integer; JSON.parse truncates it to f64 and the
// clientSign then fails, so it must be read from the raw text.
export function rawNumber(json, key) {
  const pat = `"${key}"`;
  const at = json.indexOf(pat);
  if (at < 0) return undefined;
  const colon = json.indexOf(":", at + pat.length);
  if (colon < 0) return undefined;
  const m = /^-?\d+/.exec(json.slice(colon + 1).trimStart());
  return m ? m[0] : undefined;
}

function serviceTokenFrom(res) {
  for (const line of res.headers.getSetCookie?.() ?? []) {
    const head = line.split(";")[0].trim();
    const v = head.startsWith("serviceToken=")
      ? head.slice("serviceToken=".length)
      : "";
    if (v && v !== "EXPIRED") return v;
  }
  return undefined;
}

// Hosts the sign-in may hand over account cookies to. `location` comes from
// the server, so it is never followed blindly.
const TRUSTED_HOST =
  /^(?:[\w-]+\.)?(?:xiaomi\.com|miclaw\.xiaomi\.net|mi\.com|hyperos\.xiaomi\.com)$/i;

const trusted = (url) => {
  try {
    return TRUSTED_HOST.test(new URL(url).hostname);
  } catch {
    return false;
  }
};

const absolutize = (base, loc) => {
  try {
    return new URL(loc, base).href;
  } catch {
    return loc;
  }
};

// ---------------------------------------------------------------------------
// Leg 1 — password + 2FA
// ---------------------------------------------------------------------------

/**
 * @returns {Promise<
 *   | { kind: "ok", body: object }
 *   | { kind: "captcha", url: string }
 *   | { kind: "twofactor", options: number[] }
 *   | { kind: "failed", code: number, description: string }
 * >}
 */
export async function serviceLoginAuth2(
  { account, passwordHash, captcha },
  jar,
  { replay = false } = {},
) {
  const form = new URLSearchParams();
  form.set("user", account);
  form.set("hash", passwordHash);
  form.set("sid", SID);
  form.set("_json", "true");
  form.set("_locale", "zh_CN");
  if (captcha) form.set("captCode", captcha);

  const res = await fetch(AUTH2_URL, {
    method: "POST",
    headers: {
      "User-Agent": ANDROID_UA,
      "Content-Type": "application/x-www-form-urlencoded",
      Cookie: jar.header(AUTH2_URL),
    },
    body: form,
    signal: AbortSignal.timeout(30_000),
  });
  jar.take(res, AUTH2_URL);
  const text = await res.text();
  if (!res.ok) throw new Error(`serviceLoginAuth2 answered ${res.status}`);
  const body = accountJSON(text);
  if (!body)
    throw new Error(`serviceLoginAuth2: unreadable body ${text.slice(0, 200)}`);

  // Checked before `code`, which is -1 in both cases.
  if (typeof body.captchaUrl === "string" && body.captchaUrl && !replay) {
    return { kind: "captcha", url: body.captchaUrl };
  }
  const notification = body.notificationUrl;
  // A replay after a verified ticket still echoes notificationUrl, but the
  // identity session is trusted by then: only `code` decides, as in the
  // reference implementation.
  if (
    !replay &&
    typeof notification === "string" &&
    notification &&
    notification !== "null"
  ) {
    return {
      kind: "twofactor",
      ...(await twoFactorOptions(notification, jar)),
    };
  }
  if (Number(body.code ?? -1) !== 0) {
    return {
      kind: "failed",
      code: Number(body.code ?? -1),
      description: String(body.description || body.desc || ""),
    };
  }
  return { kind: "ok", body };
}

async function twoFactorOptions(notification, jar) {
  const listURL = notification
    .replace("fe/service/identity/authStart", "identity/list")
    .replace("fe/service/identityauthStart", "identity/list");

  const res = await fetch(listURL, {
    headers: { "User-Agent": ANDROID_UA, Cookie: jar.header(listURL) },
    redirect: "follow",
    signal: AbortSignal.timeout(30_000),
  });
  jar.take(res, listURL);
  const text = await res.text();
  const body = accountJSON(text);
  if (!body)
    throw new Error(`identity/list: unreadable body ${text.slice(0, 200)}`);
  if (body.twoFactorAuth === true) {
    throw new Error(
      "this account requires hardware 2FA, which isn't supported",
    );
  }
  const options = (Array.isArray(body.options) ? body.options : [])
    .map(Number)
    .filter((n) => Number.isFinite(n));
  if (!options.length) throw new Error("identity/list returned no 2FA options");
  return { options };
}

// 4 = phone/SMS; anything else falls back to email, as the bridge does.
const ticketPaths = (flag) =>
  Number(flag) === 4
    ? ["/identity/auth/sendPhoneTicket", "/identity/auth/verifyPhone"]
    : ["/identity/auth/sendEmailTicket", "/identity/auth/verifyEmail"];

const channelOf = (flag) => (Number(flag) === 4 ? "短信" : "邮箱");

export async function sendTicket({ flag, jar }) {
  const [sendPath] = ticketPaths(flag);
  const url = `${ACCOUNT}${sendPath}?_dc=${Date.now()}`;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "User-Agent": ANDROID_UA,
      "Content-Type": "application/x-www-form-urlencoded",
      Cookie: jar.header(url),
    },
    body: new URLSearchParams({ _json: "true", retry: "0", icode: "" }),
    signal: AbortSignal.timeout(30_000),
  });
  jar.take(res, url);
  const text = await res.text();
  if (!res.ok) throw new Error(`sendTicket answered ${res.status}`);
  const body = accountJSON(text);
  if (!body) throw new Error("sendTicket: unreadable body");
  const code = Number(body.code ?? -1);
  if (code === 0) return { ok: true, channel: channelOf(flag) };
  const tips = String(body.tips || "").trim();
  const desc = String(body.desc || body.description || "").trim();
  const message =
    tips && desc && tips !== desc
      ? `${desc}: ${tips}`
      : tips || desc || "发送验证码失败";
  throw new Error(`${message} (code=${code})`);
}

/**
 * Follow the 2FA landing redirects manually.
 *
 * In reqwest (the Rust bridge), the client has an integrated cookie jar, so
 * auto-redirect preserves Cookie headers across same-domain redirects and
 * captures every intermediate Set-Cookie into the jar. In standard JS fetch
 * (Bun / Node), custom `Cookie` headers are stripped on redirect and
 * intermediate `Set-Cookie` headers are hidden from the caller.
 *
 * Walking the chain manually ensures:
 * 1. Hop 0 (`identity/result/check`) sends `identity_session` and redirects to
 *    `/pass/serviceLoginAuth2/end`.
 * 2. Hop 1 (`/pass/serviceLoginAuth2/end`) receives `identity_session` and
 *    sets `passToken`, `userId`, `cUserId` in Set-Cookie, marking the session
 *    trusted on the server.
 * 3. Hop 2 (`api.miclaw.xiaomi.net/mi-sso-api/sts`) 401s on Dalvik UA, which
 *    is safely ignored.
 */
async function followLandingRedirects(startUrl, jar, { maxHops = 8 } = {}) {
  let at = startUrl;
  for (let hop = 0; hop < maxHops; hop++) {
    if (!at || !trusted(at)) break;
    const ua = /miclaw\.xiaomi\.net|hyperos\.xiaomi\.com|home\.mi\.com/.test(at)
      ? "node"
      : ANDROID_UA;
    const headers = { "User-Agent": ua };
    const cookie = jar.header(at);
    if (cookie) headers.Cookie = cookie;

    const res = await fetch(at, {
      headers,
      redirect: "manual",
      signal: AbortSignal.timeout(20_000),
    });
    jar.take(res, at);
    const loc = res.headers.get("location");
    await res.arrayBuffer().catch(() => {});
    if (res.status < 300 || res.status >= 400 || !loc) break;
    at = absolutize(at, loc);
  }
}

/**
 * Submit the ticket, then replay serviceLoginAuth2: `identity_session` is now
 * trusted server-side, so the full credential set comes back in one shot.
 */
export async function verifyTicket({
  flag,
  ticket,
  account,
  passwordHash,
  jar,
}) {
  const [, verifyPath] = ticketPaths(flag);
  const url = `${ACCOUNT}${verifyPath}?_dc=${Date.now()}`;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "User-Agent": ANDROID_UA,
      "Content-Type": "application/x-www-form-urlencoded",
      Cookie: jar.header(url),
    },
    body: new URLSearchParams({
      _flag: String(flag),
      ticket: String(ticket),
      trust: "true",
      _json: "true",
    }),
    signal: AbortSignal.timeout(30_000),
  });
  jar.take(res, url);
  const text = await res.text();
  const body = accountJSON(text);
  if (!body)
    throw new Error(`verifyTicket: unreadable body ${text.slice(0, 200)}`);
  const code = Number(body.code ?? -1);
  if (code === 70014 || code === 7014) throw new Error("验证码不正确或已过期");
  if (code !== 0) {
    throw new Error(
      `verifyTicket code=${code} ${body.description || body.desc || ""}`.trim(),
    );
  }

  // The verify response points at `identity/result/check?callback=…`, whose
  // redirect chain marks the identity session trusted and sets `passToken`.
  if (
    typeof body.location === "string" &&
    body.location &&
    trusted(body.location)
  ) {
    try {
      await followLandingRedirects(body.location, jar);
    } catch {
      /* the replay below reports the real failure */
    }
  }

  const second = await serviceLoginAuth2({ account, passwordHash }, jar, {
    replay: true,
  });
  if (second.kind !== "ok") {
    throw new Error(
      second.kind === "failed"
        ? `2FA 之后重放登录失败：code=${second.code} ${second.description}`
        : `2FA 之后仍要求 ${second.kind}`,
    );
  }

  const seed = sessionFields(second.body);
  const passToken =
    seed.passToken || jar.cookies.find((c) => c.name === "passToken")?.value;
  const userId =
    seed.userId || jar.cookies.find((c) => c.name === "userId")?.value;
  const cUserId =
    seed.cUserId || jar.cookies.find((c) => c.name === "cUserId")?.value;
  const ssecurity =
    seed.ssecurity || jar.cookies.find((c) => c.name === "ssecurity")?.value;

  if (!passToken) {
    const seen = Object.keys(second.body ?? {}).join(", ");
    throw new Error(`登录成功但小米没有返回 passToken（响应字段：${seen}）`);
  }
  return {
    ...second.body,
    ...seed,
    passToken,
    ...(userId ? { userId } : {}),
    ...(cUserId ? { cUserId } : {}),
    ...(ssecurity ? { ssecurity } : {}),
  };
}

export function sessionFields(body) {
  const str = (k) => {
    const v = body?.[k];
    if (typeof v === "string" && v) return v;
    if (typeof v === "number") return String(v);
    return undefined;
  };
  return {
    userId: str("userId"),
    cUserId: str("cUserId"),
    passToken: str("passToken"),
    ssecurity: str("ssecurity"),
    nick: str("nick") || str("nickName"),
  };
}

// ---------------------------------------------------------------------------
// Leg 2 — serviceToken for sid=miclaw
// ---------------------------------------------------------------------------

/**
 * Phase 1 carries the seven cookies the macOS client sends; phase 2 carries
 * none and authenticates purely with clientSign. Set-Cookie can arrive on any
 * hop, so redirects are followed by hand.
 */
export async function mintServiceToken(session) {
  const { passToken, userId, cUserId } = session;
  if (!passToken)
    throw Object.assign(new Error("缺少 passToken"), { signIn: "expired" });

  const deviceId = session.deviceId || newDeviceId();
  const cookie = [
    `passToken=${passToken}`,
    userId && `userId=${userId}`,
    cUserId && `cUserId=${cUserId}`,
    `deviceId=${deviceId}`,
    `uDevId=${uDevIdFor(userId, deviceId)}`,
    "uLocale=zh_CN",
    "pass_ua=pc",
  ]
    .filter(Boolean)
    .join("; ");

  const phase1 = `${SERVICE_LOGIN_URL}?_locale=zh_CN&_snsNone=true&sid=${SID}&_json=true`;
  const r1 = await fetch(phase1, {
    headers: { "User-Agent": PC_UA, Cookie: cookie },
    redirect: "manual",
    signal: AbortSignal.timeout(30_000),
  });
  const raw = await r1.text();
  if (!r1.ok) throw new Error(`serviceLogin (phase 1) answered ${r1.status}`);
  const rawBody = stripPrefix(raw);
  const body = accountJSON(raw);
  if (!body)
    throw new Error(
      `serviceLogin (phase 1): unreadable body ${raw.slice(0, 200)}`,
    );
  const code = Number(body.code ?? -1);
  if (code !== 0) {
    const description = String(body.description || body.desc || "");
    const error = new Error(
      `serviceLogin (phase 1) code=${code} ${description}`.trim(),
    );
    if (
      code === 70016 ||
      code === 70030 ||
      /passToken|登录/i.test(description)
    ) {
      error.signIn = "expired";
    }
    throw error;
  }
  const location = String(body.location || "");
  if (!location) throw new Error("serviceLogin (phase 1) returned no location");
  const ssecurity = String(body.ssecurity || "");
  const nonce = rawNumber(rawBody, "nonce");
  if (!nonce) throw new Error("serviceLogin (phase 1) returned no nonce");

  // This response also refreshes userId/cUserId/ssecurity; keep them.
  const seed = sessionFields(body);
  if (seed.userId) session.userId = seed.userId;
  if (seed.cUserId) session.cUserId = seed.cUserId;
  if (ssecurity) session.ssecurity = ssecurity;

  const signature = sha1b64(
    ssecurity.trim() ? `nonce=${nonce}&${ssecurity}` : `nonce=${nonce}`,
  );
  const phase2 = `${location}${location.includes("?") ? "&" : "?"}clientSign=${formEncode(signature)}`;

  let res = await fetch(phase2, {
    headers: { "User-Agent": PC_UA },
    redirect: "manual",
    signal: AbortSignal.timeout(30_000),
  });
  let token = serviceTokenFrom(res);
  if (!token && res.status >= 300 && res.status < 400) {
    const next = res.headers.get("location");
    if (next) {
      res = await fetch(absolutize(phase2, next), {
        headers: { "User-Agent": PC_UA },
        redirect: "manual",
        signal: AbortSignal.timeout(30_000),
      });
      token = serviceTokenFrom(res);
    }
  }
  if (!token) {
    throw new Error(
      `serviceLogin (phase 2) returned no serviceToken (status ${res.status})`,
    );
  }

  return {
    ...session,
    serviceToken: token,
    deviceId,
    ssecurity: ssecurity || session.ssecurity,
    refreshedAt: Date.now(),
  };
}

/** Fallback mint: serviceLogin → manual redirect walk to the STS hop. */
export async function refreshViaServiceLogin(session) {
  if (!session.passToken || !session.userId) {
    throw Object.assign(new Error("缺少 passToken"), { signIn: "expired" });
  }
  const jar = new Jar();
  const host = "https://account.xiaomi.com";
  jar.seed(host, "passToken", session.passToken);
  jar.seed(host, "userId", session.userId);
  if (session.cUserId) jar.seed(host, "cUserId", session.cUserId);

  const url = `${SERVICE_LOGIN_URL}?sid=${SID}&_json=true`;
  const res = await fetch(url, {
    headers: { "User-Agent": ANDROID_UA, Cookie: jar.header(url) },
    redirect: "manual",
    signal: AbortSignal.timeout(30_000),
  });
  jar.take(res, url);
  const body = accountJSON(await res.text());
  const location = String(body?.location || "");
  if (!location)
    throw Object.assign(new Error("refresh: no location"), {
      signIn: "expired",
    });

  let at = location.includes("_userIdNeedEncrypt")
    ? location
    : `${location}${location.includes("?") ? "&" : "?"}_userIdNeedEncrypt=true`;

  for (let hop = 0; hop < 8; hop++) {
    // The miclaw STS hop 401s unless the UA looks like the real PC client.
    const ua = /miclaw\.xiaomi\.net|home\.mi\.com|hyperos\.xiaomi\.com/.test(at)
      ? "node"
      : ANDROID_UA;
    // The hyperos STS hop authenticates only via its `auth=` query and treats
    // any cookie as a stale session.
    const headers = { "User-Agent": ua };
    const cookie = at.includes("imapi.hyperos.xiaomi.com")
      ? ""
      : jar.header(at);
    if (cookie) headers.Cookie = cookie;

    const hopRes = await fetch(at, {
      headers,
      redirect: "manual",
      signal: AbortSignal.timeout(30_000),
    });
    jar.take(hopRes, at);
    const token = serviceTokenFrom(hopRes);
    if (token)
      return { ...session, serviceToken: token, refreshedAt: Date.now() };

    const next = hopRes.headers.get("location");
    await hopRes.arrayBuffer().catch(() => {});
    if (hopRes.status < 300 || hopRes.status >= 400 || !next) break;
    at = absolutize(at, next);
  }
  throw Object.assign(
    new Error("refresh: serviceToken not found after redirects"),
    {
      signIn: "expired",
    },
  );
}

export async function renewSession(session) {
  try {
    return await mintServiceToken(session);
  } catch (e) {
    if (e?.signIn === "expired") throw e;
    try {
      return await refreshViaServiceLogin(session);
    } catch (e2) {
      if (e2?.signIn === "expired") throw e2;
      throw e;
    }
  }
}

export { sleep };
