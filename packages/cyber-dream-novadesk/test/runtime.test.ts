import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, test } from "bun:test";
import {
  CLIENT_AUTH_HEADER,
  CLIENT_AUTH_VALUE,
  CLIENT_TOKEN_PARAM,
  DEFAULT_CYBER_DREAM_URL,
  DREAM_SENSITIVITY_PRESETS,
  MAX_DREAMS_PER_DAY,
  resolveSensitivity,
} from "../src/config.ts";
import { getAppCss, getAppJs, renderAppHtml } from "../src/ui/appHtml.ts";
import { parseDreamConceptJson, synthesizeDream } from "../src/dreamer.ts";
import { distinctSessionCount, totalSamples } from "../src/memory.ts";
import { buildRemSynthesisMessages, rollSubconsciousSeed, selectTraceLines } from "../src/prompts.ts";
import { DreamRuntime } from "../src/scheduler.ts";
import { createServiceHandler } from "../src/server.ts";
import { DreamStore } from "../src/store.ts";
import type { MemoryFragment } from "../src/types.ts";

const FAKE_PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]);

/** The sidebar page always sends this; the service refuses JSON calls without it. */
const AUTH = { [CLIENT_AUTH_HEADER]: CLIENT_AUTH_VALUE };

const tempDirs: string[] = [];

function makeTempStore(overrides?: Record<string, unknown>) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cyber-dream-runtime-test-"));
  tempDirs.push(dir);
  return new DreamStore(dir, overrides);
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("dreamer, scheduler & local HTTP service", () => {
  test("parseDreamConceptJson strips markdown fences and clamps fields", () => {
    const parsed = parseDreamConceptJson(`\`\`\`json
    {
      "trigger_fragment": "Refactored a streaming proxy pipeline",
      "dream_monologue": "I drifted through glowing glass conduits beneath a quiet city.",
      "lucidity": 0.64,
      "image_prompt": "hand-inked cel animation of glowing glass conduits, wide landscape frame"
    }
    \`\`\``);
    expect(parsed.lucidity).toBe(0.64);
    expect(parsed.trigger_fragment).toContain("streaming proxy");
  });

  test("synthesizeDream calls novadesk gateway /v1/models, /v1/chat/completions, /v1/images/generations", async () => {
    const store = makeTempStore({ gatewayUrl: "http://127.0.0.1:3425" });
    const mockFetch = (async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith("/v1/models")) {
        return new Response(
          JSON.stringify({ data: [{ id: "gemini-2.5-flash" }, { id: "gpt-image-1" }] }),
          { status: 200 },
        );
      }
      if (url.endsWith("/v1/chat/completions")) {
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    trigger_fragment: "Debugged an elusive timeout in a local gateway",
                    dream_monologue: "I listened to a cassette reel spinning in an amber darkroom.",
                    lucidity: 0.71,
                    image_prompt: "1970s cassette futurism tape lab glowing in monochrome amber, no text",
                  }),
                },
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.endsWith("/v1/images/generations")) {
        return new Response(
          JSON.stringify({
            data: [{ b64_json: Buffer.from(FAKE_PNG).toString("base64") }],
          }),
          { status: 200 },
        );
      }
      return new Response("not found", { status: 404 });
    }) as typeof fetch;

    const result = await synthesizeDream(
      {
        fragments: [
          {
            id: "1",
            timestamp: new Date().toISOString(),
            agent: "claude-code",
            model: "claude-sonnet-4",
            summary: "Investigated gateway timeout handling",
          },
        ],
        config: store.getConfig(),
        dominantModel: "claude-sonnet-4",
        dominantClient: "claude-code",
      },
      mockFetch,
    );

    expect(result.mimeType).toBe("image/png");
    expect(result.dreamerModel).toBe("claude-sonnet-4");
    expect(result.dreamerClient).toBe("claude-code");
  });

  test("scheduler triggers ambient REM dream only after samples, sessions, span and idle", async () => {
    let clock = new Date("2026-12-08T10:00:00.000Z");
    const store = makeTempStore({
      autoDreamEnabled: true,
      autoUploadEnabled: false,
      minFragments: 2,
      minSessions: 2,
      minSpanMinutes: 0,
      sessionGapMinutes: 30,
      idleMinutes: 15,
      maxDreamsPerDay: 1,
    });

    const runtime = new DreamRuntime(store, {
      now: () => clock,
      synthesize: async () => ({
        dreamerModel: "claude-sonnet-4",
        dreamerClient: "codex",
        triggerFragment: "Cleaned up stale sqlite write locks",
        dreamMonologue: "I watched obsidian tiles click into place across an empty hall.",
        lucidity: 0.68,
        imagePrompt: "cyber-zen minimalist megastructure over mirror-still black water",
        styleName: "Cyber-Zen Minimalist Megastructure",
        imageBytes: FAKE_PNG,
        mimeType: "image/png",
      }),
    });

    // (a) Breadth floor: one conversation, however many samples, is never enough.
    for (let i = 0; i < 4; i++) {
      runtime.recordFragment({
        agent: "codex",
        model: "claude-sonnet-4",
        summary: `Turn ${i} of the sqlite write lock hunt`,
        queryFingerprint: `q${i}`,
      });
      clock = new Date(clock.getTime() + 60_000);
    }
    const oneSession = store.getFragments();
    expect(oneSession.length).toBe(1);
    expect(oneSession[0]?.samples).toBe(4);
    expect(runtime.getStatus().sessionCount).toBe(1);
    expect(runtime.getStatus().sampleCount).toBe(4);
    expect(runtime.shouldAutoDream().ready).toBe(false);

    // A second conversation (different agent) clears the breadth floor.
    runtime.recordFragment({
      agent: "claude-code",
      model: "claude-sonnet-4",
      summary: "Renamed the uploader retry helper",
      queryFingerprint: "q-other",
    });
    expect(runtime.getStatus().sessionCount).toBe(2);
    expect(runtime.getStatus().sampleCount).toBe(5);

    // (b) Span is 0 here, so only the idle window is left: 10:04 + 15m.
    const idleReadyAt = "2026-12-08T10:19:00.000Z";
    const waitingOnIdle = runtime.shouldAutoDream();
    expect(waitingOnIdle.ready).toBe(false);
    expect(waitingOnIdle.nextEligibleAt).toBe(idleReadyAt);

    clock = new Date("2026-12-08T10:18:00.000Z");
    expect(runtime.shouldAutoDream().ready).toBe(false);

    // (c) Both floors and the idle window cleared.
    clock = new Date(idleReadyAt);
    expect(runtime.shouldAutoDream().ready).toBe(true);

    const dream = await runtime.tick();
    expect(dream).not.toBeNull();
    expect(dream?.uploadState).toBe("local");
    expect(store.getFragments().length).toBe(0);
    // Daily cap (1/day) now reached
    expect(runtime.shouldAutoDream().ready).toBe(false);
  });

  test("nextEligibleAt reflects the span gate even when the machine is already idle", () => {
    let clock = new Date("2026-12-08T10:00:00.000Z");
    const store = makeTempStore({
      autoDreamEnabled: true,
      minFragments: 2,
      minSessions: 2,
      minSpanMinutes: 60,
      idleMinutes: 1,
      maxDreamsPerDay: 1,
    });
    const runtime = new DreamRuntime(store, { now: () => clock });

    runtime.recordFragment({ agent: "codex", model: "gpt-4o", summary: "First conversation about the sampler" });
    clock = new Date("2026-12-08T10:05:00.000Z");
    runtime.recordFragment({
      agent: "claude-code",
      model: "gpt-4o",
      summary: "Second conversation about the prompt layering",
    });

    // Idle has long been satisfied, but the buffer is only five minutes wide.
    clock = new Date("2026-12-08T10:30:00.000Z");
    const spanBlocked = runtime.shouldAutoDream();
    expect(spanBlocked.ready).toBe(false);
    expect(spanBlocked.nextEligibleAt).toBe("2026-12-08T11:00:00.000Z");

    clock = new Date("2026-12-08T11:00:00.000Z");
    expect(runtime.shouldAutoDream().ready).toBe(true);
  });

  test("selectTraceLines layers the buffer so one conversation cannot crowd out breadth", () => {
    let clock = new Date("2026-12-08T10:00:00.000Z");
    const store = makeTempStore({ minFragments: 1, minSessions: 1, minSpanMinutes: 0 });

    const turns = [
      "Hunted the sqlite write lock through the scheduler",
      "Widened the span gate for the offline case",
      "Re-read the prompt header wording for the dreamer",
      "Tightened the tamper check on the client token",
      "Split the memory helpers out of the store",
      "Renamed the sample counter on the status tile",
      "Checked the corrupt state backup path",
      "Reworked the delete route for fragments",
      "Verified the locale reset for the daily cap",
      "Drafted the release note for the new model",
    ];
    for (const [i, summary] of turns.entries()) {
      store.recordFragment({
        agent: "codex",
        model: "gpt-4o",
        summary,
        queryFingerprint: `q${i}`,
        timestamp: clock.toISOString(),
      });
      clock = new Date(clock.getTime() + 60_000);
    }

    // Ten gateway responses, one conversation, one headline + at most three deltas.
    const buffer = store.getFragments();
    expect(buffer.length).toBe(1);
    expect(buffer[0]?.samples).toBe(10);
    expect(buffer[0]?.deltas?.length).toBe(3);

    const collapsed = selectTraceLines(buffer);
    expect(collapsed.sessionCount).toBe(1);
    expect(collapsed.sampleCount).toBe(10);
    expect(collapsed.spanMinutes).toBe(9);
    expect(collapsed.lines.length).toBeLessThanOrEqual(3);
    expect(collapsed.lines[0]).toContain(turns[0]!);
    expect(collapsed.lines.slice(1).every((line) => line.startsWith("  ↳ "))).toBe(true);

    // Four later conversations keep their own headlines next to it.
    const others = ["alpha", "beta", "gamma", "delta"];
    for (const name of others) {
      clock = new Date(clock.getTime() + 60_000);
      store.recordFragment({
        agent: "claude-code",
        model: "gpt-4o",
        cwdHint: `repo-${name}`,
        summary: `Investigated the ${name} uploader regression end to end`,
        queryFingerprint: `q-${name}`,
        timestamp: clock.toISOString(),
      });
    }

    const all = store.getFragments();
    expect(all.length).toBe(5);
    const selection = selectTraceLines(all);
    expect(selection.sessionCount).toBe(5);
    expect(selection.lines.length).toBe(3 + others.length);
    for (const name of others) {
      expect(selection.lines.some((line) => line.includes(`the ${name} uploader regression`))).toBe(true);
    }

    // Hard caps, in case a caller wants a tighter prompt.
    expect(selectTraceLines(all, { maxLines: 4 }).lines.length).toBe(4);
    expect(selectTraceLines(all, { maxSessions: 1 }).sessionCount).toBe(1);
  });

  test("buildRemSynthesisMessages reports the layered header and the de-duplication rule", () => {
    const fragments: MemoryFragment[] = [
      {
        id: "a",
        timestamp: "2026-12-08T10:00:00.000Z",
        agent: "codex",
        model: "gpt-4o",
        summary: "Hunted the sqlite write lock through the scheduler",
        sessionKey: "codex|gpt-4o|-|aaaa",
        samples: 3,
        deltas: ["Widened the span gate for the offline case"],
        lastSeenAt: "2026-12-08T10:30:00.000Z",
      },
      {
        id: "b",
        timestamp: "2026-12-08T11:30:00.000Z",
        agent: "claude-code",
        model: "gpt-4o",
        summary: "Layered the prompt builder per conversation",
        sessionKey: "claude-code|gpt-4o|-|bbbb",
      },
    ];
    const seed = rollSubconsciousSeed();
    const messages = buildRemSynthesisMessages(fragments, seed, "en");
    const user = messages.find((m) => m.role === "user")?.content ?? "";
    const system = messages.find((m) => m.role === "system")?.content ?? "";

    // (2 conversations, 4 samples over 90m)
    expect(user).toMatch(/^Recent anonymized daytime memory traces \(2 conversations, 4 samples over 90m\):/);
    expect(user).toContain("  ↳ Widened the span gate for the offline case");
    expect(system).toContain("already de-duplicated per conversation");

    // An empty buffer still gets its idle placeholder.
    const idle = buildRemSynthesisMessages([], seed, "en").find((m) => m.role === "user")?.content ?? "";
    expect(idle).toContain("idle-gateway");
  });

  test("a stuck PENDING badge is settled once the archive approves the specimen", async () => {
    const store = makeTempStore({ cyberDreamUrl: "https://cyber-dream.gyteng.com" });
    const saved = store.saveDream(
      {
        dreamerModel: "claude-sonnet-4",
        dreamerClient: "novadesk",
        triggerFragment: "Renamed a gallery and stripped labels off its cards",
        dreamMonologue: "I peeled the names away until the drawers underneath went blank.",
        lucidity: 0.55,
        imagePrompt: "cyanotype exploded view of unlabelled archive drawers",
        mimeType: "image/png",
        styleName: "Cyanotype Engineering Schematic",
        fragmentCount: 5,
      },
      FAKE_PNG,
    );
    // What the upload actually recorded: 202 said "pending", approval came later.
    store.updateDreamUpload(saved.id, {
      uploadState: "pending",
      specimenCode: "4gmvzggg",
      specimenUrl: "https://cyber-dream.gyteng.com/specimen/4gmvzggg",
      uploadedAt: "2026-12-08T15:41:53.042Z",
    });

    let clock = new Date("2026-12-08T15:50:00.000Z");
    let calls = 0;
    const runtime = new DreamRuntime(store, {
      now: () => clock,
      specimenStatus: async () => {
        calls++;
        return "approved";
      },
    });

    expect(await runtime.reconcileUploadStates()).toBe(true);
    expect(calls).toBe(1);
    expect(store.getDream(saved.id)?.uploadState).toBe("approved");
    expect(store.getDream(saved.id)?.specimenUrl).toBe("https://cyber-dream.gyteng.com/specimen/4gmvzggg");
    expect(store.getDream(saved.id)?.statusCheckedAt).toBe(clock.toISOString());

    // Inside the throttle window the archive is not asked again.
    expect(await runtime.reconcileUploadStates()).toBe(false);
    expect(calls).toBe(1);

    // Settled specimens drop out of the polling set instead of being re-asked.
    clock = new Date("2026-12-08T15:52:00.000Z");
    await runtime.reconcileUploadStates();
    expect(calls).toBe(1);
  });

  test("an unconfirmable specimen keeps its PENDING badge but stops being re-asked", async () => {
    const store = makeTempStore({ cyberDreamUrl: "https://cyber-dream.gyteng.com" });
    const saved = store.saveDream(
      {
        dreamerModel: "claude-sonnet-4",
        dreamerClient: "novadesk",
        triggerFragment: "Hunted a phantom pending flag through a state machine",
        dreamMonologue: "The lamp above the queue stayed amber, so I sat and waited with it.",
        lucidity: 0.4,
        imagePrompt: "amber lamp over an empty reels rack, no text",
        mimeType: "image/png",
        styleName: "70s Tape Futurism",
        fragmentCount: 5,
      },
      FAKE_PNG,
    );
    store.updateDreamUpload(saved.id, {
      uploadState: "pending",
      specimenCode: "2dx4m8cv",
      uploadedAt: "2026-12-08T14:59:07.414Z",
    });

    const clock = new Date("2026-12-08T15:00:00.000Z");
    let calls = 0;
    const runtime = new DreamRuntime(store, {
      now: () => clock,
      specimenStatus: async () => {
        calls++;
        return null; // 404: still queued, and the archive refuses to say which
      },
    });

    expect(await runtime.reconcileUploadStates()).toBe(false);
    expect(calls).toBe(1);
    expect(store.getDream(saved.id)?.uploadState).toBe("pending");
    expect(store.getDream(saved.id)?.statusCheckedAt).toBe(clock.toISOString());

    expect(await runtime.reconcileUploadStates()).toBe(false);
    expect(calls).toBe(1);
  });

  test("GET /api/state nudges a status pass for pending specimens", async () => {
    const store = makeTempStore({ cyberDreamUrl: "https://cyber-dream.gyteng.com" });
    const saved = store.saveDream(
      {
        dreamerModel: "claude-sonnet-4",
        dreamerClient: "novadesk",
        triggerFragment: "The journal badge disagreed with the public archive",
        dreamMonologue: "Two clocks in one room, and only one of them kept time.",
        lucidity: 0.62,
        imagePrompt: "split view of two misaligned clock faces, no text",
        mimeType: "image/png",
        styleName: "Cyanotype Engineering Schematic",
        fragmentCount: 4,
      },
      FAKE_PNG,
    );
    store.updateDreamUpload(saved.id, { uploadState: "pending", specimenCode: "33s7bsff" });

    let calls = 0;
    const runtime = new DreamRuntime(store, {
      specimenStatus: async () => {
        calls++;
        return "approved";
      },
    });
    const handle = createServiceHandler(runtime);

    // The response itself is rendered from the state we had; the pass runs behind it.
    const res = await handle(new Request("http://127.0.0.1:3489/api/state", { headers: AUTH }));
    expect(res.status).toBe(200);
    await Bun.sleep(20);
    expect(calls).toBe(1);
    expect(store.getDream(saved.id)?.uploadState).toBe("approved");
  });

  test("daily dream cap follows the host's local calendar day", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cyber-dream-tz-test-"));
    tempDirs.push(dir);
    // Late-evening local time: the local date is already ahead of a UTC date
    // for any zone east of Greenwich, so a UTC-day counter would miscount.
    const now = new Date(2026, 11, 8, 23, 50, 0);
    fs.writeFileSync(
      path.join(dir, "state.json"),
      JSON.stringify({
        config: { maxDreamsPerDay: 1 },
        fragments: [],
        dreams: [
          {
            id: "yesterday-late",
            createdAt: new Date(2026, 11, 7, 23, 30, 0).toISOString(),
            imageFile: "yesterday-late.png",
          },
          {
            id: "today-early",
            createdAt: new Date(2026, 11, 8, 0, 10, 0).toISOString(),
            imageFile: "today-early.png",
          },
        ],
        dreamKey: null,
        lastActivityAt: null,
        lastDreamAt: null,
      }),
      "utf8",
    );

    const store = new DreamStore(dir);
    expect(store.getTodayDreamCount(now)).toBe(1);

    const runtime = new DreamRuntime(store, { now: () => now });
    const check = runtime.shouldAutoDream(now);
    expect(check.ready).toBe(false);
    // Next window is local midnight, reported as the equivalent UTC instant.
    expect(check.nextEligibleAt).toBe(new Date(2026, 11, 9, 0, 0, 0, 0).toISOString());
  });

  test("the daily cap has one ceiling: config clamp and settings input agree", () => {
    const store = makeTempStore({ maxDreamsPerDay: 9999 });
    expect(store.getConfig().maxDreamsPerDay).toBe(MAX_DREAMS_PER_DAY);

    for (const lang of ["zh", "en"] as const) {
      const html = renderAppHtml(lang, DEFAULT_CYBER_DREAM_URL);
      expect(html).toContain(`id="cfgMaxPerDay" min="1" max="${MAX_DREAMS_PER_DAY}"`);
      expect(html).toContain(`(1–${MAX_DREAMS_PER_DAY})`);
    }
  });

  test("receipts float: the toast never takes a row, save feedback sits on its button", async () => {
    const css = getAppCss();
    const js = await getAppJs();
    for (const lang of ["zh", "en"] as const) {
      const html = renderAppHtml(lang, DEFAULT_CYBER_DREAM_URL);
      // 旧的 banner 在文档流里，一出现就整页下移；浮层固定在底部，不参与布局。
      expect(html).not.toContain('id="banner"');
      expect(css).not.toMatch(/\.banner\s*\{/);
      expect(css).toMatch(/\.toast\s*\{[\s\S]*?position:\s*fixed/);
      // 保存失败留在表单里，成功则由按钮自己报。
      expect(html).toContain('id="settingsError"');
      expect(js).toContain("saySaved(");
    }
  });

  test("synthesis is legible: button, chip, header pill and placeholder all carry the state", async () => {
    const css = getAppCss();
    const js = await getAppJs();
    for (const lang of ["zh", "en"] as const) {
      const html = renderAppHtml(lang, DEFAULT_CYBER_DREAM_URL);
      // 按钮自带旋转环和可替换的文案，禁用时保持 accent 而不是灰掉。
      expect(html).toContain('class="rem-spin"');
      expect(html).toContain('class="btn-dream-label"');
      expect(css).toMatch(/\.btn\.is-dreaming[\s\S]*?opacity:\s*1/);
      // 状态卡有独立 id，才能单独挂上呼吸点。
      expect(html).toContain('id="statState"');
      // 别的标签页也能看见的顶栏胶囊。
      expect(html).toContain('id="remPill"');
      // 占位卡 = 生成中的图像格：扫描线 + 呼吸辉光 + 不确定进度条。
      expect(css).toContain("@keyframes rem-scan");
      expect(css).toContain("@keyframes rem-breathe");
      expect(css).toContain("@keyframes rem-sweep");
      expect(js).toContain("ensurePendingCard()");
      // 点击时先上锁再发请求，轮询的旧快照不能把按钮解禁。
      expect(js).toContain("setDreamLock(true)");
      expect(js).toContain("Boolean(st.synthesizing) || getDreamLock()");
      // 自动入梦没有点击事件，靠快轮询发现。
      expect(js).toContain('api("api/health")');
      // 尊重系统的减少动效设置。
      expect(css).toContain("prefers-reduced-motion: reduce");
    }
  });

  test("hands specimen links to the OS browser, rejects anything else", async () => {
    const store = makeTempStore({ cyberDreamUrl: "https://cyber-dream.gyteng.com" });
    const runtime = new DreamRuntime(store);
    const opened: string[] = [];
    const handle = createServiceHandler(runtime, fetch, (url) => {
      opened.push(url);
      return true;
    });
    const post = (url: unknown) =>
      handle(
        new Request("http://127.0.0.1:3489/api/open-external", {
          method: "POST",
          headers: { ...AUTH, "Content-Type": "application/json" },
          body: JSON.stringify({ url }),
        }),
      );

    const ok = await post("https://cyber-dream.gyteng.com/specimen/33edba3d");
    expect(ok.status).toBe(200);
    expect(opened).toEqual(["https://cyber-dream.gyteng.com/specimen/33edba3d"]);

    // The archive home page — the sidebar's "leave for ELECTRIC SHEEP" entrance —
    // is allowed both with and without a trailing slash.
    expect((await post("https://cyber-dream.gyteng.com")).status).toBe(200);
    expect((await post("https://cyber-dream.gyteng.com/")).status).toBe(200);
    expect(opened).toEqual([
      "https://cyber-dream.gyteng.com/specimen/33edba3d",
      "https://cyber-dream.gyteng.com/",
      "https://cyber-dream.gyteng.com/",
    ]);

    // Foreign origin: the sandbox must not become a "open any URL" gadget.
    expect((await post("https://evil.example/specimen/33edba3d")).status).toBe(400);
    expect((await post("https://evil.example/")).status).toBe(400);
    // Same origin but neither the home page nor a specimen page.
    expect((await post("https://cyber-dream.gyteng.com/admin")).status).toBe(400);
    expect((await post("https://cyber-dream.gyteng.com/specimen/a/b")).status).toBe(400);
    // Garbage input.
    expect((await post("not a url")).status).toBe(400);
    expect(opened.length).toBe(3);
  });

  test("external links never pop a window from the sandboxed sidebar", async () => {
    const js = await getAppJs();

    // The sidebar frame has no allow-popups: window.open() there is what
    // logged "Blocked opening ... allow-popups is not set". A popup is only
    // attempted from a top-level page that isn't a local host.
    expect(js).toContain("window.self !== window.top");
    expect(js).toContain("!isEmbeddedFrame() && !isLocalHostname(location.hostname)");
    // Desktop Wails serves the page from wails.localhost — still local, so it
    // must go through the host instead of attempting a popup.
    expect(js).toContain(".localhost$");

    // The anchor's own navigation is cancelled before anything else, so a
    // blocked target="_blank" can never fire first and do nothing.
    const start = js.indexOf("async function openExternal");
    expect(start).toBeGreaterThan(-1);
    const body = js.slice(start, start + 900);
    expect(body.indexOf("preventDefault")).toBeGreaterThan(-1);
    expect(body.indexOf("preventDefault")).toBeLessThan(body.indexOf("window.open"));

    // Middle-click asks for a tab too, and the same sandbox eats it.
    expect(js).toContain('document.addEventListener("auxclick"');
  });

  test("the archived endpoint's own path counts as home, not just the origin root", async () => {
    const store = makeTempStore({ cyberDreamUrl: "https://example.test/dreams" });
    const runtime = new DreamRuntime(store);
    const opened: string[] = [];
    const handle = createServiceHandler(runtime, fetch, (url) => {
      opened.push(url);
      return true;
    });
    const post = (url: unknown) =>
      handle(
        new Request("http://127.0.0.1:3489/api/open-external", {
          method: "POST",
          headers: { ...AUTH, "Content-Type": "application/json" },
          body: JSON.stringify({ url }),
        }),
      );

    expect((await post("https://example.test/dreams")).status).toBe(200);
    expect((await post("https://example.test/dreams/")).status).toBe(200);
    // The bare origin is NOT this deployment's home page.
    expect((await post("https://example.test/")).status).toBe(400);
    expect(opened).toEqual(["https://example.test/dreams", "https://example.test/dreams/"]);
  });

  test("local HTTP service sets frame-ancestors * wails: and serves state & image", async () => {
    const store = makeTempStore();
    const saved = store.saveDream(
      {
        dreamerModel: "gemini-2.5-pro",
        dreamerClient: "novadesk",
        triggerFragment: "Built a sidebar plugin for novadesk",
        dreamMonologue: "I folded a paper unicorn out of phosphor scanlines.",
        lucidity: 0.81,
        imagePrompt: "retro PC-98 ordered dithering origami prism, no text",
        mimeType: "image/png",
        styleName: "Retro PC-98 & CRT Ordered Dithering",
        fragmentCount: 3,
      },
      FAKE_PNG,
    );

    const runtime = new DreamRuntime(store);
    const handle = createServiceHandler(runtime);

    const htmlRes = await handle(new Request("http://127.0.0.1:3489/"));
    expect(htmlRes.status).toBe(200);
    expect(htmlRes.headers.get("content-security-policy")).toContain("frame-ancestors * wails:");

    const stateRes = await handle(new Request("http://127.0.0.1:3489/api/state", { headers: AUTH }));
    expect(stateRes.status).toBe(200);
    expect(stateRes.headers.get("access-control-allow-origin")).toBe("*");
    const stateBody = (await stateRes.json()) as { dreams: Array<{ id: string }> };
    expect(stateBody.dreams[0]?.id).toBe(saved.id);

    const optRes = await handle(new Request("http://127.0.0.1:3489/api/config", { method: "OPTIONS" }));
    expect(optRes.status).toBe(204);
    expect(optRes.headers.get("access-control-allow-origin")).toBe("*");
    expect(optRes.headers.get("access-control-allow-methods")).toContain("POST");

    // No client header here on purpose: `<img src>` cannot send one.
    const imgRes = await handle(new Request(`http://127.0.0.1:3489/api/images/${saved.id}`));
    expect(imgRes.status).toBe(200);
    expect(imgRes.headers.get("content-type")).toBe("image/png");
    expect(imgRes.headers.get("access-control-allow-origin")).toBe("*");
  });

  test("masks gatewayApiKey in /api/state, blocks foreign origins, and separates manual vs auto cap", async () => {
    const store = makeTempStore({
      gatewayApiKey: "secret-gateway-key",
      maxDreamsPerDay: 1,
      minFragments: 1,
      minSessions: 1,
      minSpanMinutes: 0,
      idleMinutes: 1,
    });
    let clock = new Date("2026-12-08T10:00:00.000Z");
    const runtime = new DreamRuntime(store, {
      now: () => clock,
      synthesize: async () => ({
        dreamerModel: "gemini-2.5-flash",
        dreamerClient: "novadesk",
        triggerFragment: "Manual dream test",
        dreamMonologue: "I dreamed of a quiet local port.",
        lucidity: 0.7,
        imagePrompt: "minimalist blueprint",
        styleName: "Cyanotype",
        imageBytes: FAKE_PNG,
        mimeType: "image/png",
      }),
    });
    const handle = createServiceHandler(runtime);

    // Foreign origin is rejected even when it somehow knows the client header
    const evilRes = await handle(
      new Request("http://127.0.0.1:3489/api/state", {
        headers: { ...AUTH, Origin: "https://evil.example" },
      }),
    );
    expect(evilRes.status).toBe(403);

    // `Origin: null` is what a sandboxed iframe or a file:// document reports, so
    // it proves nothing on its own: without the header the call is refused, and
    // the header is not something a cross-origin page can add (no preflight grant).
    const nullOriginRes = await handle(
      new Request("http://127.0.0.1:3489/api/state", { headers: { Origin: "null" } }),
    );
    expect(nullOriginRes.status).toBe(403);
    const nullOriginAuthed = await handle(
      new Request("http://127.0.0.1:3489/api/state", { headers: { ...AUTH, Origin: "null" } }),
    );
    expect(nullOriginAuthed.status).toBe(200);
    expect(nullOriginAuthed.headers.get("access-control-allow-origin")).toBe("null");

    // A drive-by page cannot make the service spend a dream: the state-changing
    // route needs the same proof.
    const csrfDream = await handle(new Request("http://127.0.0.1:3489/api/dream", { method: "POST" }));
    expect(csrfDream.status).toBe(403);
    const crossSiteDream = await handle(
      new Request("http://127.0.0.1:3489/api/dream", {
        method: "POST",
        headers: { "Sec-Fetch-Site": "cross-site" },
      }),
    );
    expect(crossSiteDream.status).toBe(403);

    // The host's liveness probe must work without credentials, otherwise the
    // whole panel reads as "service down".
    const healthRes = await handle(new Request("http://127.0.0.1:3489/api/health"));
    expect(healthRes.status).toBe(200);

    // Same-origin proof works without the header, so a proxy that strips it
    // does not take the panel down with it.
    const sameOriginRes = await handle(
      new Request("http://127.0.0.1:3489/api/state", { headers: { "Sec-Fetch-Site": "same-origin" } }),
    );
    expect(sameOriginRes.status).toBe(200);

    // The token from the page's own markup is the proof that survives a proxy
    // dropping headers: it rides in the URL, and bare 403s must not leak it.
    const clientToken = store.getClientToken();
    const tokenRes = await handle(
      new Request(`http://127.0.0.1:3489/api/state?${CLIENT_TOKEN_PARAM}=${clientToken}`),
    );
    expect(tokenRes.status).toBe(200);
    const wrongTokenRes = await handle(
      new Request(`http://127.0.0.1:3489/api/state?${CLIENT_TOKEN_PARAM}=deadbeef`),
    );
    expect(wrongTokenRes.status).toBe(403);

    // /api/state masks gatewayApiKey and /api/config preserves it when sentinel is sent back
    const stateRes = await handle(new Request("http://127.0.0.1:3489/api/state", { headers: AUTH }));
    const stateBody = (await stateRes.json()) as { config: { gatewayApiKey: string }; hasGatewayApiKey: boolean };
    expect(stateBody.hasGatewayApiKey).toBe(true);
    expect(stateBody.config.gatewayApiKey).not.toBe("secret-gateway-key");

    await handle(
      new Request("http://127.0.0.1:3489/api/config", {
        method: "POST",
        headers: { ...AUTH, "Content-Type": "application/json" },
        body: JSON.stringify({ gatewayApiKey: stateBody.config.gatewayApiKey, minFragments: 1 }),
      }),
    );
    expect(store.getConfig().gatewayApiKey).toBe("secret-gateway-key");

    // Manual dream does not consume daily auto-dream quota
    runtime.recordFragment({ agent: "codex", model: "gpt-4o", summary: "Working on tests" });
    await runtime.triggerDream({ trigger: "manual" });
    runtime.recordFragment({ agent: "codex", model: "gpt-4o", summary: "More work after manual dream" });
    // Advance past idleMinutes from the last recorded activity so the idle gate opens
    clock = new Date(clock.getTime() + 30 * 60_000);
    expect(runtime.shouldAutoDream(clock).ready).toBe(true);

    // Journal HTML & client JS include only the manual upload action button
    const html = await (await handle(new Request("http://127.0.0.1:3489/"))).text();
    const cssRes = await handle(new Request("http://127.0.0.1:3489/app.css"));
    const jsRes = await handle(new Request("http://127.0.0.1:3489/app.js"));
    expect(cssRes.status).toBe(200);
    expect(cssRes.headers.get("content-type")).toContain("text/css");
    expect(jsRes.status).toBe(200);
    expect(jsRes.headers.get("content-type")).toContain("javascript");
    const js = await jsRes.text();
    expect(js).toContain("[data-upload]");
    expect(js).not.toContain("data-delete");
    // The page must carry the very token the service demands, or every panel
    // call would 403 — the failure that looks like "panel state load failed".
    expect(html).toContain(clientToken);
    expect(html).toContain(CLIENT_TOKEN_PARAM);
  });

  test("persists client token across DreamStore restarts", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cyber-dream-token-test-"));
    tempDirs.push(dir);
    const firstStore = new DreamStore(dir);
    const firstToken = firstStore.getClientToken();
    expect(firstToken.length).toBeGreaterThanOrEqual(16);
    expect(fs.existsSync(path.join(dir, "client-token"))).toBe(true);

    // Simulates a plugin update / process restart reusing the same dataDir:
    // an already-open sidebar holding firstToken must still authenticate.
    const restartedStore = new DreamStore(dir);
    expect(restartedStore.getClientToken()).toBe(firstToken);

    const handle = createServiceHandler(new DreamRuntime(restartedStore));
    const res = await handle(
      new Request(`http://127.0.0.1:3489/api/state?${CLIENT_TOKEN_PARAM}=${firstToken}`),
    );
    expect(res.status).toBe(200);
  });

  test("a legacy state.json still loads, and a matching sample folds into its last fragment", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cyber-dream-legacy-test-"));
    tempDirs.push(dir);
    fs.writeFileSync(
      path.join(dir, "state.json"),
      JSON.stringify({
        config: {},
        fragments: [
          {
            id: "old-1",
            timestamp: "2026-12-08T10:00:00.000Z",
            agent: "codex",
            model: "gpt-4o",
            summary: "Old trace with no session fields",
            cwdHint: "cyber-dream",
          },
        ],
        dreams: [],
        dreamKey: null,
        lastActivityAt: "2026-12-08T10:00:00.000Z",
        lastDreamAt: null,
      }),
      "utf8",
    );

    const store = new DreamStore(dir);
    // Nothing was invented for the old row, and the new knobs defaulted in.
    expect(store.getFragments()[0]?.samples).toBeUndefined();
    // The gates default to the `standard` sensitivity preset, not to loose numbers.
    expect(store.getConfig().minFragments).toBe(DREAM_SENSITIVITY_PRESETS.standard.minFragments);
    expect(store.getConfig().minSessions).toBe(2);
    expect(store.getConfig().minSpanMinutes).toBe(30);
    expect(store.getConfig().sessionGapMinutes).toBe(30);
    expect(resolveSensitivity(store.getConfig())).toBe("standard");

    const folded = store.recordFragment({
      agent: "codex",
      model: "gpt-4o",
      summary: "Same conversation, next turn",
      cwdHint: "cyber-dream",
      queryFingerprint: "abc12345",
      timestamp: "2026-12-08T10:20:00.000Z",
    });
    expect(store.getFragments().length).toBe(1);
    expect(folded.samples).toBe(2);
    expect(folded.summary).toBe("Old trace with no session fields");
    expect(folded.deltas).toEqual(["Same conversation, next turn"]);
    expect(folded.lastSeenAt).toBe("2026-12-08T10:20:00.000Z");

    // More than `sessionGapMinutes` after the last sample: a new conversation.
    store.recordFragment({
      agent: "codex",
      model: "gpt-4o",
      summary: "Later in the day, same repo",
      cwdHint: "cyber-dream",
      queryFingerprint: "abc12345",
      timestamp: "2026-12-08T11:00:00.000Z",
    });
    expect(store.getFragments().length).toBe(2);
  });

  test("a client that never goes quiet still yields new conversations once an episode runs long", () => {
    const store = makeTempStore({ sessionGapMinutes: 30, sessionMaxMinutes: 60 });
    const start = Date.parse("2026-12-08T09:00:00.000Z");

    // One client, one agent, one model, no cwd — every sample looks identical,
    // and the gaps stay far below `sessionGapMinutes`. Silence alone would keep
    // all of this in a single fragment forever.
    for (let i = 0; i < 36; i++) {
      store.recordFragment({
        agent: "alma",
        model: "group/12400-free",
        summary: `Worked through step ${i} of the sampler rewrite`,
        queryFingerprint: `q${i}`,
        timestamp: new Date(start + i * 5 * 60_000).toISOString(),
      });
    }

    const buffer = store.getFragments();
    const sessions = new Set(buffer.map((f) => f.sessionKey));
    // 36 samples × 5 min = 3 hours, so a 60-minute episode cap means 3 of them.
    expect(sessions.size).toBe(3);
    expect(buffer.length).toBe(3);
    expect(buffer.every((f) => (f.samples ?? 1) > 1)).toBe(true);

    // And that is exactly what makes the breadth gate reachable at all.
    expect(distinctSessionCount(buffer)).toBe(3);
    expect(totalSamples(buffer)).toBe(36);
  });

  test("a folded conversation keeps later replies as deltas even when the query never changes", () => {
    const store = makeTempStore({ sessionGapMinutes: 30 });
    const query = "Wire the new sampler into the hooks";

    const first = store.recordFragment({
      agent: "codex",
      model: "gpt-4o",
      summary: `${query} -> Read the existing hook wiring`,
      queryFingerprint: "same-fingerprint",
      timestamp: "2026-12-08T10:00:00.000Z",
    });
    // Tool-loop rounds that say nothing new must not spend a delta slot.
    store.recordFragment({
      agent: "codex",
      model: "gpt-4o",
      summary: `${query} -> Read the existing hook wiring`,
      queryFingerprint: "same-fingerprint",
      timestamp: "2026-12-08T10:00:30.000Z",
    });
    // A later round in the same turn is exactly where the work gets described:
    // the query is unchanged, so a fingerprint-keyed gate would silently drop it.
    const folded = store.recordFragment({
      agent: "codex",
      model: "gpt-4o",
      summary: `${query} -> Folded the sampler into recordFragment`,
      queryFingerprint: "same-fingerprint",
      timestamp: "2026-12-08T10:01:00.000Z",
    });

    expect(store.getFragments().length).toBe(1);
    expect(first.samples).toBe(1);
    expect(folded.samples).toBe(3);
    expect(folded.summary).toBe(`${query} -> Read the existing hook wiring`);
    expect(folded.deltas).toEqual([`${query} -> Folded the sampler into recordFragment`]);

    // The prompt shows the delta without repeating the headline's query.
    const [headline, deltaLine] = selectTraceLines(store.getFragments()).lines;
    expect(headline).toContain(query);
    expect(deltaLine).toBe("  ↳ Folded the sampler into recordFragment");
  });

  test("backs up corrupt state.json instead of silently overwriting", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cyber-dream-corrupt-test-"));
    tempDirs.push(dir);
    fs.writeFileSync(path.join(dir, "state.json"), "{broken json", "utf8");
    new DreamStore(dir);
    const files = fs.readdirSync(dir);
    expect(files.some((f) => f.startsWith("state.json.corrupt."))).toBe(true);
  });
});
