import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, test } from "bun:test";
import { CLIENT_AUTH_HEADER, CLIENT_AUTH_VALUE } from "../src/config.ts";
import { DreamRuntime } from "../src/scheduler.ts";
import { createServiceHandler } from "../src/server.ts";
import { DreamStore } from "../src/store.ts";
import { getBuildId, renderAppHtml } from "../src/ui/appHtml.ts";

const AUTH = { [CLIENT_AUTH_HEADER]: CLIENT_AUTH_VALUE };
const tempDirs: string[] = [];

function makeRuntime(): DreamRuntime {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cyber-dream-build-test-"));
  tempDirs.push(dir);
  return new DreamRuntime(new DreamStore(dir));
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("the page knows which build it came from", () => {
  test("the markup carries the build id it was rendered with", () => {
    const id = getBuildId();
    expect(id).toMatch(/^[0-9a-f]{12}$/);
    const html = renderAppHtml("zh", undefined, "tok", id);
    expect(html).toContain(`"buildId":"${id}"`);
    expect(html).toContain('"clientToken":"tok"');
  });

  test("health and state both answer with the current build", async () => {
    const handle = createServiceHandler(makeRuntime());
    for (const route of ["/api/health", "/api/state"]) {
      const res = await handle(new Request(`http://127.0.0.1:3489${route}`, { headers: AUTH }));
      expect(res.status).toBe(200);
      const body = (await res.json()) as { build?: string };
      expect(body.build).toBe(getBuildId());
    }
  });

  test("a fresh HTML document carries the build the page will compare against", async () => {
    const handle = createServiceHandler(makeRuntime());
    const res = await handle(new Request("http://127.0.0.1:3489/"));
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain(`"buildId":"${getBuildId()}"`);
  });
});
