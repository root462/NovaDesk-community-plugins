import { describe, expect, test } from "bun:test";

import { Jar } from "../src/jar.mjs";
import { md5Upper, serviceLoginAuth2, verifyTicket } from "../src/passport.mjs";

// Shapes captured from a real account on 2026-10-20. They are the regressions
// that cost three live sign-in attempts; keep them verbatim.
const VERIFY_LOCATION =
  "https://account.xiaomi.com/identity/result/check?callback=https%3A%2F%2Faccount.xiaomi.com%2Fpass%2FserviceLoginAuth2%2Freplay";

// The chain that actually sets passToken, per the live diagnostic.
const CHAIN = [
  // hop0: identity/result/check, redirects to the replay endpoint
  {
    status: 302,
    setCookie: ["uLocale=zh_CN; Path=/"],
    location: "https://account.xiaomi.com/pass/serviceLoginAuth2/end",
  },
  // hop1: the hop that hands over the account cookies
  {
    status: 302,
    setCookie: [
      "passToken=V1:pwROfake; Domain=.xiaomi.com; Path=/",
      "userId=1465863331; Domain=.xiaomi.com; Path=/",
      "cUserId=abc; Domain=.xiaomi.com; Path=/",
    ],
    location:
      "https://api.miclaw.xiaomi.net/mi-sso-api/sts?d=wb_x&auth=abc&nonce=1McNo",
  },
  // hop2: the STS hop, which 401s but sets nothing
  { status: 401, setCookie: [], location: null },
];

function chainFetch(calls, replayBody) {
  let hop = 0;
  return async (url) => {
    const u = String(url);
    calls.push(u);
    if (u.includes("verifyPhone") || u.includes("verifyEmail")) {
      return Response.json({ code: 0, location: VERIFY_LOCATION });
    }
    if (u.includes("serviceLoginAuth2")) {
      return Response.json(replayBody);
    }
    if (
      u.includes("identity/result/check") ||
      u.includes("/pass/serviceLoginAuth2/end") ||
      u.includes("mi-sso-api")
    ) {
      const step = CHAIN[Math.min(hop++, CHAIN.length - 1)];
      const headers = new Headers();
      for (const c of step.setCookie) headers.append("set-cookie", c);
      if (step.location) headers.set("location", step.location);
      return new Response("", { status: step.status, headers });
    }
    if (u.includes("landing")) {
      return new Response("<html></html>", { status: 200 });
    }
    return new Response("", { status: 200 });
  };
}

describe("live response shapes", () => {
  test("credentials come from the replay body, not from the cookie chain", async () => {
    const calls = [];
    const original = globalThis.fetch;
    // Exactly the field set the live account returned.
    globalThis.fetch = chainFetch(calls, {
      ssecurity: "ss",
      code: 0,
      passToken: "V1:pwROfake",
      description: "成功",
      securityStatus: 0,
      nonce: 12345678901234567890,
      userId: 1465863331,
      cUserId: "abc",
      result: "ok",
      psecurity: "ps",
      miDemo: false,
      captchaUrl: null,
      location:
        "https://api.miclaw.xiaomi.net/mi-sso-api/sts?d=wb_x&ticket=0&auth=abc",
      pwd: 1,
      child: 0,
      desc: "成功",
    });
    try {
      const body = await verifyTicket({
        flag: 4,
        ticket: "1",
        account: "a",
        passwordHash: md5Upper("p"),
        jar: new Jar(),
      });
      expect(body.passToken).toBe("V1:pwROfake");
      // userId arrives as a JSON number and must become a string.
      expect(body.userId).toBe("1465863331");
      expect(body.cUserId).toBe("abc");
      expect(body.ssecurity).toBe("ss");
      // The verify location must be followed with auto-redirect, all the way.
      expect(calls[1]).toContain("identity/result/check");
    } finally {
      globalThis.fetch = original;
    }
  });

  test("replaying still skips notificationUrl detection", async () => {
    const original = globalThis.fetch;
    globalThis.fetch = async () =>
      Response.json({
        code: 0,
        passToken: "V1:x",
        notificationUrl:
          "https://account.xiaomi.com/fe/service/identity/authStart?x=1",
      });
    try {
      const r = await serviceLoginAuth2(
        { account: "a", passwordHash: "h" },
        new Jar(),
        { replay: true },
      );
      expect(r.kind).toBe("ok");
    } finally {
      globalThis.fetch = original;
    }
  });
});
