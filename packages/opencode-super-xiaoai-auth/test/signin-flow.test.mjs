import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { SuperXiaoaiPlugin } from "../index.mjs";

const dirs = [];
function freshDir() {
  const d = mkdtempSync(join(tmpdir(), "sxa-"));
  dirs.push(d);
  return d;
}
afterEach(() => {
  for (const d of dirs.splice(0)) {
    try {
      require("node:fs").rmSync(d, { recursive: true, force: true });
    } catch {}
  }
});

const PENDING = "super-xiaoai-login.json";

async function methodFor(directory) {
  const hooks = await SuperXiaoaiPlugin({
    client: { auth: { set: async () => ({}) } },
    directory,
  });
  return hooks.auth.methods[0];
}

function parkVerify(directory, extra = {}) {
  writeFileSync(
    join(directory, PENDING),
    JSON.stringify({
      stage: "verify",
      account: "a@b",
      passwordHash: "H",
      flag: 4,
      deviceId: "pc_x",
      at: Date.now(),
      cookies: [],
      ...extra,
    }),
  );
}

describe("sign-in state machine", () => {
  test("a wrong code keeps the pending ticket so no new SMS is sent", async () => {
    const directory = freshDir();
    parkVerify(directory);
    const original = globalThis.fetch;
    // Server says the ticket is bad.
    globalThis.fetch = async () =>
      Response.json({ code: 70014, description: "验证码错误" });
    try {
      const m = await methodFor(directory);
      const r = await m.authorize({ account: "a@b", code: "000000" });
      expect(r.type).toBe("failed");
      expect(r.error).toContain("验证码");
      // The ticket is still usable; dropping it would force another send.
      expect(existsSync(join(directory, PENDING))).toBe(true);
    } finally {
      globalThis.fetch = original;
    }
  });

  test("a stale pending state is ignored", async () => {
    const directory = freshDir();
    parkVerify(directory, { at: Date.now() - 60 * 60 * 1000 });
    const m = await methodFor(directory);
    // Ask for the captcha field decision: a stale file must not count.
    expect(m.prompts.find((p) => p.key === "captcha").condition()).toBe(false);
  });

  test("re-running without a code refuses instead of re-sending", async () => {
    const directory = freshDir();
    parkVerify(directory);
    const original = globalThis.fetch;
    let called = false;
    globalThis.fetch = async () => {
      called = true;
      return Response.json({ code: 0 });
    };
    try {
      const m = await methodFor(directory);
      const r = await m.authorize({ account: "a@b" });
      expect(r.type).toBe("failed");
      expect(r.error).toContain("验证码");
      expect(called).toBe(false); // no new ticket was requested
    } finally {
      globalThis.fetch = original;
    }
  });

  test("a captcha rerun without an answer refuses instead of looping", async () => {
    const directory = freshDir();
    writeFileSync(
      join(directory, PENDING),
      JSON.stringify({
        stage: "captcha",
        account: "a@b",
        passwordHash: "H",
        deviceId: "pc_x",
        at: Date.now(),
        cookies: [],
      }),
    );
    const original = globalThis.fetch;
    let called = false;
    globalThis.fetch = async () => {
      called = true;
      return Response.json({ code: 0 });
    };
    try {
      const m = await methodFor(directory);
      const r = await m.authorize({ account: "a@b" });
      expect(r.error).toContain("图形验证码");
      expect(called).toBe(false);
    } finally {
      globalThis.fetch = original;
    }
  });
});
