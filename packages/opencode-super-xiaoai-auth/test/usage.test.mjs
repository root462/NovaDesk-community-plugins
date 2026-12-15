import { describe, expect, test } from "bun:test";

import { SuperXiaoaiPlugin } from "../index.mjs";

const SESSION = {
  userId: "u1",
  cUserId: "c1",
  passToken: "pass",
  serviceToken: "svc",
  deviceId: "pc_deadbeef",
  refreshedAt: Date.now(),
};

const QUOTA = {
  level: 20000,
  levelName: "加强",
  expireTime: 1_796_140_799_999,
  autoRenewal: false,
  creditAmount: 34000,
  usedAmount: 28000,
  creditExpireTime: 1_790_870_399_999,
  abnormal: 0,
};

async function hooksFor(session) {
  return SuperXiaoaiPlugin({
    client: { auth: { set: async () => ({}) } },
    directory: "/tmp/novadesk-super-xiaoai-usage-test",
  });
}

describe("usage", () => {
  test("reads the points snapshot", async () => {
    const server = Bun.serve({
      port: 0,
      fetch: () => Response.json({ code: 0, data: QUOTA }),
    });
    // The provider hard-codes the upstream host, so point the transport at the
    // local server for this test only.
    const original = globalThis.fetch;
    globalThis.fetch = (input, init) =>
      original(
        String(input).replace(
          "https://api.miclaw.xiaomi.net",
          `http://127.0.0.1:${server.port}`,
        ),
        init,
      );
    try {
      const hooks = await hooksFor();
      const usage = await hooks.auth.usage(async () => ({
        type: "api",
        key: JSON.stringify(SESSION),
      }));
      expect(usage.plan).toBe("加强");
      expect(usage.renew).toBe("off");
      expect(usage.windows[0]).toMatchObject({ amount: 28000, limit: 34000 });
      expect(usage.signIn).toBe("kept");
    } finally {
      globalThis.fetch = original;
      server.stop(true);
    }
  });

  test("reports a non-401 failure without marking the account", async () => {
    const server = Bun.serve({
      port: 0,
      fetch: () => new Response("boom", { status: 503 }),
    });
    const original = globalThis.fetch;
    globalThis.fetch = (input, init) =>
      original(
        String(input).replace(
          "https://api.miclaw.xiaomi.net",
          `http://127.0.0.1:${server.port}`,
        ),
        init,
      );
    try {
      const hooks = await hooksFor();
      const usage = await hooks.auth.usage(async () => ({
        type: "api",
        key: JSON.stringify(SESSION),
      }));
      expect(usage.error).toContain("503");
      expect(usage.signIn).toBeUndefined();
    } finally {
      globalThis.fetch = original;
      server.stop(true);
    }
  });

  test("says so when there is no account", async () => {
    const hooks = await hooksFor();
    expect(await hooks.auth.usage(async () => undefined)).toEqual({
      error: "尚未登录超级小爱",
      signIn: "expired",
    });
  });
});
