import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import * as pluginModule from "../index.mjs";
import { UPdreamPlugin, _internal } from "../index.mjs";

function makeJwt(payloadObj) {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(JSON.stringify(payloadObj)).toString("base64url");
  return `${header}.${payload}.fakesig`;
}

function futureJwt(secondsFromNow = 3600, extra = {}) {
  return makeJwt({
    sub: "user_1001",
    exp: Math.floor(Date.now() / 1000) + secondsFromNow,
    ...extra,
  });
}

async function startFakeUPdreamServer(t) {
  const state = {
    requests: [],
    validAccessToken: futureJwt(3600, { ver: 1 }),
    validRefreshToken: makeJwt({ sub: "user_1001", type: "refresh", exp: Math.floor(Date.now() / 1000) + 86400, ver: 1 }),
    rotatedAccessToken: futureJwt(7200, { ver: 2 }),
    rotatedRefreshToken: makeJwt({ sub: "user_1001", type: "refresh", exp: Math.floor(Date.now() / 1000) + 172800, ver: 2 }),
    refreshCount: 0,
    projects: [],
    nextProjectId: 9001,
    nodes: new Map(),
    nextNodeId: 5001,
    tasks: new Map(),
    nextTaskId: 7001,
    customHandler: null,
  };

  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) {
      chunks.push(chunk);
    }
    const rawBody = Buffer.concat(chunks);
    const url = new URL(req.url, "http://127.0.0.1");

    let parsedBody = null;
    const contentType = req.headers["content-type"] || "";
    if (contentType.includes("application/json") && rawBody.length > 0) {
      try {
        parsedBody = JSON.parse(rawBody.toString("utf8"));
      } catch {
        parsedBody = null;
      }
    }

    const record = {
      method: req.method,
      pathname: url.pathname,
      searchParams: Object.fromEntries(url.searchParams.entries()),
      headers: req.headers,
      rawBody,
      body: parsedBody,
    };
    state.requests.push(record);

    const sendJson = (status, data) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(data));
    };

    if (state.customHandler) {
      const handled = await state.customHandler(record, sendJson, state);
      if (handled !== false) return;
    }

    // Public image download route for upload_image URL tests
    if (req.method === "GET" && url.pathname === "/public/sample.png") {
      const pngBytes = Buffer.from([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
        0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
      ]);
      res.writeHead(200, {
        "Content-Type": "image/png",
        "Content-Length": String(pngBytes.length),
      });
      res.end(pngBytes);
      return;
    }

    // Auth refresh endpoint
    if (req.method === "POST" && url.pathname === "/api/auth/refresh") {
      if (!parsedBody || parsedBody.refresh_token !== state.validRefreshToken) {
        sendJson(401, { detail: `Invalid refresh_token: ${parsedBody?.refresh_token}` });
        return;
      }
      state.refreshCount += 1;
      state.validAccessToken = state.rotatedAccessToken;
      state.validRefreshToken = state.rotatedRefreshToken;
      sendJson(200, {
        access_token: state.validAccessToken,
        refresh_token: state.validRefreshToken,
      });
      return;
    }

    // All other /api/* endpoints require valid Bearer token
    const authHeader = req.headers.authorization || "";
    if (authHeader !== `Bearer ${state.validAccessToken}`) {
      sendJson(401, { detail: "Unauthorized token", header_seen: authHeader });
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/auth/me") {
      sendJson(200, {
        id: 1001,
        nickname: "Kasen_13812345678",
        phone: "13812345678",
        email: "secret@example.com",
        avatar: "https://boss.hdslb.com/updream/avatar/u1001.png",
      });
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/user/account") {
      sendJson(200, {
        data: {
          balance_credits: "1280.50",
          permanent_credits: "1000.00",
          temporary_credits: "280.50",
          frozen_credits: "0.00",
          today_credits: "30.00",
          month_credits: "210.00",
          membership: "pro",
          membership_end_at: "2027-01-01T00:00:00Z",
        },
      });
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/member/status") {
      sendJson(200, {
        tier: "pro",
        memberships: [{ membership_id: "m_1", tier: "pro", status: "ACTIVE" }],
      });
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/ai/video-models") {
      sendJson(200, {
        user_tier: "pro",
        confirm_model_ids: ["wonder-ultra"],
        models: [
          { id: "sed2-5", name: "Seedance 2.5", available: true, extra_internal: "ignored" },
          { id: "sed2", name: "Seedance 2.0", available: true },
        ],
      });
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/ai/models") {
      sendJson(200, {
        user_tier: "max",
        confirm_model_ids: ["gpt-image-2-6-sunburst"],
        models: [
          {
            value: "qwen-image-3.0",
            label: "Qwen Image 3.0",
            display_mode: true,
            min_tier: "origin",
            supports_image: true,
            max_reference_images: 3,
            min_images: 1,
            max_images: 4,
            ratios: ["1:1", "16:9", "9:16"],
            default_ratio: "1:1",
            resolutions: ["1K", "2K"],
            default_resolution: "2K",
          },
          {
            value: "gpt-image-2-6-sunburst",
            label: "画境 2.6 (专业版)",
            display_mode: true,
            min_tier: "pro",
            supports_image: true,
            max_reference_images: 16,
            min_images: 1,
            max_images: 10,
            ratios: ["auto", "1:1", "16:9", "9:16"],
            default_ratio: "1:1",
            resolutions: ["1K", "2K", "4K"],
            default_resolution: "1K",
            qualities: ["low", "medium", "high", "xhigh", "max"],
            default_quality: "high",
            supports_transparency: true,
            output_formats: ["png", "jpeg", "webp", "gif"],
          },
        ],
      });
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/upload/image") {
      if (!contentType.includes("multipart/form-data")) {
        sendJson(400, { detail: "Expected multipart/form-data" });
        return;
      }
      const folder = url.searchParams.get("folder") || "image";
      sendJson(200, {
        url: `https://boss.hdslb.com/updream/${folder}/2026/11/uploaded_frame_m1e0.png@320w_180h_1e_1c.webp`,
      });
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/credit/estimate") {
      sendJson(200, {
        estimated_credits: 15,
        list_price_credits: 30,
      });
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/projects") {
      sendJson(200, {
        projects: state.projects,
        total: state.projects.length,
      });
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/projects") {
      const proj = {
        project_id: state.nextProjectId++,
        name: parsedBody?.name || "未命名项目",
      };
      state.projects.push(proj);
      sendJson(200, proj);
      return;
    }

    const nodeCreateMatch = url.pathname.match(/^\/api\/canvas-nodes\/project\/([^/]+)$/);
    if (req.method === "POST" && nodeCreateMatch) {
      const nodeId = state.nextNodeId++;
      const node = {
        id: nodeId,
        project_id: nodeCreateMatch[1],
        ...parsedBody,
        task_status: "idle",
      };
      state.nodes.set(String(nodeId), node);
      sendJson(200, node);
      return;
    }

    const nodeGetMatch = url.pathname.match(/^\/api\/canvas-nodes\/([^/]+)$/);
    if (req.method === "GET" && nodeGetMatch) {
      const node = state.nodes.get(nodeGetMatch[1]);
      if (!node) {
        sendJson(404, { detail: "Node not found" });
        return;
      }
      sendJson(200, node);
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/ai/generate-video/async") {
      const taskId = `task_${state.nextTaskId++}`;
      state.tasks.set(taskId, {
        task_id: taskId,
        status: "pending",
        progress: 10,
        payload: parsedBody,
        request_id: `req_${taskId}`,
      });
      sendJson(200, {
        task_id: taskId,
        status: "pending",
      });
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/ai/generate-image/async") {
      const taskId = `img_task_${state.nextTaskId++}`;
      state.tasks.set(taskId, {
        task_id: taskId,
        model_name: parsedBody?.model_name,
        status: "pending",
        progress: 10,
        payload: parsedBody,
        request_id: `req_${taskId}`,
      });
      sendJson(200, {
        task_id: taskId,
        status: "pending",
      });
      return;
    }

    const taskCancelMatch = url.pathname.match(/^\/api\/ai\/task\/([^/]+)\/cancel$/);
    if (req.method === "POST" && taskCancelMatch) {
      const taskId = decodeURIComponent(taskCancelMatch[1]);
      const task = state.tasks.get(taskId);
      if (task) task.status = "cancelled";
      sendJson(200, { status: "cancelled" });
      return;
    }

    const taskGetMatch = url.pathname.match(/^\/api\/ai\/task\/([^/]+)$/);
    if (req.method === "GET" && taskGetMatch) {
      const taskId = decodeURIComponent(taskGetMatch[1]);
      const task = state.tasks.get(taskId);
      if (!task) {
        sendJson(404, { detail: "Task not found" });
        return;
      }
      sendJson(200, task);
      return;
    }

    sendJson(404, { detail: `Unhandled route ${req.method} ${url.pathname}` });
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  const origin = `http://127.0.0.1:${addr.port}`;
  const baseUrl = `${origin}/api`;

  const tempDir = await mkdtemp(join(tmpdir(), "updream-plugin-test-"));
  const tokenFile = join(tempDir, "novadesk", "updream-tokens.json");

  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await rm(tempDir, { recursive: true, force: true });
  });

  return { server, origin, baseUrl, tempDir, tokenFile, state };
}

test("index.mjs exports only the plugin function and _internal object, and all tools match NovaDesk's schema rules", async (t) => {
  const f = await startFakeUPdreamServer(t);

  // Every exported function in index.mjs is invoked by NovaDesk as a plugin;
  // verify only UPdreamPlugin is exported as a function and _internal is an object.
  const exportedFunctions = Object.entries(pluginModule).filter(([, v]) => typeof v === "function");
  assert.equal(exportedFunctions.length, 1, "index.mjs must export exactly one plugin function");
  assert.equal(exportedFunctions[0][0], "UPdreamPlugin");
  assert.equal(typeof _internal, "object");
  assert.notEqual(_internal, null);

  const hooks = await UPdreamPlugin(
    { directory: f.tempDir },
    {
      baseUrl: f.baseUrl,
      accessToken: f.state.validAccessToken,
      refreshToken: f.state.validRefreshToken,
      tokenFile: f.tokenFile,
    }
  );

  assert.ok(hooks && typeof hooks.tool === "object");
  const toolNames = Object.keys(hooks.tool);
  assert.deepEqual(toolNames, [
    "account",
    "list_video_models",
    "list_image_models",
    "upload_image",
    "estimate_credits",
    "create_video",
    "create_image",
    "get_task",
    "wait_task",
    "cancel_task",
  ]);

  const nameRegex = /^[A-Za-z0-9_-]{1,48}$/;
  for (const [name, def] of Object.entries(hooks.tool)) {
    assert.match(name, nameRegex, `Tool name ${name} must match ^[A-Za-z0-9_-]{1,48}$`);
    assert.equal(typeof def.description, "string", `${name} must have a string description`);
    assert.ok(def.description.length > 20, `${name} description should be informative`);
    assert.ok(def.args && typeof def.args === "object", `${name} must have an args schema object`);
    assert.equal(def.args.type, "object", `${name} args.type must be 'object'`);
    assert.equal(typeof def.args.properties, "object", `${name} args.properties must be an object`);
    assert.equal(typeof def.execute, "function", `${name} must have an execute function`);
  }
});

test("missing credentials return a clear configuration error while static list_video_models works offline", async (t) => {
  const f = await startFakeUPdreamServer(t);
  const savedAccess = process.env.UPDREAM_ACCESS_TOKEN;
  const savedRefresh = process.env.UPDREAM_REFRESH_TOKEN;
  const savedTokenFile = process.env.UPDREAM_TOKEN_FILE;
  delete process.env.UPDREAM_ACCESS_TOKEN;
  delete process.env.UPDREAM_REFRESH_TOKEN;
  delete process.env.UPDREAM_TOKEN_FILE;
  t.after(() => {
    if (savedAccess !== undefined) process.env.UPDREAM_ACCESS_TOKEN = savedAccess;
    if (savedRefresh !== undefined) process.env.UPDREAM_REFRESH_TOKEN = savedRefresh;
    if (savedTokenFile !== undefined) process.env.UPDREAM_TOKEN_FILE = savedTokenFile;
  });

  const hooks = await UPdreamPlugin(
    {},
    {
      baseUrl: f.baseUrl,
      tokenFile: join(f.tempDir, "nonexistent-tokens.json"),
    }
  );

  // Static list_video_models works without credentials
  const seedanceOnly = await hooks.tool.list_video_models.execute({});
  assert.equal(seedanceOnly.models.length, 7);
  const allModels = await hooks.tool.list_video_models.execute({ all_models: true });
  assert.equal(allModels.models.length, 31);

  // API tools reject with clear instructions explaining how to configure
  await assert.rejects(
    () => hooks.tool.account.execute({}),
    /UPdream credentials are not configured.*UPDREAM_ACCESS_TOKEN/i
  );
});

test("auth headers, workspace header, cookie header, response unwrapping, and account PII redaction", async (t) => {
  const f = await startFakeUPdreamServer(t);
  const hooks = await UPdreamPlugin(
    {},
    {
      baseUrl: f.baseUrl,
      accessToken: f.state.validAccessToken,
      refreshToken: f.state.validRefreshToken,
      cookie: "buvid3=fake_cookie_val",
      workspace: "team:888",
      tokenFile: f.tokenFile,
    }
  );

  const res = await hooks.tool.account.execute({}, { abort: AbortSignal.timeout(5000) });

  assert.equal(res.user.id, 1001);
  assert.equal(res.user.phone, "[REDACTED]");
  assert.equal(res.user.email, "[REDACTED]");
  assert.doesNotMatch(JSON.stringify(res), /13812345678/);
  assert.doesNotMatch(JSON.stringify(res), /secret@example\.com/);
  assert.equal(res.credits.balance_credits, "1280.50");
  assert.equal(res.membership.tier, "pro");

  const meReq = f.state.requests.find((r) => r.pathname === "/api/auth/me");
  assert.ok(meReq);
  assert.equal(meReq.headers.authorization, `Bearer ${f.state.validAccessToken}`);
  assert.equal(meReq.headers["accept-language"], "zh-CN");
  assert.equal(meReq.headers["x-workspace"], "team:888");
  assert.equal(meReq.headers["cache-control"], "no-cache");
  assert.equal(meReq.headers.origin, "https://www.updream.cn");
  assert.equal(meReq.headers.referer, "https://www.updream.cn/");
  assert.equal(meReq.headers.cookie, "buvid3=fake_cookie_val");
});

test("401 -> refresh -> retry with rotated token, persisted with mode 0600, and preferred over older configured token", async (t) => {
  const f = await startFakeUPdreamServer(t);
  const staleToken = futureJwt(1800, { ver: 0, note: "stale_but_not_expired_jwt" });

  const hooks = await UPdreamPlugin(
    {},
    {
      baseUrl: f.baseUrl,
      accessToken: staleToken, // Server does not accept staleToken -> returns 401
      refreshToken: f.state.validRefreshToken,
      tokenFile: f.tokenFile,
    }
  );

  const account = await hooks.tool.account.execute({});
  assert.equal(account.user.id, 1001);
  assert.equal(f.state.refreshCount, 1, "Should have refreshed exactly once");

  // Verify tokenFile was written with mode 0600 and contains rotated tokens
  const fileStat = await stat(f.tokenFile);
  assert.equal(fileStat.mode & 0o777, 0o600, "Token file must have 0600 permissions");
  const saved = JSON.parse(await readFile(f.tokenFile, "utf8"));
  assert.equal(saved.access_token, f.state.rotatedAccessToken);
  assert.equal(saved.refresh_token, f.state.rotatedRefreshToken);

  // Create a second plugin instance passing the old staleToken in options;
  // it must prefer the newer persisted token from tokenFile without needing another refresh!
  const hooks2 = await UPdreamPlugin(
    {},
    {
      baseUrl: f.baseUrl,
      accessToken: staleToken,
      refreshToken: "old_spent_refresh_token",
      tokenFile: f.tokenFile,
    }
  );
  await hooks2.tool.account.execute({});
  assert.equal(f.state.refreshCount, 1, "Second instance should use persisted rotated token without re-refreshing");
});

test("proactive refresh when access JWT expires within 60 seconds, and graceful fallback when tokenFile is unwritable", async (t) => {
  const f = await startFakeUPdreamServer(t);
  const expiringSoonToken = futureJwt(25, { ver: 1 }); // Expires in 25s (< 60s threshold)
  f.state.validAccessToken = expiringSoonToken;

  // Point tokenFile to an unwritable path (a file blocking directory creation)
  const blockerFile = join(f.tempDir, "not-a-dir");
  await writeFile(blockerFile, "file");
  const unwritableTokenFile = join(blockerFile, "subdir", "tokens.json");

  const hooks = await UPdreamPlugin(
    {},
    {
      baseUrl: f.baseUrl,
      accessToken: expiringSoonToken,
      refreshToken: f.state.validRefreshToken,
      tokenFile: unwritableTokenFile,
    }
  );

  const res = await hooks.tool.cancel_task.execute({ task_id: "task_999" });
  assert.equal(res.cancelled, true);
  assert.equal(f.state.refreshCount, 1, "Should proactively refresh before the request");
  assert.equal(f.state.requests[0].pathname, "/api/auth/refresh", "First HTTP request must be /api/auth/refresh");
  assert.equal(f.state.requests[1].pathname, "/api/ai/task/task_999/cancel");
  assert.equal(f.state.requests[1].headers.authorization, `Bearer ${f.state.rotatedAccessToken}`);
});

test("parameter validation, schema defaults, sed2-5-draft, i2v adaptive ratio, and audio->supports_audio", async (t) => {
  const f = await startFakeUPdreamServer(t);
  const hooks = await UPdreamPlugin(
    {},
    {
      baseUrl: f.baseUrl,
      accessToken: f.state.validAccessToken,
      refreshToken: f.state.validRefreshToken,
      projectId: 12345,
      tokenFile: f.tokenFile,
    }
  );

  // 1. Bad aspect_ratio for sed2-mini ('adaptive' is not allowed on sed2-mini)
  const reqCountBefore = f.state.requests.length;
  await assert.rejects(
    () =>
      hooks.tool.create_video.execute({
        prompt: "A mini test",
        model: "sed2-mini",
        aspect_ratio: "adaptive",
      }),
    /Invalid 'aspect_ratio' \("adaptive"\) for model "sed2-mini"\. Allowed values: 21:9, 16:9, 4:3, 1:1, 3:4, 9:16/
  );
  assert.equal(f.state.requests.length, reqCountBefore, "Validation failure must not send any HTTP request");

  // 2. Bad resolution for sed2-5 ('1080p' is only on wonder-ultra / sed2 / etc., not sed2-5)
  await assert.rejects(
    () =>
      hooks.tool.create_video.execute({
        prompt: "Resolution check",
        model: "sed2-5",
        resolution: "1080p",
      }),
    /Invalid 'resolution' \("1080p"\) for model "sed2-5"\. Allowed values: 480p, 720p/
  );

  // 3. Bad bitrate_mode on Seedance 2.5
  await assert.rejects(
    () =>
      hooks.tool.create_video.execute({
        prompt: "Bitrate check",
        model: "sed2-5",
        bitrate_mode: "high",
      }),
    /bitrate_mode.*not supported by model "sed2-5"/
  );

  // 4. sed2-5-draft => model_name: "sed2-5", draft: true, resolution: "480p"
  const draftRes = await hooks.tool.create_video.execute({
    prompt: "Draft mode cyberpunk street",
    model: "sed2-5-draft",
  });
  assert.equal(draftRes.model, "sed2-5-draft");
  assert.equal(draftRes.params_sent.model_name, "sed2-5");
  assert.equal(draftRes.params_sent.draft, true);
  assert.equal(draftRes.params_sent.prompt_source, "original");
  assert.equal(draftRes.params_sent.resolution, "480p");
  assert.equal(draftRes.params_sent.aspect_ratio, "16:9");
  assert.equal(draftRes.params_sent.duration, 5);
  assert.equal(draftRes.params_sent.supports_audio, true);
  assert.equal(draftRes.params_sent.output_format, "mp4");
  assert.equal(draftRes.params_sent.use_local, false);

  const lastGenReq = f.state.requests.findLast((r) => r.pathname === "/api/ai/generate-video/async");
  assert.match(lastGenReq.headers["idempotency-key"], /^video:[0-9a-f-]{36}$/i);

  // 5. i2v sets aspect_ratio: "adaptive" and audio: false -> supports_audio: false
  const i2vRes = await hooks.tool.create_video.execute({
    prompt: "Animate this frame",
    model: "sed2-5",
    first_frame: "https://boss.hdslb.com/updream/image/first.png@640w.webp",
    audio: false,
  });
  assert.equal(i2vRes.params_sent.generate_type, "i2v");
  assert.equal(i2vRes.params_sent.aspect_ratio, "adaptive");
  assert.equal(i2vRes.params_sent.supports_audio, false);
  assert.equal(i2vRes.params_sent.image, "https://boss.hdslb.com/updream/image/first.png");

  // 6. estimate_credits sends web-compatible query params
  const est = await hooks.tool.estimate_credits.execute({
    model: "sed2",
    duration: 10,
    resolution: "1080p",
    audio: false,
    reference_images: ["https://boss.hdslb.com/updream/image/r1.png"],
    reference_videos: ["https://boss.hdslb.com/updream/video/v1.mp4"],
    ref_video_seconds: 6,
    num_videos: 2,
  });
  assert.equal(est.estimated_credits, 15);
  assert.equal(est.total_estimated_credits, 30);
  assert.deepEqual(est.params_sent, {
    model_name: "sed2",
    service_type: "VIDEO",
    quantity: 10,
    quality: "1080p",
    num_ref_images: 1,
    has_sound: 0,
    has_ref_video: 1,
    ref_video_seconds: 6,
    generate_type: "ref2v",
  });
});

test("project and video canvas node auto-creation, reuse, and local image auto-upload", async (t) => {
  const f = await startFakeUPdreamServer(t);

  // Create a local dummy PNG file
  const localImgPath = join(f.tempDir, "local_frame.png");
  await writeFile(
    localImgPath,
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01, 0x02, 0x03])
  );

  const hooks = await UPdreamPlugin(
    {},
    {
      baseUrl: f.baseUrl,
      accessToken: f.state.validAccessToken,
      refreshToken: f.state.validRefreshToken,
      tokenFile: f.tokenFile,
    }
  );

  // First create_video call: should list projects (0), create "novadesk-updream" (9001),
  // upload local first_frame via /upload/image, create video node (5001), and create video task.
  const first = await hooks.tool.create_video.execute({
    prompt: "Camera pans across landscape",
    first_frame: localImgPath,
  });

  assert.equal(first.project_id, 9001);
  assert.equal(first.node_id, 5001);
  assert.equal(first.params_sent.image, "https://boss.hdslb.com/updream/image/2026/11/uploaded_frame_m1e0.png");

  const projectCreateCallsAfterFirst = f.state.requests.filter(
    (r) => r.method === "POST" && r.pathname === "/api/projects"
  ).length;
  assert.equal(projectCreateCallsAfterFirst, 1);

  // Second create_video call: should reuse project 9001 without listing or creating projects again
  const second = await hooks.tool.create_video.execute({
    prompt: "Second shot",
  });
  assert.equal(second.project_id, 9001);
  assert.equal(second.node_id, 5002);

  const projectCreateCallsAfterSecond = f.state.requests.filter(
    (r) => r.method === "POST" && r.pathname === "/api/projects"
  ).length;
  assert.equal(projectCreateCallsAfterSecond, 1, "Must reuse persisted project_id");

  // Also test upload_image tool directly with URL and >20MB rejection
  const uploadedFromUrl = await hooks.tool.upload_image.execute({
    url: `${f.origin}/public/sample.png`,
    folder: "custom_folder",
  });
  assert.equal(
    uploadedFromUrl.url,
    "https://boss.hdslb.com/updream/custom_folder/2026/11/uploaded_frame_m1e0.png"
  );
});

test("get_task normalization, Seedance canvas-node cross-check, and wait_task completion & timeout", async (t) => {
  const f = await startFakeUPdreamServer(t);
  const hooks = await UPdreamPlugin(
    {},
    {
      baseUrl: f.baseUrl,
      accessToken: f.state.validAccessToken,
      refreshToken: f.state.validRefreshToken,
      projectId: 9001,
      tokenFile: f.tokenFile,
    }
  );

  const created = await hooks.tool.create_video.execute({
    prompt: "Test task polling",
  });
  const { task_id: taskId, node_id: nodeId } = created;

  // 1. While task is pending, if canvas node says waiting_asset_review, get_task surfaces waiting_asset_review
  f.state.nodes.get(String(nodeId)).task_status = "waiting_asset_review";
  const reviewStatus = await hooks.tool.get_task.execute({ task_id: taskId, node_id: String(nodeId) });
  assert.equal(reviewStatus.status, "waiting_asset_review");
  assert.equal(reviewStatus.progress, 0);

  // 2. Set node back to processing and test wait_task timeout
  f.state.nodes.get(String(nodeId)).task_status = "processing";
  f.state.tasks.get(taskId).status = "processing";
  f.state.tasks.get(taskId).progress = 42;

  const timedOut = await hooks.tool.wait_task.execute({
    task_id: taskId,
    node_id: String(nodeId),
    timeout_seconds: 0.12,
    interval_seconds: 0.04,
  });
  assert.equal(timedOut.timed_out, true);
  assert.equal(timedOut.status, "processing");
  assert.equal(timedOut.progress, 42);
  assert.match(timedOut.message, /Call wait_task again/i);

  // 3. Complete task after 60ms and verify wait_task resolves with normalized videos
  setTimeout(() => {
    const task = f.state.tasks.get(taskId);
    task.status = "completed";
    task.progress = 100;
    task.result = {
      videos: [
        {
          video_url: "https://boss.hdslb.com/updream/video/out1.mp4",
          cover_url: "https://boss.hdslb.com/updream/image/cov1.jpg",
        },
      ],
    };
  }, 60);

  const completed = await hooks.tool.wait_task.execute({
    task_id: taskId,
    node_id: String(nodeId),
    timeout_seconds: 2,
    interval_seconds: 0.04,
  });
  assert.equal(completed.timed_out, false);
  assert.equal(completed.status, "completed");
  assert.equal(completed.progress, 100);
  assert.deepEqual(completed.videos, [
    {
      video_url: "https://boss.hdslb.com/updream/video/out1.mp4",
      cover_url: "https://boss.hdslb.com/updream/image/cov1.jpg",
    },
  ]);
});

test("no token leakage in error messages even when backend echoes tokens back", async (t) => {
  const f = await startFakeUPdreamServer(t);
  const secretAccess = f.state.validAccessToken;
  const secretRefresh = f.state.validRefreshToken;
  const secretCookie = "SESSDATA=super_secret_cookie_value_12345";

  f.state.customHandler = async (req, sendJson) => {
    if (req.pathname === "/api/ai/task/bad_task/cancel") {
      sendJson(500, {
        detail: `Upstream failure with Bearer ${secretAccess} and refresh=${secretRefresh} and cookie=${secretCookie}`,
      });
      return true;
    }
    return false;
  };

  const hooks = await UPdreamPlugin(
    {},
    {
      baseUrl: f.baseUrl,
      accessToken: secretAccess,
      refreshToken: secretRefresh,
      cookie: secretCookie,
      tokenFile: f.tokenFile,
    }
  );

  let caughtError = null;
  try {
    await hooks.tool.cancel_task.execute({ task_id: "bad_task" });
  } catch (err) {
    caughtError = err;
  }

  assert.ok(caughtError, "Expected cancel_task to throw on HTTP 500");
  assert.match(caughtError.message, /HTTP 500/);
  assert.ok(!caughtError.message.includes(secretAccess), "Access token must be redacted from error message");
  assert.ok(!caughtError.message.includes(secretRefresh), "Refresh token must be redacted from error message");
  assert.ok(!caughtError.message.includes(secretCookie), "Cookie must be redacted from error message");
  assert.match(caughtError.message, /\[REDACTED\]/);
});

test("single-flight refresh deduplicates concurrent 401 responses", async (t) => {
  const f = await startFakeUPdreamServer(t);
  const staleToken = futureJwt(1800, { ver: 0 });

  const hooks = await UPdreamPlugin(
    {},
    {
      baseUrl: f.baseUrl,
      accessToken: staleToken,
      refreshToken: f.state.validRefreshToken,
      tokenFile: f.tokenFile,
    }
  );

  // Fire 4 concurrent requests that all hit 401 initially
  const results = await Promise.all([
    hooks.tool.list_video_models.execute({ live: true }),
    hooks.tool.cancel_task.execute({ task_id: "t1" }),
    hooks.tool.cancel_task.execute({ task_id: "t2" }),
    hooks.tool.cancel_task.execute({ task_id: "t3" }),
  ]);

  assert.equal(f.state.refreshCount, 1, "Concurrent 401s must share a single refresh request");
  assert.equal(results[0].live.user_tier, "pro");
  assert.deepEqual(results[0].live.models, [
    { id: "sed2-5", name: "Seedance 2.5", available: true },
    { id: "sed2", name: "Seedance 2.0", available: true },
  ]);
});

test("reuses existing novadesk-updream project from GET /projects, supports firstlast/ref2v/wait_seconds, and checks upload_image base64 + 20MB limit", async (t) => {
  const f = await startFakeUPdreamServer(t);
  f.state.projects.push({ project_id: 4444, name: "other-project" });
  f.state.projects.push({ project_id: 7777, name: "novadesk-updream" });

  const hooks = await UPdreamPlugin(
    {},
    {
      baseUrl: f.baseUrl,
      accessToken: f.state.validAccessToken,
      refreshToken: f.state.validRefreshToken,
      tokenFile: f.tokenFile,
    }
  );

  // Base64 upload
  const b64Png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0xaa, 0xbb]).toString("base64");
  const upB64 = await hooks.tool.upload_image.execute({
    base64: `data:image/png;base64,${b64Png}`,
    filename: "inline.png",
  });
  assert.equal(upB64.mime_type, "image/png");
  assert.equal(upB64.filename, "inline.png");

  // > 20 MB rejection
  const tooBigB64 = Buffer.alloc(_internal.MAX_UPLOAD_BYTES + 16, 0x41).toString("base64");
  await assert.rejects(
    () => hooks.tool.upload_image.execute({ base64: tooBigB64 }),
    /exceeds the 20 MB maximum limit/
  );

  // Auto-complete created tasks immediately so wait_seconds returns completed video
  f.state.customHandler = async (req, sendJson, state) => {
    if (req.method === "POST" && req.pathname === "/api/ai/generate-video/async") {
      const taskId = `task_${state.nextTaskId++}`;
      state.tasks.set(taskId, {
        task_id: taskId,
        status: "completed",
        progress: 100,
        result: {
          videos: [
            {
              video_url: "https://boss.hdslb.com/updream/video/final.mp4",
              cover_url: "https://boss.hdslb.com/updream/image/final.jpg",
            },
          ],
        },
        request_id: "req_fast_1",
      });
      sendJson(200, { task_id: taskId, status: "pending" });
      return true;
    }
    return false;
  };

  // firstlast mode with wait_seconds
  const fl = await hooks.tool.create_video.execute({
    prompt: "Day to night transition",
    model: "wonder-ultra",
    first_frame: "https://boss.hdslb.com/updream/image/start.png",
    last_frame: "https://boss.hdslb.com/updream/image/end.png",
    resolution: "1080p",
    wait_seconds: 1,
  });

  assert.equal(fl.project_id, 7777, "Should find and reuse existing 'novadesk-updream' project");
  assert.equal(
    f.state.requests.filter((r) => r.method === "POST" && r.pathname === "/api/projects").length,
    0,
    "Should not POST /projects when 'novadesk-updream' already exists"
  );
  assert.equal(fl.params_sent.generate_type, "firstlast");
  assert.equal(fl.params_sent.aspect_ratio, "adaptive");
  assert.equal(fl.params_sent.image, "https://boss.hdslb.com/updream/image/start.png");
  assert.equal(fl.params_sent.last_image, "https://boss.hdslb.com/updream/image/end.png");
  assert.equal(fl.status, "completed");
  assert.equal(fl.videos[0].video_url, "https://boss.hdslb.com/updream/video/final.mp4");

  // ref2v mode with reference_images, reference_videos, reference_audios
  const ref2v = await hooks.tool.create_video.execute({
    prompt: "Make [@图片1] dance like [@视频1] with [@音频1]",
    model: "sed2-5",
    reference_images: ["https://boss.hdslb.com/updream/image/char.png"],
    reference_videos: ["https://boss.hdslb.com/updream/video/dance.mp4"],
    reference_audios: ["https://boss.hdslb.com/updream/audio/song.mp3"],
  });
  assert.equal(ref2v.params_sent.generate_type, "ref2v");
  assert.deepEqual(ref2v.params_sent.ref_images, ["https://boss.hdslb.com/updream/image/char.png"]);
  assert.deepEqual(ref2v.params_sent.ref_videos, ["https://boss.hdslb.com/updream/video/dance.mp4"]);
  assert.deepEqual(ref2v.params_sent.audio_urls, ["https://boss.hdslb.com/updream/audio/song.mp3"]);
});


test("config and auth hooks register UPdream provider with 30 video + 18 image models, loader fetch, oauth authorize, and background refresh", async (t) => {
  const f = await startFakeUPdreamServer(t);
  const isolatedTokenFile = join(f.tempDir, "should-never-exist.json");
  const hooks = await UPdreamPlugin(
    { directory: f.tempDir },
    {
      baseUrl: f.baseUrl,
      tokenFile: isolatedTokenFile,
    },
  );

  // 1. config hook registers provider.updream with 30 video + 18 active image models and modalities
  const cfg = {};
  await hooks.config(cfg);
  assert.equal(cfg.provider.updream.name, "UPdream");
  assert.equal(cfg.provider.updream.npm, "@ai-sdk/openai-compatible");
  assert.equal(Object.keys(cfg.provider.updream.models).length, 48);
  assert.deepEqual(cfg.provider.updream.models["gpt-image-2-6-sunburst"].modalities, {
    input: ["text", "image"],
    output: ["image"],
  });
  assert.deepEqual(cfg.provider.updream.models["qwen-image-3.0"].modalities, {
    input: ["text", "image"],
    output: ["image"],
  });
  assert.deepEqual(cfg.provider.updream.models["sed2-5"].modalities, {
    input: ["text", "image", "video", "audio"],
    output: ["video"],
  });
  assert.deepEqual(cfg.provider.updream.models["veo-3.1-preview"].modalities, {
    input: ["text", "image"],
    output: ["video"],
  });
  assert.equal(cfg.provider.updream.models["sed2-5"].tool_call, false);
  assert.deepEqual(await hooks.auth.loader(async () => undefined), {});
  const loaded = await hooks.auth.loader(async () => ({
    type: "oauth",
    access: f.state.validAccessToken,
    refresh: f.state.validRefreshToken,
  }));
  assert.equal(typeof loaded.fetch, "function");
  assert.equal(loaded.baseURL, f.baseUrl);

  // 2. auth hook structure & authorize()
  assert.equal(hooks.auth.provider, "updream");
  assert.equal(hooks.auth.methods.length, 1);
  const method = hooks.auth.methods[0];
  assert.equal(method.type, "api");
  assert.equal(method.keyless, true);
  assert.equal(method.prompts.length, 3);

  const jwt1 = makeJwt({ sub: "987654", exp: Math.floor(Date.now() / 1000) + 1800 });
  const authResAuto = await method.authorize({
    access_token: `Bearer ${jwt1}`,
    refresh_token: "  refresh_tok_1  ",
    label: "",
  });
  assert.equal(authResAuto.type, "success");
  assert.equal(authResAuto.access, jwt1);
  assert.equal(authResAuto.refresh, "refresh_tok_1");
  assert.equal(authResAuto.accountId, "uid-987654");
  assert.ok(authResAuto.expires > Date.now());

  const authResNamed = await method.authorize({
    access_token: jwt1,
    refresh_token: "refresh_tok_1",
    label: "主号",
  });
  assert.equal(authResNamed.accountId, "主号");

  // 3. auth.refresh() rotates JWT via UPdream API without writing tokenFile
  const refreshed = await hooks.auth.refresh({
    type: "oauth",
    access: f.state.validAccessToken,
    refresh: f.state.validRefreshToken,
  });
  assert.equal(refreshed.access, f.state.rotatedAccessToken);
  assert.equal(refreshed.refresh, f.state.rotatedRefreshToken);
  await assert.rejects(() => stat(isolatedTokenFile), "UI refresh must never write to tokenFile");

  // 4. Backward compatibility: createTools(singleClient) direct invocation still works
  const singleClient = new _internal.UPdreamClient({
    baseUrl: f.baseUrl,
    accessToken: f.state.rotatedAccessToken,
    refreshToken: f.state.rotatedRefreshToken,
    tokenFile: "",
  });
  const legacyTools = _internal.createTools(singleClient);
  const accRes = await legacyTools.account.execute({});
  assert.equal(accRes.selected, undefined, "createTools(singleClient) keeps raw legacy return shape");
  assert.equal(accRes.credits.balance_credits, "1280.50");
});

test("NovaDeskAccountPool multi-account priority, slot refresh writeback, task-slot binding, and 404 fallback", async (t) => {
  const f = await startFakeUPdreamServer(t);
  const dataDir = await mkdtemp(join(tmpdir(), "novadesk-pool-test-"));
  t.after(async () => {
    await rm(dataDir, { recursive: true, force: true });
  });

  const tokMain = futureJwt(3600, { sub: "u_main", tag: "1111" });
  const tokSub = futureJwt(3600, { sub: "u_sub", tag: "2222" });
  const tokSubExpired = futureJwt(15, { sub: "u_sub_exp", tag: "3333" }); // expires in 15s -> triggers proactive refresh
  const tokSubRotated = futureJwt(7200, { sub: "u_sub_rot", tag: "4444" });
  const tokOptions = futureJwt(3600, { sub: "u_opt", tag: "9999" });

  const tasksByToken = new Map();
  let nextMultiTaskId = 8001;

  f.state.customHandler = async (record, sendJson) => {
    if (record.method === "POST" && record.pathname === "/api/auth/refresh") {
      if (record.body?.refresh_token === "ref_sub_exp") {
        sendJson(200, { access_token: tokSubRotated, refresh_token: "ref_sub_rotated" });
        return true;
      }
    }
    const auth = (record.headers.authorization || "").replace(/^Bearer\s+/i, "");
    const who =
      auth === tokMain
        ? { id: 1, name: "MainUser", bal: "5000.00", key: "main" }
        : auth === tokSub || auth === tokSubRotated
        ? { id: 2, name: "SubUser", bal: "1200.00", key: "sub" }
        : auth === tokOptions
        ? { id: 9, name: "OptUser", bal: "300.00", key: "opt" }
        : null;
    if (!who) {
      sendJson(401, { detail: "Unknown bearer token" });
      return true;
    }

    if (record.method === "GET" && record.pathname === "/api/auth/me") {
      sendJson(200, { id: who.id, nickname: who.name });
      return true;
    }
    if (record.method === "GET" && record.pathname === "/api/user/account") {
      sendJson(200, { balance_credits: who.bal, membership: "max" });
      return true;
    }
    if (record.method === "GET" && record.pathname === "/api/member/status") {
      sendJson(200, { tier: "max" });
      return true;
    }
    if (record.method === "GET" && record.pathname === "/api/projects") {
      sendJson(200, { projects: [{ project_id: `proj_${who.key}`, name: "novadesk-updream" }] });
      return true;
    }
    if (record.method === "POST" && record.pathname.startsWith("/api/canvas-nodes/project/")) {
      sendJson(200, { id: `node_${who.key}_1` });
      return true;
    }
    if (record.method === "POST" && record.pathname === "/api/ai/generate-video/async") {
      const tid = `t_${who.key}_${nextMultiTaskId++}`;
      tasksByToken.set(tid, who.key);
      sendJson(200, { task_id: tid, status: "pending" });
      return true;
    }
    const taskMatch = record.pathname.match(/^\/api\/ai\/task\/([^/]+)$/);
    if (record.method === "GET" && taskMatch) {
      const tid = decodeURIComponent(taskMatch[1]);
      const owner = tasksByToken.get(tid);
      if (owner !== who.key) {
        sendJson(404, { detail: "Task not found" });
        return true;
      }
      sendJson(200, {
        task_id: tid,
        status: "completed",
        progress: 100,
        videos: [{ video_url: `https://boss.hdslb.com/updream/video/${tid}.mp4` }],
      });
      return true;
    }
    return false;
  };

  const authWrites = [];
  const optionsTokenFile = join(dataDir, "legacy-options-token.json");
  const hooks = await UPdreamPlugin(
    {
      directory: dataDir,
      client: {
        auth: {
          async set(req) {
            authWrites.push(req);
            const cur = JSON.parse(await readFile(join(dataDir, "plugin-auth.json"), "utf8"));
            cur[req.path.id] = req.body;
            await writeFile(join(dataDir, "plugin-auth.json"), JSON.stringify(cur, null, 2));
          },
        },
      },
    },
    {
      baseUrl: f.baseUrl,
      accessToken: tokOptions,
      refreshToken: "ref_options",
      tokenFile: optionsTokenFile,
    },
  );

  // A. When UI has 0 accounts, seamlessly falls back to options
  const fallbackRes = await hooks.tool.account.execute({});
  assert.equal(fallbackRes.account, "options");
  assert.deepEqual(fallbackRes.selected, { slot: "options", label: "options" });
  assert.equal(fallbackRes.credits.balance_credits, "300.00");

  // B. Populate two UI accounts in plugin-auth.json + logins.json + providers.json
  await writeFile(
    join(dataDir, "plugin-auth.json"),
    JSON.stringify(
      {
        updream: {
          type: "oauth",
          access: tokMain,
          refresh: "ref_main",
          expires: Date.now() + 3600_000,
          accountId: "主号",
        },
        "updream#sub2": {
          type: "oauth",
          access: tokSubExpired,
          refresh: "ref_sub_exp",
          expires: Date.now() + 15_000,
          accountId: "uid-2002",
        },
      },
      null,
      2,
    ),
  );
  await writeFile(
    join(dataDir, "logins.json"),
    JSON.stringify([
      { agent: "plugin:updream", home: "updream", first: true, on: true },
      { agent: "plugin:updream", home: "updream#sub2", first: false, on: true },
    ]),
  );
  await writeFile(
    join(dataDir, "providers.json"),
    JSON.stringify({
      providers: [
        {
          id: "updream",
          off: false,
          accountNames: { "uid-2002": "二号机" },
        },
      ],
    }),
  );

  // Default uses top enabled account ('主号')
  const mainAcc = await hooks.tool.account.execute({});
  assert.deepEqual(mainAcc.selected, { slot: "updream", label: "主号" });
  assert.equal(mainAcc.credits.balance_credits, "5000.00");

  // Explicit account selection by custom alias ('二号机') triggers proactive refresh -> client.auth.set writeback (not optionsTokenFile!)
  const subAcc = await hooks.tool.account.execute({ account: "二号机" });
  assert.deepEqual(subAcc.selected, { slot: "updream#sub2", label: "二号机" });
  assert.equal(subAcc.credits.balance_credits, "1200.00");
  assert.ok(authWrites.some((w) => w.path.id === "updream#sub2" && w.body.access === tokSubRotated));
  await assert.rejects(() => stat(optionsTokenFile), "UI slot refresh must never touch options tokenFile");

  // all_accounts: true lists both accounts with balances
  const allAcc = await hooks.tool.account.execute({ all_accounts: true });
  assert.equal(allAcc.accounts.length, 2);
  assert.deepEqual(
    allAcc.accounts.map((a) => ({ label: a.label, bal: a.credits.balance_credits, first: a.first })),
    [
      { label: "主号", bal: "5000.00", first: true },
      { label: "二号机", bal: "1200.00", first: false },
    ],
  );

  // C. Submit task on '二号机', then switch default to '主号' -> get_task without account still routes to '二号机'
  const createdSub = await hooks.tool.create_video.execute({
    account: "二号机",
    prompt: "Sub account shot",
    model: "sed2",
    audio: false,
  });
  assert.equal(createdSub.account, "二号机");

  // Switch top default in logins.json to '二号机' and verify account.selected changes
  await writeFile(
    join(dataDir, "logins.json"),
    JSON.stringify([
      { agent: "plugin:updream", home: "updream#sub2", first: true, on: true },
      { agent: "plugin:updream", home: "updream", first: false, on: true },
    ]),
  );
  const switchedAcc = await hooks.tool.account.execute({});
  assert.deepEqual(switchedAcc.selected, { slot: "updream#sub2", label: "二号机" });

  // Switch back to '主号' as default; polling createdSub.task_id without account must still hit '二号机' via task binding!
  await writeFile(
    join(dataDir, "logins.json"),
    JSON.stringify([
      { agent: "plugin:updream", home: "updream", first: true, on: true },
      { agent: "plugin:updream", home: "updream#sub2", first: false, on: true },
    ]),
  );
  const polledBound = await hooks.tool.get_task.execute({ task_id: createdSub.task_id });
  assert.equal(polledBound.account, "二号机");
  assert.equal(polledBound.status, "completed");

  // D. Unbound historical task owned by '二号机' falls back across enabled slots when '主号' returns 404
  tasksByToken.set("t_historic_sub_99", "sub");
  const fallbackTask = await hooks.tool.get_task.execute({ task_id: "t_historic_sub_99" });
  assert.equal(fallbackTask.account, "二号机");
  assert.equal(fallbackTask.status, "completed");

  // E. Explicit account: "options" selects legacy options even when UI accounts exist
  const explicitOpt = await hooks.tool.account.execute({ account: "options" });
  assert.equal(explicitOpt.account, "options");
  assert.equal(explicitOpt.credits.balance_credits, "300.00");
});

test("non-Seedance models validation, payload snapshots, quality_mode, WAN_SIZE_MAP, multiframe, and boundary rejections", async (t) => {
  const f = await startFakeUPdreamServer(t);
  const hooks = await UPdreamPlugin(
    {},
    {
      baseUrl: f.baseUrl,
      accessToken: f.state.validAccessToken,
      refreshToken: f.state.validRefreshToken,
      projectId: 777,
      tokenFile: "",
    },
  );

  // 1. kling-v4: t2v, multiframe (3 keyframes -> image + ref_images), and ref2v combinedMin check
  const klingT2v = await hooks.tool.create_video.execute({
    prompt: "Cyberpunk train station",
    model: "kling-v4",
  });
  assert.equal(klingT2v.params_sent.model_name, "kling-v4");
  assert.equal(klingT2v.params_sent.generate_type, "t2v");
  assert.equal(klingT2v.params_sent.duration, 10);
  assert.equal(klingT2v.params_sent.resolution, "1080p");
  assert.equal(klingT2v.params_sent.aspect_ratio, "16:9");
  assert.equal(klingT2v.params_sent.supports_audio, undefined);
  assert.equal(klingT2v.params_sent.sound, undefined);

  const klingMf = await hooks.tool.create_video.execute({
    prompt: "Smooth transition across three keyframes",
    model: "kling-v4",
    mode: "multiframe",
    reference_images: [
      "https://boss.hdslb.com/updream/image/k1.png",
      "https://boss.hdslb.com/updream/image/k2.png",
      "https://boss.hdslb.com/updream/image/k3.png",
    ],
  });
  assert.equal(klingMf.params_sent.generate_type, "multiframe");
  assert.equal(klingMf.params_sent.image, "https://boss.hdslb.com/updream/image/k1.png");
  assert.deepEqual(klingMf.params_sent.ref_images, [
    "https://boss.hdslb.com/updream/image/k2.png",
    "https://boss.hdslb.com/updream/image/k3.png",
  ]);
  assert.equal(klingMf.params_sent.aspect_ratio, undefined);

  // kling-v4 ref2v requires at least 1 image or video (audio-only rejected)
  await assert.rejects(
    () =>
      hooks.tool.create_video.execute({
        prompt: "Audio only should fail on kling-v4",
        model: "kling-v4",
        mode: "ref2v",
        reference_audios: ["https://boss.hdslb.com/updream/audio/a1.mp3"],
      }),
    /requires at least 1 item across \[images, videos\]/,
  );

  // kling-v4 does not support native audio: true
  await assert.rejects(
    () =>
      hooks.tool.create_video.execute({
        prompt: "Native audio check",
        model: "kling-v4",
        audio: true,
      }),
    /audio: true.*not supported by model "kling-v4"/,
  );

  // 2. wan-3.0: uppercase resolution normalization, quality_mode='prime', sound=true, prompt_extend=false
  const wan3 = await hooks.tool.create_video.execute({
    prompt: "Ocean waves crashing at dusk",
    model: "wan-3.0",
    duration: 8,
    resolution: "1080p",
    quality_mode: "prime",
    audio: true,
    prompt_extend: false,
  });
  assert.equal(wan3.params_sent.model_name, "wan-3.0");
  assert.equal(wan3.params_sent.resolution, "1080P");
  assert.equal(wan3.params_sent.mode, "prime");
  assert.equal(wan3.params_sent.sound, true);
  assert.equal(wan3.params_sent.supports_audio, undefined);
  assert.equal(wan3.params_sent.prompt_extend, false);

  const wan3Est = await hooks.tool.estimate_credits.execute({
    model: "wan-3.0",
    duration: 5,
    resolution: "720p",
    quality_mode: "prime",
    audio: false,
  });
  assert.equal(wan3Est.params_sent.quality, "720P");
  assert.equal(wan3Est.params_sent.mode, "prime");
  assert.equal(wan3Est.params_sent.has_sound, 0);

  // 3. kling-v3-omni & kling-v3.0-std: quality_mode, ref_video single field, conditionalMax images<=4 with video, cfg_scale
  const omniRef = await hooks.tool.create_video.execute({
    prompt: "Character [@图片1] follows camera motion of [@视频1]",
    model: "kling-v3-omni",
    mode: "ref2v",
    quality_mode: "4k",
    reference_images: ["https://boss.hdslb.com/updream/image/c1.png"],
    reference_videos: ["https://boss.hdslb.com/updream/video/cam.mp4"],
    keep_original_sound: true,
    negative_prompt: "low quality, watermark",
  });
  assert.equal(omniRef.params_sent.mode, "4k");
  assert.equal(omniRef.params_sent.resolution, undefined);
  assert.equal(omniRef.params_sent.ref_video, "https://boss.hdslb.com/updream/video/cam.mp4");
  assert.equal(omniRef.params_sent.ref_videos, undefined);
  assert.equal(omniRef.params_sent.sound, false, "kling-v3-omni auto-disables sound when ref_video is attached");
  assert.equal(omniRef.params_sent.keep_original_sound, true);
  assert.equal(omniRef.params_sent.negative_prompt, "low quality, watermark");

  await assert.rejects(
    () =>
      hooks.tool.create_video.execute({
        prompt: "Too many images with video",
        model: "kling-v3-omni",
        mode: "ref2v",
        reference_images: ["1", "2", "3", "4", "5"].map((n) => `https://boss.hdslb.com/updream/image/${n}.png`),
        reference_videos: ["https://boss.hdslb.com/updream/video/cam.mp4"],
      }),
    /maximum 4 images allowed alongside a reference video/,
  );

  const klingStd = await hooks.tool.create_video.execute({
    prompt: "Close-up tea pouring",
    model: "kling-v3.0-std",
    resolution: "720p", // maps to quality_mode: "std"
    cfg_scale: 0.7,
    audio: false,
  });
  assert.equal(klingStd.params_sent.mode, "std");
  assert.equal(klingStd.params_sent.cfg_scale, 0.7);
  assert.equal(klingStd.params_sent.sound, false);

  // 4. wan-2.6: WAN_SIZE_MAP converts quality+aspect_ratio -> size on t2v, uses resolution on i2v
  const wan26T2v = await hooks.tool.create_video.execute({
    prompt: "Vertical street food stall",
    model: "wan-2.6",
    duration: 10,
    resolution: "1080p",
    aspect_ratio: "9:16",
    shot_type: "multi",
    audio: false,
  });
  assert.equal(wan26T2v.params_sent.size, "1080*1920");
  assert.equal(wan26T2v.params_sent.resolution, undefined);
  assert.equal(wan26T2v.params_sent.aspect_ratio, undefined);
  assert.equal(wan26T2v.params_sent.shot_type, "multi");

  const wan26I2v = await hooks.tool.create_video.execute({
    prompt: "Subtle steam rising",
    model: "wan-2.6",
    first_frame: "https://boss.hdslb.com/updream/image/dish.png",
    resolution: "720p",
    audio: false,
  });
  assert.equal(wan26I2v.params_sent.generate_type, "i2v");
  assert.equal(wan26I2v.params_sent.size, undefined);
  assert.equal(wan26I2v.params_sent.resolution, "720p");
  assert.equal(wan26I2v.params_sent.aspect_ratio, undefined);

  // 5. vidu-q4 (no t2v), hailuo-2.3 (duration=10 only allows 768P), gemini-omni-1.1-flash (i2v keeps aspect_ratio + clip2v), veo-3.1-preview
  await assert.rejects(
    () => hooks.tool.create_video.execute({ prompt: "No t2v on vidu-q4", model: "vidu-q4" }),
    /Invalid 'mode' \("t2v"\) for model "vidu-q4"\. Allowed modes for vidu-q4: i2v, ref2v/,
  );

  const viduI2v = await hooks.tool.create_video.execute({
    prompt: "Gentle breeze in hair",
    model: "vidu-q4",
    first_frame: "https://boss.hdslb.com/updream/image/portrait.png",
    duration: 5,
    resolution: "2k",
    audio: false,
  });
  assert.equal(viduI2v.params_sent.resolution, "2k");
  assert.equal(viduI2v.params_sent.supports_audio, false);

  await assert.rejects(
    () =>
      hooks.tool.create_video.execute({
        prompt: "Hailuo 2.3 10s 1080P invalid combo",
        model: "hailuo-2.3",
        duration: 10,
        resolution: "1080p",
      }),
    /Invalid 'resolution' \("1080P"\) for model "hailuo-2.3" when duration=10s\. Allowed values at 10s: 768P/,
  );

  const hailuoOk = await hooks.tool.create_video.execute({
    prompt: "Hailuo 2.3 10s 768P valid",
    model: "hailuo-2.3",
    duration: 10,
    resolution: "768p",
  });
  assert.equal(hailuoOk.params_sent.resolution, "768P");
  assert.equal(hailuoOk.params_sent.aspect_ratio, undefined);

  const omniClip = await hooks.tool.create_video.execute({
    prompt: "Extend scene toward sunset",
    model: "gemini-omni-1.1-flash",
    mode: "clip2v",
    reference_videos: ["https://boss.hdslb.com/updream/video/src.mp4"],
    last_frame: "https://boss.hdslb.com/updream/image/target_end.png",
    duration: 6,
  });
  assert.equal(omniClip.params_sent.ref_video, "https://boss.hdslb.com/updream/video/src.mp4");
  assert.equal(omniClip.params_sent.last_image, "https://boss.hdslb.com/updream/image/target_end.png");

  const veo = await hooks.tool.create_video.execute({
    prompt: "Aerial fjord sunrise",
    model: "veo-3.1-preview",
    duration: 8,
    resolution: "1080p",
    enhance_prompt: true,
    audio: true,
  });
  assert.equal(veo.params_sent.sound, true);
  assert.equal(veo.params_sent.enhance_prompt, true);

  // 6. Reject mock/post-processing models clearly
  await assert.rejects(
    () => hooks.tool.create_video.execute({ prompt: "Mock", model: "test" }),
    /Invalid 'model' "test"/,
  );
  await assert.rejects(
    () => hooks.tool.create_video.execute({ prompt: "Enhance", model: "video-enhance-pro" }),
    /post-processing utility/,
  );
});

test("auth.loader OpenAI videos adapter: data URL upload on same account, size/seconds/extras, Kling quality_mode, MP4 content, waiting_asset_review/credit errors, and chat 400 guard", async (t) => {
  const f = await startFakeUPdreamServer(t);
  const fakeMp4 = Buffer.from("\x00\x00\x00\x18ftypmp42fake-updream-mp4");
  const mediaServer = createServer((req, res) => {
    if (req.url === "/updream-out.mp4") {
      res.writeHead(200, { "content-type": "video/mp4", "content-length": String(fakeMp4.length) });
      return res.end(fakeMp4);
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise((resolve) => mediaServer.listen(0, "127.0.0.1", resolve));
  t.after(() => mediaServer.close());
  const mediaUrl = `http://127.0.0.1:${mediaServer.address().port}/updream-out.mp4`;

  const pngDataUrl =
    "data:image/png;base64," +
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 1]).toString("base64");

  const capturedPayloads = [];
  const authSetWrites = [];
  f.state.customHandler = async (record, sendJson) => {
    if (record.method === "POST" && record.pathname === "/api/ai/generate-video/async") {
      capturedPayloads.push(record.body);
      if (record.body?.prompt === "__CREDITS__") {
        sendJson(402, { detail: "积分不足: insufficient credits" });
        return true;
      }
    }
    if (record.method === "GET" && record.pathname === "/api/ai/task/t_processing") {
      sendJson(200, { task_id: "t_processing", status: "processing", progress: 45 });
      return true;
    }
    if (record.method === "GET" && record.pathname === "/api/ai/task/t_review") {
      sendJson(200, { task_id: "t_review", status: "waiting_asset_review", error: "素材审核未通过 (code 14005)" });
      return true;
    }
    if (record.method === "GET" && record.pathname === "/api/ai/task/t_done") {
      sendJson(200, {
        task_id: "t_done",
        status: "completed",
        progress: 100,
        result: { videos: [{ video_url: mediaUrl }] },
      });
      return true;
    }
    return false;
  };

  let savedSlot = {
    type: "oauth",
    access: futureJwt(10, { sub: "u_loader" }), // expired within 60s -> triggers proactive refresh
    refresh: f.state.validRefreshToken,
  };

  const hooks = await UPdreamPlugin(
    {
      directory: f.tempDir,
      client: {
        auth: {
          async set(req) {
            authSetWrites.push(req);
            savedSlot = req.body;
          },
        },
      },
    },
    { baseUrl: f.baseUrl, tokenFile: join(f.tempDir, "never-written.json") },
  );

  const loaded = await hooks.auth.loader(async () => savedSlot);

  // 1. Rejects chat / responses / messages without calling upstream
  const countBeforeGuard = f.state.requests.length;
  const chatBad = await loaded.fetch(`${loaded.baseURL}/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ model: "sed2-5", messages: [{ role: "user", content: "hello" }] }),
  });
  assert.equal(chatBad.status, 400);
  assert.equal((await chatBad.json()).error.code, "unsupported_endpoint");
  const respBad = await loaded.fetch(`${loaded.baseURL}/responses`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ model: "kling-v4", input: "hello" }),
  });
  assert.equal(respBad.status, 400);
  assert.equal(f.state.requests.length, countBeforeGuard);

  // 2. Creates video on Seedance 2.5 with data URL i2v + seconds + size + overrides + proactive token refresh writeback
  const res1 = await loaded.fetch(`${loaded.baseURL}/videos`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      model: "sed2-5",
      prompt: "Morning mist across lake",
      seconds: "5",
      size: "1280x720",
      input_reference: pngDataUrl,
      audio: false,
      output_format: "mov",
    }),
  });
  assert.equal(res1.status, 200);
  const created1 = await res1.json();
  assert.equal(created1.object, "video");
  assert.equal(created1.status, "queued");
  assert.equal(created1.model, "sed2-5");

  assert.equal(capturedPayloads[0].duration, 5);
  assert.equal(capturedPayloads[0].resolution, "720p");
  assert.equal(capturedPayloads[0].aspect_ratio, "adaptive"); // i2v forced adaptive without crashing on size: 1280x720!
  assert.equal(capturedPayloads[0].supports_audio, false);
  assert.equal(capturedPayloads[0].output_format, "mov");
  assert.ok(capturedPayloads[0].image.startsWith("https://"));
  assert.ok(authSetWrites.length >= 1, "rotated JWT should persist back to client.auth.set");
  assert.equal(savedSlot.access, f.state.rotatedAccessToken);

  // 3. Maps size -> quality_mode for Kling models, and honors explicit overrides
  const resKling = await loaded.fetch(`${loaded.baseURL}/videos`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      model: "kling-v3.0-std",
      prompt: "Neon alley camera push",
      seconds: "10",
      size: "1920x1080",
      negative_prompt: "blurry",
    }),
  });
  assert.equal(resKling.status, 200);
  assert.equal(capturedPayloads[1].mode, "pro");
  assert.equal(capturedPayloads[1].duration, 10);
  assert.equal(capturedPayloads[1].aspect_ratio, "16:9");
  assert.equal(capturedPayloads[1].negative_prompt, "blurry");

  // 4. Polling states & MP4 download
  const pollProc = await (await loaded.fetch(`${loaded.baseURL}/videos/t_processing`, { method: "GET" })).json();
  assert.equal(pollProc.status, "in_progress");
  assert.equal(pollProc.progress, 45);

  const pollRev = await (await loaded.fetch(`${loaded.baseURL}/videos/t_review`, { method: "GET" })).json();
  assert.equal(pollRev.status, "failed");
  assert.equal(pollRev.error.code, "waiting_asset_review");
  assert.match(pollRev.error.message, /14005/);

  const pollDone = await (await loaded.fetch(`${loaded.baseURL}/videos/t_done`, { method: "GET" })).json();
  assert.equal(pollDone.status, "completed");
  assert.equal(pollDone.progress, 100);

  const contentNotReady = await loaded.fetch(`${loaded.baseURL}/videos/t_processing/content`, { method: "GET" });
  assert.equal(contentNotReady.status, 409);

  const contentOk = await loaded.fetch(`${loaded.baseURL}/videos/t_done/content`, { method: "GET" });
  assert.equal(contentOk.status, 200);
  assert.equal(contentOk.headers.get("content-type"), "video/mp4");
  assert.deepEqual(Buffer.from(await contentOk.arrayBuffer()), fakeMp4);

  // 5. OpenAI error responses (402 credits, 400 validation)
  const errCred = await loaded.fetch(`${loaded.baseURL}/videos`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ model: "sed2-5", prompt: "__CREDITS__" }),
  });
  assert.equal(errCred.status, 402);
  assert.equal((await errCred.json()).error.type, "insufficient_quota");

  const errBadParam = await loaded.fetch(`${loaded.baseURL}/videos`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ model: "vidu-q4", prompt: "no input image" }),
  });
  assert.equal(errBadParam.status, 400);
  assert.match((await errBadParam.json()).error.message, /Allowed modes for vidu-q4: i2v, ref2v/);

  // 6. Narrowed 404 detection: "Model not found" (non-404) stays 400, while "Task not found" or HTTP 404 returns 404
  const errModelNotFound = _internal.mapUPdreamErrorToOpenAI(new _internal.UPdreamApiError(400, "Model not found: foo"));
  assert.equal(errModelNotFound.status, 400);
  assert.equal((await errModelNotFound.json()).error.code, "invalid_request");

  const errTaskNotFoundMsg = _internal.mapUPdreamErrorToOpenAI(new _internal.UPdreamApiError(500, "Task not found"));
  assert.equal(errTaskNotFoundMsg.status, 404);
  assert.equal((await errTaskNotFoundMsg.json()).error.code, "video_not_found");

  const errTask404 = _internal.mapUPdreamErrorToOpenAI(new _internal.UPdreamApiError(404, "Not found"));
  assert.equal(errTask404.status, 404);
});

test("auth.loader OpenAI GET /videos/{id} across restart: prefers local memory/persisted binding over upstream, whitelists upstream known models, and ignores unknown upstream models", async (t) => {
  const f = await startFakeUPdreamServer(t);
  await writeFile(
    join(f.tempDir, "plugin-auth.json"),
    JSON.stringify({
      updream: {
        type: "oauth",
        access: f.state.validAccessToken,
        refresh: f.state.validRefreshToken,
        expires: Date.now() + 3600_000,
        accountId: "uid-restart",
      },
    }),
    "utf8",
  );

  let createdTaskId = "";
  f.state.customHandler = async (record, sendJson) => {
    if (record.method === "GET" && createdTaskId && record.pathname === `/api/ai/task/${createdTaskId}`) {
      // Upstream echoes an unrecognized/wrong model_name; local persisted binding must win
      sendJson(200, { task_id: createdTaskId, model_name: "some-unknown-model", status: "completed", progress: 100 });
      return true;
    }
    if (record.method === "GET" && record.pathname === "/api/ai/task/t_upstream_model") {
      sendJson(200, { task_id: "t_upstream_model", model_name: "veo-3.1-preview", status: "processing", progress: 30 });
      return true;
    }
    if (record.method === "GET" && record.pathname === "/api/ai/task/t_unknown_model") {
      sendJson(200, { task_id: "t_unknown_model", model_name: "gpt-internal-router", status: "processing", progress: 20 });
      return true;
    }
    return false;
  };

  // First plugin instance creates a non-default model task ("kling-v4")
  const hooks1 = await UPdreamPlugin(
    { directory: f.tempDir },
    { baseUrl: f.baseUrl, tokenFile: join(f.tempDir, "never-written.json") },
  );
  const loaded1 = await hooks1.auth.loader(async () => ({
    type: "oauth",
    access: f.state.validAccessToken,
    refresh: f.state.validRefreshToken,
  }));
  const resCreate = await loaded1.fetch(`${loaded1.baseURL}/videos`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ model: "kling-v4", prompt: "Train in rain", seconds: 10 }),
  });
  assert.equal(resCreate.status, 200);
  const created = await resCreate.json();
  assert.equal(created.model, "kling-v4");
  createdTaskId = created.id;

  // Simulate plugin restart: fresh plugin instance with empty in-memory maps
  const hooks2 = await UPdreamPlugin(
    { directory: f.tempDir },
    { baseUrl: f.baseUrl, tokenFile: join(f.tempDir, "never-written.json") },
  );
  const loaded2 = await hooks2.auth.loader(async () => ({
    type: "oauth",
    access: f.state.validAccessToken,
    refresh: f.state.validRefreshToken,
  }));

  // 1) Local persisted binding ("kling-v4") takes priority over upstream model_name
  const polledPersisted = await (await loaded2.fetch(`${loaded2.baseURL}/videos/${created.id}`, { method: "GET" })).json();
  assert.equal(polledPersisted.model, "kling-v4");

  // 2) When no local binding exists, accepts whitelisted upstream video model ("veo-3.1-preview")
  const polledUpstream = await (await loaded2.fetch(`${loaded2.baseURL}/videos/t_upstream_model`, { method: "GET" })).json();
  assert.equal(polledUpstream.model, "veo-3.1-preview");

  // 3) When no local binding exists and upstream returns an unrecognized model name, ignores it and falls back to "sed2-5"
  const polledDefault = await (await loaded2.fetch(`${loaded2.baseURL}/videos/t_unknown_model`, { method: "GET" })).json();
  assert.equal(polledDefault.model, "sed2-5");
});

test("image models: list_image_models, validation, estimate_credits IMAGE, create_image + get_task + wait_task", async (t) => {
  const f = await startFakeUPdreamServer(t);
  const hooks = await UPdreamPlugin(
    { directory: f.tempDir },
    {
      baseUrl: f.baseUrl,
      accessToken: f.state.validAccessToken,
      refreshToken: f.state.validRefreshToken,
      projectId: 9001,
      tokenFile: f.tokenFile,
    },
  );

  // 1. Offline & live list_image_models
  const activeOnly = await hooks.tool.list_image_models.execute({});
  assert.equal(activeOnly.models.length, 18);
  assert.equal(activeOnly.default_model, "qwen-image-3.0");
  const allImg = await hooks.tool.list_image_models.execute({ all_models: true, live: true });
  assert.equal(allImg.models.length, 20);
  assert.equal(allImg.live.user_tier, "max");
  assert.equal(allImg.live.models.length, 2);

  // 2. Alias normalization & parameter validation
  const resolvedB21 = _internal.resolveAndValidateImageParams({
    prompt: "sunset studio",
    model: "banana-2.1",
    ratio: "16:9",
    resolution: "2k",
  });
  assert.equal(resolvedB21.model, "b-2.1");
  assert.equal(resolvedB21.image_resolution, "2K");

  const resolvedQwen = _internal.resolveAndValidateImageParams({
    prompt: "cat",
    model: "qwen-image-3.0",
    ratio: "16:9",
    resolution: "1K",
  });
  assert.equal(resolvedQwen.width, 1664);
  assert.equal(resolvedQwen.height, 936);

  // Reject reference_images on text-only grok-image1.0
  assert.throws(
    () =>
      _internal.resolveAndValidateImageParams({
        prompt: "test",
        model: "grok-image1.0",
        reference_images: ["https://example.com/a.png"],
      }),
    /does not support 'reference_images'/i,
  );

  // Reject num_images=2 on seedream-5.5 (max 1)
  assert.throws(
    () =>
      _internal.resolveAndValidateImageParams({
        prompt: "test",
        model: "seedream-5.5",
        num_images: 2,
      }),
    /Allowed range: 1\.\.1/i,
  );

  // 3. estimate_credits routes image models with service_type=IMAGE
  const estImg = await hooks.tool.estimate_credits.execute({
    model: "gpt-image-2-6-sunburst",
    resolution: "2K",
    quality: "high",
    num_images: 2,
  });
  assert.equal(estImg.service_type, "IMAGE");
  assert.equal(estImg.params_sent.service_type, "IMAGE");
  assert.equal(estImg.params_sent.quality, "2K/high");
  assert.equal(estImg.params_sent.quantity, 2);

  // 4. create_image creates image canvas node, sends Idempotency-Key: image:*, and wait_task returns images[]
  const pngPath = join(f.tempDir, "ref.png");
  await writeFile(pngPath, Buffer.from("89504e470d0a1a0a0000000d49484452", "hex"));

  const created = await hooks.tool.create_image.execute({
    prompt: "A golden tabby cat on a windowsill",
    model: "gpt-image-2-6-sunburst",
    ratio: "1:1",
    resolution: "2K",
    quality: "high",
    transparent_background: true,
    output_format: "png",
    reference_images: [pngPath],
  });
  assert.equal(created.model, "gpt-image-2-6-sunburst");
  assert.equal(created.params_sent.model_name, "gpt-image-2-6-sunburst");
  assert.equal(created.params_sent.image_resolution, "2K");
  assert.equal(created.params_sent.image_quality, "high");
  assert.equal(created.params_sent.transparent_background, true);
  assert.equal(created.params_sent.reference_images.length, 1);

  const imgReq = f.state.requests.find((r) => r.pathname === "/api/ai/generate-image/async");
  assert.ok(imgReq);
  assert.match(imgReq.headers["idempotency-key"], /^image:/);

  const createdNode = f.state.nodes.get(String(created.node_id));
  assert.equal(createdNode.node_type, "image");

  // Complete task with result.images[]
  const taskObj = f.state.tasks.get(created.task_id);
  taskObj.status = "completed";
  taskObj.progress = 100;
  taskObj.result = {
    images: ["https://i0.hdslb.com/bfs/aitool/aniforge/generated_out1.png"],
    model_name: "gpt-image-2-6-sunburst",
  };

  const waited = await hooks.tool.wait_task.execute({
    task_id: created.task_id,
    node_id: String(created.node_id),
    timeout_seconds: 2,
    interval_seconds: 0.03,
  });
  assert.equal(waited.status, "completed");
  assert.deepEqual(waited.images, [{ image_url: "https://i0.hdslb.com/bfs/aitool/aniforge/generated_out1.png" }]);
});

test("auth.loader OpenAI images adapter: POST /images/generations, POST /images/edits (multipart + JSON), and chat 400 guard", async (t) => {
  const f = await startFakeUPdreamServer(t);
  const fakePngBytes = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");

  const origCustom = f.state.customHandler;
  f.state.customHandler = async (record, sendJson) => {
    if (origCustom && (await origCustom(record, sendJson))) return true;
    if (record.method === "GET" && record.pathname.startsWith("/api/ai/task/img_task_")) {
      const id = record.pathname.split("/").pop();
      const task = f.state.tasks.get(id);
      if (task) {
        const count = task.payload?.num_images || 1;
        const urls = Array.from({ length: count }, (_, i) => `https://img.example.test/out_${id}_${i}.png`);
        sendJson(200, {
          task_id: id,
          status: "completed",
          progress: 100,
          result: { images: urls, model_name: task.payload?.model_name },
        });
        return true;
      }
    }
    return false;
  };

  const client = new _internal.UPdreamClient({
    baseUrl: f.baseUrl,
    accessToken: f.state.validAccessToken,
    refreshToken: f.state.validRefreshToken,
    projectId: 9001,
    tokenFile: "",
  });

  const oaiFetch = _internal.createUPdreamOpenAIFetch({
    getClient: async () => client,
    imagePollIntervalSeconds: 0.02,
    imagePollTimeoutSeconds: 5,
    downloadFetch: async () =>
      new Response(fakePngBytes, { status: 200, headers: { "content-type": "image/png" } }),
  });

  // 1. Chat 400 guard identifies image model and directs to /v1/images/*
  const chatRes = await oaiFetch(`${f.baseUrl}/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ model: "qwen-image-3.0", messages: [{ role: "user", content: "hi" }] }),
  });
  assert.equal(chatRes.status, 400);
  const chatErr = await chatRes.json();
  assert.match(chatErr.error.message, /image generation model/i);
  assert.match(chatErr.error.message, /\/v1\/images\/generations/);

  // 2. POST /images/generations -> b64_json (with size snapping & background=transparent)
  const genRes = await oaiFetch(`${f.baseUrl}/images/generations`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      model: "gpt-image-2-6-sunburst",
      prompt: "Isometric crystal castle",
      size: "2048x1152",
      quality: "hd",
      background: "transparent",
      n: 1,
    }),
  });
  assert.equal(genRes.status, 200);
  const genJson = await genRes.json();
  assert.equal(genJson.data.length, 1);
  assert.equal(genJson.data[0].b64_json, fakePngBytes.toString("base64"));

  const genReq = f.state.requests.filter((r) => r.pathname === "/api/ai/generate-image/async").at(-1);
  assert.equal(genReq.body.ratio, "16:9");
  assert.equal(genReq.body.image_resolution, "2K");
  assert.equal(genReq.body.image_quality, "high");
  assert.equal(genReq.body.transparent_background, true);

  // 3. POST /images/generations with response_format=url and Midjourney n=1 slicing (requests 4, returns 1)
  const mjRes = await oaiFetch(`${f.baseUrl}/images/generations`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      model: "midjourney",
      prompt: "Cyberpunk rain street",
      n: 1,
      response_format: "url",
    }),
  });
  assert.equal(mjRes.status, 200);
  const mjJson = await mjRes.json();
  assert.equal(mjJson.data.length, 1);
  assert.match(mjJson.data[0].url, /^https:\/\/img\.example\.test\//);

  // 4. POST /images/edits with multipart/form-data (as sent by NovaDesk draw.go)
  const form = new FormData();
  form.set("model", "seedream-5.5");
  form.set("prompt", "Turn the cat into watercolor");
  form.set("size", "1024x1024");
  form.append("image", new Blob([fakePngBytes], { type: "image/png" }), "cat.png");

  const editRes = await oaiFetch(`${f.baseUrl}/images/edits`, {
    method: "POST",
    body: form,
  });
  assert.equal(editRes.status, 200);
  const editJson = await editRes.json();
  assert.equal(editJson.data.length, 1);
  assert.equal(editJson.data[0].b64_json, fakePngBytes.toString("base64"));
  const editReq = f.state.requests.filter((r) => r.pathname === "/api/ai/generate-image/async").at(-1);
  assert.equal(editReq.body.model_name, "seedream-5.5");
  assert.equal(editReq.body.reference_images.length, 1);
  assert.match(editReq.body.reference_images[0], /^https:\/\/boss\.hdslb\.com\//);

  // 5. POST /images/edits without image -> 400
  const badEdit = await oaiFetch(`${f.baseUrl}/images/edits`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ model: "seedream-5.5", prompt: "no image" }),
  });
  assert.equal(badEdit.status, 400);
});

test("network errors: retries ECONNRESET with Connection: close and maps exhausted errors to 502/504 (never 400)", async () => {
  const origFetch = globalThis.fetch;
  let calls = 0;
  let retryHadClose = false;
  try {
    globalThis.fetch = async (_url, init) => {
      calls += 1;
      if (calls === 1) {
        throw new Error("ECONNRESET: The socket connection was closed unexpectedly.");
      }
      if (init?.headers?.Connection === "close") {
        retryHadClose = true;
      }
      return new Response(JSON.stringify({ id: "node_retry_ok" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    const client = new _internal.UPdreamClient({
      baseUrl: "https://mock.updream.test/api",
      accessToken: makeJwt(3600),
      refreshToken: "ref_1",
      tokenFile: "",
      networkRetryDelaysMs: [1, 1],
    });
    const res = await client.post("/canvas-nodes/project/123", { title: "t" });
    assert.equal(res.id, "node_retry_ok");
    assert.equal(calls, 2);
    assert.equal(retryHadClose, true);

    // Exhausted ECONNRESET -> UPdreamNetworkError -> 502 (not 400!)
    globalThis.fetch = async () => {
      throw new Error("ECONNRESET: The socket connection was closed unexpectedly.");
    };
    let caught;
    try {
      await client.post("/canvas-nodes/project/123", { title: "t" });
    } catch (e) {
      caught = e;
    }
    assert.equal(caught?.name, "UPdreamNetworkError");
    assert.equal(caught?.status, 502);
    const oaiReset = _internal.mapUPdreamErrorToOpenAI(caught);
    assert.equal(oaiReset.status, 502);
    assert.equal((await oaiReset.json()).error.code, "upstream_network_error");

    // Timeout -> 504 (not 400!)
    const oaiTimeout = _internal.mapUPdreamErrorToOpenAI(
      Object.assign(new Error("The operation timed out."), { name: "TimeoutError" }),
    );
    assert.equal(oaiTimeout.status, 504);
    assert.equal((await oaiTimeout.json()).error.code, "upstream_timeout");
  } finally {
    globalThis.fetch = origFetch;
  }
});
