import { describe, expect, test } from "bun:test";

import { Jar, setCookies } from "../src/jar.mjs";
import {
  formEncode,
  md5Upper,
  rawNumber,
  stripPrefix,
  uDevIdFor,
} from "../src/passport.mjs";
import { toUsage } from "../src/usage.mjs";
import { withLLMQuery } from "../src/transport.mjs";
import { MODELS } from "../src/config.mjs";

describe("passport helpers", () => {
  test("md5Upper matches the passport form hash", () => {
    expect(md5Upper("password")).toBe("5F4DCC3B5AA765D61D8327DEB882CF99");
  });

  test("formEncode percent-encodes everything but unreserved", () => {
    expect(formEncode("ab+c/d=")).toBe("ab%2Bc%2Fd%3D");
    expect(formEncode("a-b_c.d~e")).toBe("a-b_c.d~e");
  });

  test("rawNumber keeps the full integer the signature needs", () => {
    const body = stripPrefix(
      '&&&START&&&{"nonce": 123456789012345678901234,"x":1}',
    );
    expect(rawNumber(body, "nonce")).toBe("123456789012345678901234");
    // The whole point: parsing it as a number loses the tail.
    expect(String(Number(rawNumber(body, "nonce")))).toContain("e+");
    expect(rawNumber('{"nonce": -42}', "nonce")).toBe("-42");
    expect(rawNumber('{"other": 1}', "nonce")).toBeUndefined();
  });

  test("uDevId is base64(sha1(userId + deviceId))", () => {
    expect(uDevIdFor("u1", "pc_abc")).toMatch(/^[A-Za-z0-9+/]{27}=$/);
    expect(uDevIdFor("u1", "pc_abc")).toBe(uDevIdFor("u1", "pc_abc"));
    expect(uDevIdFor("u2", "pc_abc")).not.toBe(uDevIdFor("u1", "pc_abc"));
  });
});

describe("jar", () => {
  test("respects host-only vs domain cookies", () => {
    const jar = new Jar();
    jar.seed("https://a.example.com/", "hostonly", "1");
    jar.take(
      new Response(null, {
        headers: { "set-cookie": "wide=2; Domain=.example.com; Path=/" },
      }),
      "https://a.example.com/x",
    );
    expect(jar.header("https://a.example.com/")).toBe("hostonly=1; wide=2");
    expect(jar.header("https://b.example.com/")).toBe("wide=2");
  });

  test("drops expired cookies", () => {
    const jar = new Jar();
    jar.parse("gone=1; Max-Age=0", new URL("https://h.example/"));
    expect(jar.header("https://h.example/")).toBe("");
  });

  test("splits a packed set-cookie without breaking an Expires date", () => {
    const headers = new Headers();
    headers.set(
      "set-cookie",
      "a=1; Expires=Wed, 21 Oct 2026 07:28:00 GMT, b=2; Path=/",
    );
    // Bun has getSetCookie(); only the fallback has to split by hand.
    const fallback = { get: (k) => headers.get(k), getSetCookie: undefined };
    expect(setCookies(fallback)).toEqual([
      "a=1; Expires=Wed, 21 Oct 2026 07:28:00 GMT",
      "b=2; Path=/",
    ]);
  });
});

describe("transport", () => {
  test("adds the billing query exactly once", () => {
    const once = withLLMQuery(
      "https://api.miclaw.xiaomi.net/osbot/pc/llm/v2/chat/completions",
    );
    expect(once).toContain("bizId=xiaoai_pc");
    expect(once).toContain("featureId=common");
    expect(withLLMQuery(once)).toBe(once);
  });
});

describe("quota mapping", () => {
  test("maps points onto one window and the plan name", () => {
    const u = toUsage({
      level: 20000,
      levelName: "加强",
      expireTime: 1_796_140_799_999,
      autoRenewal: false,
      creditAmount: 34000,
      usedAmount: 28000,
      creditExpireTime: 1_790_870_399_999,
      abnormal: 0,
    });
    expect(u.plan).toBe("加强");
    expect(u.renew).toBe("off");
    expect(u.until).toBe(1_796_140_799_999);
    expect(u.windows).toHaveLength(1);
    expect(u.windows[0]).toMatchObject({
      amount: 28000,
      limit: 34000,
      used: 82.4,
    });
    expect(u.windows[0].resetsAt).toBe(1_790_870_399_999);
    expect(u.error).toBeUndefined();
  });

  test("falls back to the level name and reports exhaustion", () => {
    const u = toUsage({ level: 20000, creditAmount: 100, usedAmount: 100 });
    expect(u.plan).toBe("professional");
    expect(u.error).toBe("点数已用尽");
  });
});

describe("model catalog", () => {
  test("every key is a clean id and every api id keeps its vendor prefix", () => {
    for (const [key, model] of Object.entries(MODELS)) {
      expect(key).not.toContain("/");
      expect(model.id).toMatch(/^(xiaomi|deepseek)\//);
      expect(model.limit.context).toBeGreaterThan(0);
      expect(model.limit.output).toBeGreaterThan(0);
    }
  });

  test("mimo-v2.6-pro advertises the multimodal inputs the channel accepts", () => {
    expect(MODELS["mimo-v2.6-pro"].modalities.input).toEqual([
      "text",
      "image",
      "video",
      "audio",
    ]);
    expect(MODELS["mimo-v2.6-pro"].id).toBe("xiaomi/mimo-v2.6-pro");
  });
});

describe("2FA replay", () => {
  // Regression: the post-2FA replay still echoes `notificationUrl`, and
  // treating that as "still needs 2FA" made every sign-in fail with
  // "2FA 之后仍要求 twofactor".
  test("a replay ignores notificationUrl and trusts code", async () => {
    const original = globalThis.fetch;
    globalThis.fetch = async () =>
      new Response(
        JSON.stringify({
          code: 0,
          userId: 1125349315,
          passToken: "V1:pass",
          cUserId: "c1",
          ssecurity: "ss",
          notificationUrl:
            "https://account.xiaomi.com/fe/service/identity/authStart?x=1",
        }),
        { headers: { "content-type": "application/json" } },
      );
    try {
      const { Jar } = await import("../src/jar.mjs");
      const { serviceLoginAuth2 } = await import("../src/passport.mjs");
      const body = await serviceLoginAuth2(
        { account: "a", passwordHash: "h" },
        new Jar(),
        {
          replay: true,
        },
      );
      expect(body.kind).toBe("ok");
      expect(body.body.passToken).toBe("V1:pass");
    } finally {
      globalThis.fetch = original;
    }
  });
});

describe("post-2FA credential pickup", () => {
  // The replay body carries the credentials; the reference implementation
  // never walks the `location` chain, so a missing passToken is a real failure.
  test("reads the credentials out of the replay body", async () => {
    const original = globalThis.fetch;
    globalThis.fetch = async (url) => {
      const u = String(url);
      if (u.includes("verifyPhone"))
        return Response.json({
          code: 0,
          location: "https://account.xiaomi.com/x",
        });
      return Response.json({
        code: 0,
        userId: 1465863331,
        cUserId: "abc",
        passToken: "V1:fromBody",
        ssecurity: "ss",
      });
    };
    try {
      const { Jar } = await import("../src/jar.mjs");
      const { verifyTicket } = await import("../src/passport.mjs");
      const body = await verifyTicket({
        flag: 4,
        ticket: "326769",
        account: "a",
        passwordHash: "h",
        jar: new Jar(),
      });
      expect(body.passToken).toBe("V1:fromBody");
      expect(body.userId).toBe("1465863331");
      expect(body.ssecurity).toBe("ss");
    } finally {
      globalThis.fetch = original;
    }
  });

  test("a body without passToken fails loudly and names the fields", async () => {
    const original = globalThis.fetch;
    globalThis.fetch = async (url) =>
      String(url).includes("verifyPhone")
        ? Response.json({ code: 0, location: "https://account.xiaomi.com/x" })
        : Response.json({ code: 0, userId: 1, result: "ok" });
    try {
      const { Jar } = await import("../src/jar.mjs");
      const { verifyTicket } = await import("../src/passport.mjs");
      await expect(
        verifyTicket({
          flag: 4,
          ticket: "1",
          account: "a",
          passwordHash: "h",
          jar: new Jar(),
        }),
      ).rejects.toThrow(/没有返回 passToken.*userId/);
    } finally {
      globalThis.fetch = original;
    }
  });
});

describe("verifyTicket landing redirects", () => {
  test("forwards Cookie header and captures passToken even when replay body omits it", async () => {
    const { Jar } = await import("../src/jar.mjs");
    const { verifyTicket } = await import("../src/passport.mjs");

    const jar = new Jar();
    jar.seed("https://account.xiaomi.com", "identity_session", "test_id_sess");

    const original = globalThis.fetch;
    let hop1Cookie = null;
    globalThis.fetch = async (url, init) => {
      const u = String(url);
      if (u.includes("verifyPhone")) {
        return Response.json({
          code: 0,
          location:
            "https://account.xiaomi.com/identity/result/check?callback=1",
        });
      }
      if (u.includes("identity/result/check")) {
        return new Response("", {
          status: 302,
          headers: {
            location: "https://account.xiaomi.com/pass/serviceLoginAuth2/end",
            "set-cookie": "uLocale=zh_CN; Domain=.xiaomi.com; Path=/",
          },
        });
      }
      if (u.includes("/pass/serviceLoginAuth2/end")) {
        hop1Cookie = init?.headers?.Cookie;
        return new Response("", {
          status: 302,
          headers: {
            location: "https://api.miclaw.xiaomi.net/mi-sso-api/sts",
            "set-cookie":
              "passToken=V1:harvested_cookie; Domain=.xiaomi.com; Path=/",
          },
        });
      }
      if (u.includes("mi-sso-api/sts")) {
        return new Response("", { status: 401 });
      }
      if (u.includes("serviceLoginAuth2")) {
        // Replay body omits passToken!
        return Response.json({
          code: 0,
          userId: 1465863331,
          ssecurity: "ss",
        });
      }
      return new Response("", { status: 200 });
    };

    try {
      const body = await verifyTicket({
        flag: 4,
        ticket: "123456",
        account: "user",
        passwordHash: "hash",
        jar,
      });
      // hop1 must have received identity_session
      expect(hop1Cookie).toContain("identity_session=test_id_sess");
      // passToken must be taken from jar
      expect(body.passToken).toBe("V1:harvested_cookie");
      expect(body.userId).toBe("1465863331");
      expect(body.ssecurity).toBe("ss");
    } finally {
      globalThis.fetch = original;
    }
  });
});
