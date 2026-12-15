import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import * as pluginModule from "../index.mjs";
import { XiaoYunQuePlugin, _internal } from "../index.mjs";

const FIXED_NOW_MS = 1762800000_000; // unix sec = 1762800000
const FIXED_UNIX_SEC = 1762800000;

function computeExpectedMd5Sign(pathname, unixSec = FIXED_UNIX_SEC) {
  const last7 = pathname.slice(-7);
  return createHash("md5")
    .update(`9e2c|${last7}|7|5.8.0|${unixSec}||11ac`)
    .digest("hex")
    .toLowerCase();
}

async function startFakeXYQServer(t) {
  const savedEnvAccessKey = process.env.XYQ_ACCESS_KEY;
  const savedEnvAccessKeyFile = process.env.XYQ_ACCESS_KEY_FILE;
  delete process.env.XYQ_ACCESS_KEY;
  delete process.env.XYQ_ACCESS_KEY_FILE;

  const state = {
    requests: [],
    validCookie: "sessionid=secret_sess_abc123; sid_tt=secret_sid_xyz789; uid_tt=uid_secret_555",
    validAccessKey: "fake_test_ak_0000000000000000000000000000000000000000000000000000000000000000",
    workspaceCalls: 0,
    workspaceId: "7600000000000000123",
    spaceId: "7600000000000000456",
    runs: new Map(),
    threads: new Map(),
    uploadCounter: 1000,
    skillSubmitCounter: 2000,
    extraLiveModels: [],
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

    // Public sample image endpoint for upload_image URL tests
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

    // Public sample video endpoint for download_dir / output_path tests
    if (req.method === "GET" && url.pathname === "/public/sample.mp4") {
      const mp4Bytes = Buffer.from([
        0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70,
        0x6d, 0x70, 0x34, 0x32, 0x00, 0x00, 0x00, 0x00,
        0x6d, 0x70, 0x34, 0x32, 0x69, 0x73, 0x6f, 0x6d,
      ]);
      res.writeHead(200, {
        "Content-Type": "video/mp4",
        "Content-Length": String(mp4Bytes.length),
      });
      res.end(mp4Bytes);
      return;
    }

    // Official Access-Key Skill API routes (/api/biz/v1/skill/*)
    if (url.pathname.startsWith("/api/biz/v1/skill/")) {
      const authHeader = req.headers.authorization || "";
      if (authHeader !== `Bearer ${state.validAccessKey}`) {
        sendJson(200, {
          ret: "1015",
          errmsg: `invalid access key (received authorization: ${authHeader})`,
          log_id: "log_no_ak_1",
          data: null,
        });
        return;
      }

      if (req.method === "POST" && url.pathname === "/api/biz/v1/skill/get_credit_balance") {
        sendJson(200, {
          ret: "0",
          errmsg: "",
          log_id: "log_ak_credit_1",
          data: {
            total_remain_amount: "1242",
          },
        });
        return;
      }

      if (req.method === "POST" && url.pathname === "/api/biz/v1/skill/get_available_model_list") {
        sendJson(200, {
          ret: "0",
          errmsg: "",
          log_id: "log_ak_models_1",
          data: {
            scene: "web_turbo_video_generator",
            config: {
              models: [
                {
                  key: "Seedance_2.5_draft",
                  name: "Seedance 2.5 Draft",
                  disabled: false,
                  supported_ratio_list: [0, 2, 13, 3, 4, 5, 6],
                  total_limit: 50,
                  image_total_limit: 30,
                  video_total_limit: 10,
                  is_support_first_frame_image: true,
                  is_support_last_frame_image: true,
                  creation_mode_config: {
                    modes: [
                      { key: "reference_generation", enabled: true },
                      { key: "video_edit", enabled: true },
                      { key: "video_extend", enabled: true },
                      { key: "first_last_frame", enabled: true },
                    ],
                  },
                  parameter_config: {
                    dimensions: [
                      {
                        key: "duration",
                        default_value: "10",
                        range_config: { min_value: 4, max_value: 30, step: 1 },
                      },
                    ],
                  },
                },
                {
                  key: "Seedance_2.5",
                  name: "Seedance 2.5",
                  disabled: false,
                  supported_ratio_list: [0, 2, 13, 3, 4, 5, 6, 7],
                  total_limit: 50,
                  image_total_limit: 30,
                  video_total_limit: 10,
                  audio_total_limit: 10,
                  is_support_first_frame_image: true,
                  is_support_last_frame_image: true,
                  creation_mode_config: {
                    modes: [
                      { key: "reference_generation", enabled: true },
                      { key: "video_edit", enabled: true },
                      { key: "video_extend", enabled: true },
                      { key: "first_last_frame", enabled: true },
                    ],
                  },
                  parameter_config: {
                    dimensions: [
                      {
                        key: "duration",
                        default_value: "10",
                        range_config: { min_value: 4, max_value: 30, step: 1 },
                      },
                      {
                        key: "resolution",
                        default_value: "720p",
                        option_list: [
                          { value: "480p", disabled: false },
                          { value: "720p", disabled: false },
                          { value: "1080p", disabled: false },
                          { value: "4k", disabled: false },
                        ],
                      },
                    ],
                  },
                },
                {
                  key: "seedance2.0_fast_vision",
                  name: "Seedance 2.0 Fast",
                  disabled: false,
                  supported_ratio_list: [0, 2, 13, 3, 4, 5, 6],
                  total_limit: 12,
                  image_total_limit: 9,
                  video_total_limit: 3,
                  audio_total_limit: 3,
                  is_support_first_frame_image: true,
                  is_support_last_frame_image: true,
                  parameter_config: {
                    dimensions: [
                      {
                        key: "duration",
                        default_value: "10",
                        range_config: { min_value: 4, max_value: 15, step: 1 },
                      },
                      {
                        key: "resolution",
                        default_value: "720p",
                        option_list: [
                          { value: "480p", disabled: false },
                          { value: "720p", disabled: false },
                        ],
                      },
                    ],
                  },
                },
                {
                  key: "wan3.0",
                  name: "Wan 3.0",
                  disabled: false,
                  supported_ratio_list: [0, 2, 3, 4, 5, 6],
                  image_total_limit: 10,
                  video_total_limit: 5,
                  is_support_first_frame_image: true,
                  is_support_last_frame_image: true,
                  parameter_config: {
                    dimensions: [
                      {
                        key: "duration",
                        default_value: "10",
                        range_config: { min_value: 4, max_value: 30, step: 1 },
                      },
                      {
                        key: "resolution",
                        default_value: "720p",
                        option_list: [
                          { value: "480p", disabled: false },
                          { value: "720p", disabled: false },
                          { value: "1080p", disabled: false },
                        ],
                      },
                    ],
                  },
                },
                ...state.extraLiveModels,
              ],
            },
          },
        });
        return;
      }

      if (req.method === "POST" && url.pathname === "/api/biz/v1/skill/upload_file") {
        if (!contentType.includes("multipart/form-data")) {
          sendJson(400, { ret: "-3", errmsg: "Expected multipart/form-data" });
          return;
        }
        const idNum = ++state.uploadCounter;
        sendJson(200, {
          ret: "0",
          errmsg: "",
          log_id: `log_ak_up_${idNum}`,
          data: {
            pippit_asset_id: `484000000${idNum}`,
          },
        });
        return;
      }

      if (req.method === "POST" && url.pathname === "/api/biz/v1/skill/submit_run") {
        const seq = ++state.skillSubmitCounter;
        const threadId = `762742317315386${seq}`;
        const runId = `762742317315393${seq}`;
        const runObj = {
          thread_id: threadId,
          run_id: runId,
          state: 1,
          entry_list: [],
        };
        state.runs.set(`${threadId}:${runId}`, runObj);
        state.threads.set(threadId, {
          thread_id: threadId,
          run_list: [runObj],
        });
        sendJson(200, {
          ret: "0",
          errmsg: "",
          log_id: "log_ak_submit_ok",
          data: {
            run: {
              thread_id: threadId,
              run_id: runId,
            },
            web_thread_link: `https://xyq.jianying.com/home?thread_id=${threadId}`,
          },
        });
        return;
      }

      if (req.method === "POST" && url.pathname === "/api/biz/v1/skill/get_thread") {
        const threadObj = state.threads.get(parsedBody?.thread_id);
        if (!threadObj) {
          sendJson(200, { ret: "16017", errmsg: "ThreadNotFound", log_id: "log_ak_get_thread_404" });
          return;
        }
        sendJson(200, {
          ret: "0",
          errmsg: "",
          log_id: "log_ak_get_thread_ok",
          data: {
            thread: threadObj,
          },
        });
        return;
      }

      sendJson(404, { ret: "404", errmsg: `Unhandled skill route ${req.method} ${url.pathname}` });
      return;
    }

    // Verify cookie is present on API/commerce calls
    const cookieHeader = req.headers.cookie || "";
    if (!cookieHeader.includes("sessionid=")) {
      sendJson(200, {
        ret: "1015",
        errmsg: `check login error (received cookie: ${cookieHeader})`,
        log_id: "log_no_cookie_1",
        data: null,
      });
      return;
    }

    // Workspace endpoint
    if (req.method === "POST" && url.pathname === "/api/web/v1/workspace/get_user_workspace") {
      state.workspaceCalls += 1;
      sendJson(200, {
        ret: "0",
        errmsg: "",
        log_id: "log_ws_1",
        data: {
          workspace_id: state.workspaceId,
          space_id: state.spaceId,
          space_idc: "hl",
        },
      });
      return;
    }

    // Commerce user_credit
    if (req.method === "POST" && url.pathname === "/commerce/v1/benefits/user_credit") {
      sendJson(200, {
        ret: "0",
        errmsg: "",
        log_id: "log_credit_1",
        data: {
          credit: {
            vip_credit: 2000,
            gift_credit: 120,
            purchase_credit: 50,
            free_credits: 30,
            total_credit: 2200,
          },
        },
      });
      return;
    }

    // Commerce subscription user_info
    if (req.method === "POST" && url.pathname === "/commerce/v1/subscription/user_info") {
      sendJson(200, {
        ret: "0",
        errmsg: "",
        log_id: "log_vip_1",
        data: {
          flag: true,
          cur_vip_level: "pro",
          end_time: 1800000000,
          uid: "sensitive_uid_should_not_be_returned_99999",
          subscribe_uid: "sensitive_sub_uid_99999",
        },
      });
      return;
    }

    // get_available_model_list
    if (req.method === "POST" && url.pathname === "/api/biz/v1/agent/get_available_model_list") {
      if (parsedBody?.user_info?.app_id !== "795647") {
        sendJson(200, {
          ret: "-3",
          errmsg: "bad request: app_id must be string 795647",
          log_id: "log_bad_appid",
        });
        return;
      }
      sendJson(200, {
        ret: "0",
        errmsg: "",
        log_id: "log_models_1",
        data: {
          scene: "web_turbo_video_generator",
          config: {
            models: [
              {
                key: "Seedance_2.5_draft",
                name: "Seedance 2.5 Draft",
                disabled: false,
                supported_ratio_list: [0, 2, 13, 3, 4, 5, 6],
                total_limit: 50,
                image_total_limit: 30,
                video_total_limit: 10,
                is_support_first_frame_image: true,
                is_support_last_frame_image: true,
                creation_mode_config: {
                  modes: [
                    { key: "reference_generation", enabled: true },
                    { key: "video_edit", enabled: true },
                    { key: "video_extend", enabled: true },
                    { key: "first_last_frame", enabled: true },
                  ],
                },
                parameter_config: {
                  dimensions: [
                    {
                      key: "duration",
                      default_value: "10",
                      range_config: { min_value: 4, max_value: 30, step: 1 },
                    },
                  ],
                },
              },
              {
                key: "Seedance_2.5",
                name: "Seedance 2.5",
                disabled: false,
                supported_ratio_list: [0, 2, 13, 3, 4, 5, 6, 7],
                total_limit: 50,
                image_total_limit: 30,
                video_total_limit: 10,
                audio_total_limit: 10,
                is_support_first_frame_image: true,
                is_support_last_frame_image: true,
                creation_mode_config: {
                  modes: [
                    { key: "reference_generation", enabled: true },
                    { key: "video_edit", enabled: true },
                    { key: "video_extend", enabled: true },
                    { key: "first_last_frame", enabled: true },
                  ],
                },
                parameter_config: {
                  dimensions: [
                    {
                      key: "duration",
                      default_value: "10",
                      range_config: { min_value: 4, max_value: 30, step: 1 },
                    },
                    {
                      key: "resolution",
                      default_value: "720p",
                      option_list: [
                        { value: "480p", disabled: false },
                        { value: "720p", disabled: false },
                        { value: "1080p", disabled: false },
                        { value: "4k", disabled: false },
                        { value: "8k_disabled", disabled: true },
                      ],
                    },
                  ],
                },
              },
              {
                key: "wan3.0",
                name: "Wan 3.0",
                disabled: false,
                supported_ratio_list: [0, 2, 3, 4, 5, 6],
                image_total_limit: 10,
                video_total_limit: 5,
                is_support_first_frame_image: true,
                is_support_last_frame_image: true,
                parameter_config: {
                  dimensions: [
                    {
                      key: "duration",
                      default_value: "10",
                      range_config: { min_value: 4, max_value: 30, step: 1 },
                    },
                    {
                      key: "resolution",
                      default_value: "720p",
                      option_list: [
                        { value: "480p", disabled: false },
                        { value: "720p", disabled: false },
                        { value: "1080p", disabled: false },
                      ],
                    },
                  ],
                },
              },
              ...state.extraLiveModels,
            ],
          },
        },
      });
      return;
    }

    // get_commerce_auth_info
    if (req.method === "POST" && url.pathname === "/api/biz/v1/commerce/get_commerce_auth_info") {
      const modelKey = parsedBody?.model_key || parsedBody?.model_name;
      const resVal = parsedBody?.resolution;
      let amount = 20;
      if (modelKey === "Seedance_2.5_draft") amount = 9;
      else if (modelKey === "Seedance_2.5" && resVal === "480p") amount = 12;
      else if (modelKey === "Seedance_2.5" && resVal === "720p") amount = 20;
      else if (modelKey === "Seedance_2.5" && resVal === "1080p") amount = 64;
      else if (modelKey === "Seedance_2.5" && resVal === "4k") amount = 99;
      else if (modelKey === "seedance2.0_direct" && resVal === "720p") amount = 8;
      else if (modelKey === "Seedance_2.0_mini_lite") amount = 4;

      sendJson(200, {
        ret: "0",
        errmsg: "",
        log_id: "log_auth_info_1",
        data: {
          resource_id: `cc_biz_video_agent_${modelKey}`,
          benefit_type: `cc_biz_video_agent_${modelKey}`,
          resource_type: "aigc",
          amount,
          check_deduct_status: 1,
        },
      });
      return;
    }

    // upload_file
    if (req.method === "POST" && url.pathname === "/api/web/v1/common/upload_file") {
      if (!contentType.includes("multipart/form-data")) {
        sendJson(400, { ret: "-3", errmsg: "Expected multipart/form-data" });
        return;
      }
      const idNum = ++state.uploadCounter;
      const bodyStr = rawBody.toString("latin1");
      const assetTypeMatch = bodyStr.match(/name="asset_type"\r\n\r\n([^\r\n]+)/);
      const assetType = assetTypeMatch ? assetTypeMatch[1] : "2";
      sendJson(200, {
        ret: "0",
        errmsg: "",
        log_id: `log_up_${idNum}`,
        data: {
          asset_id: `766000000000000${idNum}`,
          pippit_asset_id: `373000000${idNum}`,
          file_id: `373000000${idNum}`,
          download_url: `https://p3-sign.douyinpic.com/tos-cn-i-wipe09lpyt/asset_${idNum}.png?x-expires=1800000000&amp;x-signature=sig_${idNum}`,
          format: assetType === "1" ? "mp4" : assetType === "4" ? "mp3" : "png",
          width: 1280,
          height: 720,
          duration_ms: assetType === "1" ? 5000 : 0,
        },
      });
      return;
    }

    // submit_run
    if (req.method === "POST" && url.pathname === "/api/biz/v1/agent/submit_run") {
      if (parsedBody?.user_info?.app_id !== "795647") {
        sendJson(200, {
          ret: "-3",
          errmsg: "bad request: user_info.app_id must be string '795647'",
          log_id: "log_submit_bad_appid",
        });
        return;
      }
      const threadId = parsedBody.thread_id;
      const runId = parsedBody.run_id;
      const runObj = {
        thread_id: threadId,
        run_id: runId,
        state: 1, // queued initially
        entry_list: [],
      };
      state.runs.set(`${threadId}:${runId}`, runObj);
      state.threads.set(threadId, {
        thread_id: threadId,
        run_list: [runObj],
      });
      sendJson(200, {
        ret: "0",
        errmsg: "",
        log_id: "log_submit_ok",
        data: {
          run: {
            thread_id: threadId,
            run_id: runId,
            state: 1,
          },
          web_thread_link: `https://www.xiaoyunque.com/thread/${threadId}`,
        },
      });
      return;
    }

    // get_run
    if (req.method === "POST" && url.pathname === "/api/biz/v1/agent/get_run") {
      const key = `${parsedBody?.thread_id}:${parsedBody?.run_id}`;
      const runObj = state.runs.get(key);
      if (!runObj) {
        sendJson(200, { ret: "16017", errmsg: "ThreadNotFound", log_id: "log_get_run_404" });
        return;
      }
      sendJson(200, {
        ret: "0",
        errmsg: "",
        log_id: "log_get_run_ok",
        data: {
          run: runObj,
        },
      });
      return;
    }

    // get_thread
    if (req.method === "POST" && url.pathname === "/api/biz/v1/agent/get_thread") {
      const threadObj = state.threads.get(parsedBody?.thread_id);
      if (!threadObj) {
        sendJson(200, { ret: "16017", errmsg: "ThreadNotFound", log_id: "log_get_thread_404" });
        return;
      }
      sendJson(200, {
        ret: "0",
        errmsg: "",
        log_id: "log_get_thread_ok",
        data: {
          thread: threadObj,
        },
      });
      return;
    }

    // cancel_run
    if (req.method === "POST" && url.pathname === "/api/biz/v1/agent/cancel_run") {
      const key = `${parsedBody?.thread_id}:${parsedBody?.run_id}`;
      const runObj = state.runs.get(key);
      if (runObj) {
        runObj.state = 5;
      }
      sendJson(200, {
        ret: "0",
        errmsg: "",
        log_id: "log_cancel_ok",
        data: {},
      });
      return;
    }

    sendJson(404, { ret: "404", errmsg: `Unhandled route ${req.method} ${url.pathname}` });
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  const tempDir = await mkdtemp(join(tmpdir(), "xyq-plugin-test-"));

  t.after(async () => {
    if (savedEnvAccessKey !== undefined) {
      process.env.XYQ_ACCESS_KEY = savedEnvAccessKey;
    } else {
      delete process.env.XYQ_ACCESS_KEY;
    }
    if (savedEnvAccessKeyFile !== undefined) {
      process.env.XYQ_ACCESS_KEY_FILE = savedEnvAccessKeyFile;
    } else {
      delete process.env.XYQ_ACCESS_KEY_FILE;
    }
    await new Promise((resolve) => server.close(resolve));
    await rm(tempDir, { recursive: true, force: true });
  });

  return { server, baseUrl, tempDir, state };
}

test("index.mjs exports only the plugin function and _internal, and all tools satisfy NovaDesk schema rules", async (t) => {
  const f = await startFakeXYQServer(t);

  const exportedFunctions = Object.entries(pluginModule).filter(([, v]) => typeof v === "function");
  assert.equal(exportedFunctions.length, 1, "index.mjs must export exactly one function");
  assert.equal(exportedFunctions[0][0], "XiaoYunQuePlugin");
  assert.equal(typeof _internal, "object");
  assert.notEqual(_internal, null);

  const hooks = await XiaoYunQuePlugin(
    { directory: f.tempDir },
    {
      baseUrl: f.baseUrl,
      cookie: f.state.validCookie,
      now: FIXED_NOW_MS,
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
    assert.equal(typeof def.description, "string");
    assert.ok(def.description.length > 20);
    assert.ok(def.args && typeof def.args === "object");
    assert.equal(def.args.type, "object");
    assert.equal(typeof def.args.properties, "object");
    assert.equal(typeof def.execute, "function");
  }
});

test("missing cookie returns clear configuration instructions, while offline list_video_models works without credentials", async (t) => {
  const f = await startFakeXYQServer(t);
  const savedCookie = process.env.XYQ_COOKIE;
  const savedCookieFile = process.env.XYQ_COOKIE_FILE;
  delete process.env.XYQ_COOKIE;
  delete process.env.XYQ_COOKIE_FILE;
  t.after(() => {
    if (savedCookie !== undefined) process.env.XYQ_COOKIE = savedCookie;
    if (savedCookieFile !== undefined) process.env.XYQ_COOKIE_FILE = savedCookieFile;
  });

  const hooks = await XiaoYunQuePlugin({}, { baseUrl: f.baseUrl });

  // Offline / credential-less list_video_models returns static table
  const seedanceList = await hooks.tool.list_video_models.execute({});
  assert.equal(seedanceList.source, "static");
  assert.equal(seedanceList.models.length, 9);
  assert.ok(seedanceList.models.every((m) => m.key.toLowerCase().includes("seedance")));

  const allList = await hooks.tool.list_video_models.execute({ offline: true, seedance_only: false });
  assert.equal(allList.models.length, 11);

  // Calling account without cookies throws clear configuration instructions
  await assert.rejects(
    () => hooks.tool.account.execute({}),
    /XiaoYunQue cookies are not configured.*DevTools.*Application.*Cookies.*sessionid/i
  );
});

test("cookie file parsing supports all 4 formats, filters by xiaoyunque.com domain, and re-reads when mtime changes", async (t) => {
  const f = await startFakeXYQServer(t);

  // Format (a): Browser extension JSON export {"cookies":[...], "localStorage":[...]}
  const extJson = JSON.stringify({
    cookies: [
      { name: "sessionid", value: "sess_from_ext_a", domain: ".xiaoyunque.com" },
      { name: "sid_tt", value: "sid_from_ext_a", domain: "www.xiaoyunque.com" },
      { name: "evil_cookie", value: "should_be_filtered", domain: ".bilibili.com" },
      { name: "other_domain", value: "ignored", domain: "notxiaoyunque.com" },
    ],
    localStorage: [{ key: "XYQ_LOGIN_RESULT", value: "{}" }],
  });
  const parsedA = _internal.parseCookieFileContent(extJson);
  assert.equal(parsedA.cookieHeader, "sessionid=sess_from_ext_a; sid_tt=sid_from_ext_a");

  // Format (b): Plain JSON array [{name, value}]
  const plainJson = JSON.stringify([
    { name: "sessionid", value: "sess_from_arr_b" },
    { name: "uid_tt", value: "uid_from_arr_b", domain: "xiaoyunque.com" },
    { name: "foreign", value: "no", domain: "example.com" },
  ]);
  const parsedB = _internal.parseCookieFileContent(plainJson);
  assert.equal(parsedB.cookieHeader, "sessionid=sess_from_arr_b; uid_tt=uid_from_arr_b");

  // Format (c): Netscape cookies.txt (including #HttpOnly_ prefix)
  const netscapeTxt = [
    "# Netscape HTTP Cookie File",
    "# https://curl.se/docs/http-cookies.html",
    "",
    "#HttpOnly_.xiaoyunque.com\tTRUE\t/\tTRUE\t1800000000\tsessionid\tsess_from_netscape_c",
    "www.xiaoyunque.com\tFALSE\t/\tTRUE\t1800000000\tttwid\tttwid_val_c",
    ".douyin.com\tTRUE\t/\tTRUE\t1800000000\tsessionid\twrong_domain_cookie",
  ].join("\n");
  const parsedC = _internal.parseCookieFileContent(netscapeTxt);
  assert.equal(parsedC.cookieHeader, "sessionid=sess_from_netscape_c; ttwid=ttwid_val_c");

  // Format (d): Raw Cookie header text file
  const rawTxt = "Cookie: sessionid=sess_from_raw_d; sid_guard=guard_d\n";
  const parsedD = _internal.parseCookieFileContent(rawTxt);
  assert.equal(parsedD.cookieHeader, "sessionid=sess_from_raw_d; sid_guard=guard_d");

  // Test mtime change re-reading in XiaoYunQueClient
  const cookieFilePath = join(f.tempDir, "xyq-cookies.json");
  await writeFile(cookieFilePath, extJson);
  const pastTime = new Date(Date.now() - 10_000);
  await utimes(cookieFilePath, pastTime, pastTime);

  const hooks = await XiaoYunQuePlugin(
    {},
    {
      baseUrl: f.baseUrl,
      cookieFile: cookieFilePath,
      now: FIXED_NOW_MS,
    }
  );

  await hooks.tool.account.execute({});
  const firstWsReq = f.state.requests.find((r) => r.pathname === "/api/web/v1/workspace/get_user_workspace");
  assert.equal(firstWsReq.headers.cookie, "sessionid=sess_from_ext_a; sid_tt=sid_from_ext_a");

  // Now update the cookie file and bump its mtime
  await writeFile(cookieFilePath, rawTxt);
  const futureTime = new Date(Date.now() + 10_000);
  await utimes(cookieFilePath, futureTime, futureTime);

  await hooks.tool.cancel_task.execute({ task_id: "t_1:r_1" });
  const cancelReq = f.state.requests.find((r) => r.pathname === "/api/biz/v1/agent/cancel_run");
  assert.equal(cancelReq.headers.cookie, "sessionid=sess_from_raw_d; sid_guard=guard_d");
});

test("commerce MD5 sign headers, workspace auto-fetch & caching, teamId header, and account non-sensitive output", async (t) => {
  const f = await startFakeXYQServer(t);
  const hooks = await XiaoYunQuePlugin(
    {},
    {
      baseUrl: f.baseUrl,
      cookie: f.state.validCookie,
      teamId: "team_42",
      now: FIXED_NOW_MS,
    }
  );

  const acc = await hooks.tool.account.execute({});
  assert.deepEqual(acc, {
    workspace: {
      workspace_id: "7600000000000000123",
      space_id: "7600000000000000456",
      space_idc: "hl",
    },
    credit: {
      vip_credit: 2000,
      gift_credit: 120,
      purchase_credit: 50,
      free_credits: 30,
      total: 2200,
    },
    vip: {
      flag: true,
      cur_vip_level: "pro",
      vip_level_name: "pro (标准会员)",
      end_time: 1800000000,
    },
  });
  assert.ok(!("uid" in acc.vip), "account must never return uid");
  assert.doesNotMatch(JSON.stringify(acc), /sensitive_uid/);

  // Verify commerce MD5 sign headers on both /commerce/v1/benefits/user_credit and /commerce/v1/subscription/user_info
  const creditReq = f.state.requests.find((r) => r.pathname === "/commerce/v1/benefits/user_credit");
  const vipReq = f.state.requests.find((r) => r.pathname === "/commerce/v1/subscription/user_info");
  assert.ok(creditReq);
  assert.ok(vipReq);

  assert.equal(creditReq.headers.appid, "795647");
  assert.equal(creditReq.headers.pf, "7");
  assert.equal(creditReq.headers.appvr, "5.8.0");
  assert.equal(creditReq.headers["sign-ver"], "1");
  assert.equal(creditReq.headers.tdid, "");
  assert.equal(creditReq.headers["device-time"], String(FIXED_UNIX_SEC));
  assert.equal(creditReq.headers.sign, computeExpectedMd5Sign("/commerce/v1/benefits/user_credit", FIXED_UNIX_SEC));
  assert.equal(creditReq.headers["x-team-id"], "team_42");
  assert.equal(creditReq.headers.origin, "https://www.xiaoyunque.com");
  assert.equal(creditReq.headers.referer, "https://www.xiaoyunque.com/home");

  assert.equal(vipReq.headers["device-time"], String(FIXED_UNIX_SEC));
  assert.equal(vipReq.headers.sign, computeExpectedMd5Sign("/commerce/v1/subscription/user_info", FIXED_UNIX_SEC));

  // Verify workspace is cached and not re-fetched on subsequent calls
  assert.equal(f.state.workspaceCalls, 1);
  const liveModels = await hooks.tool.list_video_models.execute({ with_prices: true });
  assert.equal(f.state.workspaceCalls, 1, "workspace_id should be cached in memory");
  assert.equal(liveModels.source, "live");
  assert.equal(liveModels.models.length, 2, "seedance_only=true filters out wan3.0");
  assert.equal(liveModels.models[0].key, "Seedance_2.5_draft");
  assert.equal(liveModels.models[0].resolutions, "server default 720p");
  assert.equal(liveModels.models[0].credits_per_second.default, 9);
  assert.deepEqual(liveModels.models[1].resolutions, ["480p", "720p", "1080p", "4k"]);
  assert.ok(liveModels.models[1].ratios.includes("2:1"), "Should map Pippit CLI ratio code 7 to 2:1");
  assert.equal(liveModels.models[1].credits_per_second["720p"], 20);
});

test("model validation, Seedance_2.5_draft handling, output_format rejection, audio=false prompt suffix, and unknown live model warning", async (t) => {
  const f = await startFakeXYQServer(t);
  const hooks = await XiaoYunQuePlugin(
    {},
    {
      baseUrl: f.baseUrl,
      cookie: f.state.validCookie,
      workspaceId: "7600000000000000123",
      now: FIXED_NOW_MS,
    }
  );

  const reqCountBefore = f.state.requests.length;

  // 1. Bad aspect_ratio on wan3.0 ('21:9' is not supported on wan3.0)
  await assert.rejects(
    () =>
      hooks.tool.create_video.execute({
        prompt: "Test wan ratio",
        model: "wan3.0",
        aspect_ratio: "21:9",
      }),
    /Invalid 'aspect_ratio' \("21:9"\) for model "wan3\.0"\. Allowed values: adaptive, 16:9, 9:16, 1:1, 4:3, 3:4/
  );

  // 2. Bad aspect_ratio on happyhorse-1.1 ('adaptive' is not supported on happyhorse-1.1)
  await assert.rejects(
    () =>
      hooks.tool.create_video.execute({
        prompt: "Test happyhorse ratio",
        model: "happyhorse-1.1",
        aspect_ratio: "adaptive",
      }),
    /Invalid 'aspect_ratio' \("adaptive"\) for model "happyhorse-1\.1"\. Allowed values: 16:9, 21:9, 9:16, 1:1, 4:3, 3:4/
  );

  // 3. Bad duration on seedance2.0_vision (4..15s allowed)
  await assert.rejects(
    () =>
      hooks.tool.create_video.execute({
        prompt: "Test duration",
        model: "seedance2.0_vision",
        duration: 25,
      }),
    /Invalid 'duration' \(25\) for model "seedance2\.0_vision"\. Allowed range: 4\.\.15 seconds/
  );

  // 4. Bad resolution on seedance2.0_fast_vision (only 480p, 720p allowed)
  await assert.rejects(
    () =>
      hooks.tool.create_video.execute({
        prompt: "Test resolution",
        model: "seedance2.0_fast_vision",
        resolution: "1080p",
      }),
    /Invalid 'resolution' \("1080p"\) for model "seedance2\.0_fast_vision"\. Allowed values: 480p, 720p/
  );

  // 5. output_format "mov" rejected
  await assert.rejects(
    () =>
      hooks.tool.create_video.execute({
        prompt: "Test mov",
        output_format: "mov",
      }),
    /Invalid 'output_format' \("mov"\): XiaoYunQue only outputs MP4 \("mp4"\)/
  );

  assert.equal(f.state.requests.length, reqCountBefore, "Validation failures must not send HTTP requests");

  // 6. Seedance_2.5_draft + audio: false -> no resolution in param, draft: true, prompt suffix + audio_control: "prompt_hint"
  const draftCreated = await hooks.tool.create_video.execute({
    prompt: "一只橘猫在窗台打盹",
    model: "Seedance_2.5_draft",
    duration: 6,
    aspect_ratio: "16:9",
    audio: false,
  });

  assert.equal(draftCreated.model, "Seedance_2.5_draft");
  assert.equal(draftCreated.audio_control, "prompt_hint");
  assert.equal(draftCreated.params_sent.draft, true);
  assert.equal("resolution" in draftCreated.params_sent, false, "Seedance_2.5_draft must omit resolution");
  assert.equal(draftCreated.params_sent.task_type, "reference");
  assert.equal(
    draftCreated.params_sent.prompt,
    "一只橘猫在窗台打盹（全片无对白、无旁白、无背景音乐，静音）"
  );
  assert.equal(draftCreated.estimated_credits, 54); // 9 credits/s * 6s

  // Verify exact submit_run request shape on the wire
  const submitReq = f.state.requests.findLast((r) => r.pathname === "/api/biz/v1/agent/submit_run");
  assert.ok(submitReq);
  assert.equal(submitReq.body.agent_name, "pippit_video_part_agent");
  assert.equal(submitReq.body.entrance_from, "web");
  assert.strictEqual(submitReq.body.user_info.app_id, "795647", "user_info.app_id must be a string '795647'");
  assert.equal(submitReq.body.user_info.workspace_id, "7600000000000000123");
  assert.equal(submitReq.body.user_info.consumer_uid, "0");

  // Double-encoded param inside message.content[0].data
  const content0 = submitReq.body.message.content[0];
  assert.equal(content0.type, "data");
  assert.equal(content0.sub_type, "biz/x_data_direct_tool_call_req");
  const outerData = JSON.parse(content0.data);
  assert.equal(outerData.tool_name, "biz/x_tool_name_video_part");
  assert.equal(typeof outerData.param, "string", "outerData.param must be a JSON string (double-encoded)");
  const innerParam = JSON.parse(outerData.param);
  assert.deepEqual(innerParam.images, []);
  assert.deepEqual(innerParam.videos, []);
  assert.deepEqual(innerParam.audios, []);
  assert.equal(innerParam.draft, true);
  assert.equal("resolution" in innerParam, false);

  // babi_param query param matches run_extra.babi_param
  assert.ok(submitReq.searchParams.babi_param, "submit_run must include ?babi_param= query param");
  const queryBabi = JSON.parse(submitReq.searchParams.babi_param);
  const runExtra = JSON.parse(submitReq.body.run_extra);
  assert.deepEqual(queryBabi, runExtra.babi_param);
  assert.equal(queryBabi.user_message_id, submitReq.body.message.message_id);

  // 7. Seedance 2.5 draft -> final upgrade via draft_task_id
  const upgradeRes = await hooks.tool.create_video.execute({
    draft_task_id: "44511698700",
  });
  assert.deepEqual(upgradeRes.params_sent, {
    draft: false,
    draft_task_id: "44511698700",
    model: "Seedance_2.5_draft",
    prompt: "",
  });

  // 8. Unknown model key allowed with warning if live get_available_model_list contains it
  f.state.extraLiveModels.push({
    key: "Seedance_3.0_preview",
    name: "Seedance 3.0 Preview",
    disabled: false,
    supported_ratio_list: [0, 2, 3],
    parameter_config: {
      dimensions: [
        { key: "duration", default_value: "5", range_config: { min_value: 4, max_value: 10, step: 1 } },
        { key: "resolution", default_value: "1080p", option_list: [{ value: "1080p", disabled: false }] },
      ],
    },
  });
  const customModelRes = await hooks.tool.create_video.execute({
    prompt: "Testing future model",
    model: "Seedance_3.0_preview",
    duration: 5,
    resolution: "1080p",
  });
  assert.equal(customModelRes.model, "Seedance_3.0_preview");
  assert.match(customModelRes.warning, /not in the static model table/i);
});

test("upload_image multipart upload, first_last_frame mode -> generate_type 1 + images order, and estimate_credits", async (t) => {
  const f = await startFakeXYQServer(t);
  const hooks = await XiaoYunQuePlugin(
    {},
    {
      baseUrl: f.baseUrl,
      cookie: f.state.validCookie,
      workspaceId: "7600000000000000123",
      now: FIXED_NOW_MS,
    }
  );

  // Write two local PNG files for first_frame and last_frame
  const firstFramePath = join(f.tempDir, "first.png");
  const lastFramePath = join(f.tempDir, "last.png");
  const validPngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01, 0x02, 0x03, 0x04]);
  await writeFile(firstFramePath, validPngBytes);
  await writeFile(lastFramePath, validPngBytes);

  // Test upload_image tool directly with local path
  const uploadedFirst = await hooks.tool.upload_image.execute({ path: firstFramePath });
  assert.equal(uploadedFirst.asset_id, "7660000000000001001");
  assert.equal(uploadedFirst.pippit_asset_id, "3730000001001");
  assert.equal(uploadedFirst.width, 1280);
  assert.equal(uploadedFirst.height, 720);
  assert.equal(uploadedFirst.format, "png");
  assert.ok(!uploadedFirst.url.includes("&amp;"), "upload_image URL must be HTML-unescaped");

  // Reject invalid image format (.txt)
  const txtPath = join(f.tempDir, "notes.txt");
  await writeFile(txtPath, "hello world");
  await assert.rejects(
    () => hooks.tool.upload_image.execute({ path: txtPath }),
    /Unsupported image format/
  );

  // First-last-frame generation using uploaded object for first_frame and local path for last_frame
  const flCreated = await hooks.tool.create_video.execute({
    prompt: "镜头从首帧平滑过渡到尾帧",
    model: "Seedance_2.5",
    duration: 5,
    aspect_ratio: "16:9",
    resolution: "720p",
    first_frame: uploadedFirst,
    last_frame: lastFramePath,
  });

  assert.equal(flCreated.params_sent.generate_type, 1);
  assert.equal(flCreated.params_sent.task_type, "reference");
  assert.equal(flCreated.params_sent.images.length, 2);
  assert.equal(flCreated.params_sent.images[0].asset_id, "7660000000000001001", "images[0] must be first_frame");
  assert.equal(flCreated.params_sent.images[1].asset_id, "7660000000000001002", "images[1] must be last_frame");
  assert.equal("url" in flCreated.params_sent.images[0], false, "params_sent must strip asset URLs");

  // However, the wire param sent to submit_run must keep the asset URLs
  const submitReq = f.state.requests.findLast((r) => r.pathname === "/api/biz/v1/agent/submit_run");
  const wireParam = JSON.parse(JSON.parse(submitReq.body.message.content[0].data).param);
  assert.equal(wireParam.generate_type, 1);
  assert.equal(wireParam.images[0].asset_id, "7660000000000001001");
  assert.equal(wireParam.images[1].asset_id, "7660000000000001002");
  assert.match(wireParam.images[0].url, /^https:\/\/p3-sign\.douyinpic\.com\//);

  // Test estimate_credits for Seedance_2.5_draft (no resolution sent) and seedance2.0_direct (output_plus_reference)
  const estDraft = await hooks.tool.estimate_credits.execute({
    model: "Seedance_2.5_draft",
    duration: 8,
  });
  assert.equal(estDraft.per_second, 9);
  assert.equal(estDraft.total, 72);
  assert.equal(estDraft.check_deduct_status, 1);
  assert.equal(estDraft.balance.total, 2200);
  const draftAuthReq = f.state.requests.findLast((r) => r.pathname === "/api/biz/v1/commerce/get_commerce_auth_info");
  assert.equal("resolution" in draftAuthReq.body, false, "get_commerce_auth_info must omit resolution for Seedance_2.5_draft");
  assert.deepEqual(draftAuthReq.body.parameter_values, {});

  const estDirect = await hooks.tool.estimate_credits.execute({
    model: "seedance2.0_direct",
    resolution: "720p",
    duration: 6,
    ref_video_seconds: 4.2,
  });
  assert.equal(estDirect.pricing_policy, "output_plus_reference");
  assert.equal(estDirect.per_second, 8);
  assert.equal(estDirect.total, 8 * (6 + 5)); // 6s + ceil(4.2s)=5s -> 11s * 8 = 88
});

test("get_task normalization for queued/running/completed (with &amp; in URL)/failed, fallback to get_thread, and wait_task timeout", async (t) => {
  const f = await startFakeXYQServer(t);
  const hooks = await XiaoYunQuePlugin(
    {},
    {
      baseUrl: f.baseUrl,
      cookie: f.state.validCookie,
      workspaceId: "7600000000000000123",
      now: FIXED_NOW_MS,
    }
  );

  const created = await hooks.tool.create_video.execute({
    prompt: "Test lifecycle",
    model: "Seedance_2.5",
    duration: 5,
  });
  const taskId = created.task_id;
  const runObj = f.state.runs.get(taskId);

  // 1. State 1 -> queued
  const qRes = await hooks.tool.get_task.execute({ task_id: taskId });
  assert.equal(qRes.status, "queued");
  assert.equal(qRes.state, 1);

  // 2. State 2 -> running with biz/x_data_predict_info
  runObj.state = 2;
  runObj.entry_list = [
    {
      type: 1,
      message: {
        content: [
          {
            type: "data",
            sub_type: "biz/x_data_predict_info",
            data: JSON.stringify({
              predict_duration: 80_000, // 80s
              generate_start_time: FIXED_UNIX_SEC - 20, // started 20s ago -> ETA ~60s
            }),
          },
        ],
      },
    },
  ];
  const rRes = await hooks.tool.get_task.execute({ task_id: taskId });
  assert.equal(rRes.status, "running");
  assert.equal(rRes.eta_seconds, 60);

  // 3. wait_task timeout while still running
  const timedOut = await hooks.tool.wait_task.execute({
    task_id: taskId,
    timeout_seconds: 0.12,
    interval_seconds: 0.04,
  });
  assert.equal(timedOut.timed_out, true);
  assert.equal(timedOut.status, "running");
  assert.match(timedOut.message, /Call wait_task again/i);

  // 4. State 3 -> completed with realistic biz/x_data_video artifact containing &amp; in URL
  runObj.state = 3;
  runObj.credit_consumption = {
    pre_deduct_credits: "0",
    actual_deduct_credits: "100",
    returned_credits: "0",
    status: 4,
  };
  runObj.entry_list.push({
    type: 2,
    artifact: {
      artifact_id: "4780000001",
      thread_id: created.thread_id,
      run_id: created.run_id,
      content: [
        {
          type: "data",
          sub_type: "biz/x_data_video",
          pippit_asset_id: "4788888888",
          data: JSON.stringify({
            video: {
              asset_id: "7670000000000001",
              metadata: {
                width: 1280,
                height: 720,
                duration_ms: 5000,
                ratio: "16:9",
              },
              url: "https://v26-xyq-video.jianying.com/video/tos/cn/v1.mp4?a=1&amp;mime_type=video_mp4&amp;download=true",
              download_url:
                "https://v26-xyq-video.jianying.com/video/tos/cn/v1.mp4?a=1&amp;mime_type=video_mp4&amp;download=true",
              preview_url: "https://v26-xyq-video.jianying.com/video/tos/cn/v1_preview.mp4?a=1&amp;mime_type=video_mp4",
              cover_url: "https://p3-sign.douyinpic.com/cover.jpg?x=1&amp;y=2",
              render_task_id: "44511698700",
              vid: "v0dc76g100001",
              width: 1280,
              height: 720,
            },
          }),
        },
      ],
    },
  });

  const cRes = await hooks.tool.get_task.execute({ task_id: taskId });
  assert.equal(cRes.status, "completed");
  assert.deepEqual(cRes.credit_consumption, {
    actual_deduct_credits: 100,
    returned_credits: 0,
  });
  assert.equal(cRes.videos.length, 1);
  assert.equal(
    cRes.videos[0].video_url,
    "https://v26-xyq-video.jianying.com/video/tos/cn/v1.mp4?a=1&mime_type=video_mp4&download=true"
  );
  assert.equal(
    cRes.videos[0].preview_url,
    "https://v26-xyq-video.jianying.com/video/tos/cn/v1_preview.mp4?a=1&mime_type=video_mp4"
  );
  assert.equal(cRes.videos[0].cover_url, "https://p3-sign.douyinpic.com/cover.jpg?x=1&y=2");
  assert.equal(cRes.videos[0].width, 1280);
  assert.equal(cRes.videos[0].height, 720);
  assert.equal(cRes.videos[0].duration_ms, 5000);
  assert.equal(cRes.videos[0].render_task_id, "44511698700");
  assert.equal(cRes.videos[0].draft_task_id, "44511698700");
  assert.equal(cRes.videos[0].pippit_asset_id, "4788888888");

  // 5. State 4 -> failed with fail_reason
  runObj.state = 4;
  runObj.fail_reason = {
    code: 99999,
    message: "内容涉及侵犯他人权益",
    detail: "内容涉及侵犯他人权益",
  };
  const fRes = await hooks.tool.get_task.execute({
    thread_id: created.thread_id,
    run_id: created.run_id,
  });
  assert.equal(fRes.status, "failed");
  assert.deepEqual(fRes.fail_reason, {
    code: 99999,
    message: "内容涉及侵犯他人权益",
  });
});

test("ret 1015 -> login error, ret 16012 -> anti-bot error, and cookie values redacted from all errors", async (t) => {
  const f = await startFakeXYQServer(t);
  const secretCookie = "sessionid=super_secret_sess_999; sid_tt=super_secret_sid_888";

  const hooks = await XiaoYunQuePlugin(
    {},
    {
      baseUrl: f.baseUrl,
      cookie: secretCookie,
      workspaceId: "7600000000000000123",
      now: FIXED_NOW_MS,
    }
  );

  // 1. ret 1015 -> login error message with cookie values redacted even if server echoes them
  f.state.customHandler = async (req, sendJson) => {
    if (req.pathname === "/api/biz/v1/agent/cancel_run") {
      sendJson(200, {
        ret: "1015",
        errmsg: `login expired for ${secretCookie}`,
        log_id: "log_1015_test",
      });
      return true;
    }
    return false;
  };

  let loginErr = null;
  try {
    await hooks.tool.cancel_task.execute({ task_id: "t1:r1" });
  } catch (err) {
    loginErr = err;
  }
  assert.ok(loginErr);
  assert.match(loginErr.message, /cookie expired or invalid, re-export cookies/i);
  assert.match(loginErr.message, /ret=1015/);
  assert.match(loginErr.message, /log_id=log_1015_test/);
  assert.ok(!loginErr.message.includes("super_secret_sess_999"), "sessionid value must be redacted");
  assert.ok(!loginErr.message.includes("super_secret_sid_888"), "sid_tt value must be redacted");
  assert.match(loginErr.message, /\[REDACTED\]/);

  // 2. ret 16012 -> anti-bot verification required message
  f.state.customHandler = async (req, sendJson) => {
    if (req.pathname === "/api/biz/v1/agent/cancel_run") {
      sendJson(200, {
        ret: "16012",
        errmsg: "CommonSharkBlockError",
        log_id: "log_16012_shark",
        starling_key: "shark_block_key",
      });
      return true;
    }
    return false;
  };

  let sharkErr = null;
  try {
    await hooks.tool.cancel_task.execute({ task_id: "t1:r1" });
  } catch (err) {
    sharkErr = err;
  }
  assert.ok(sharkErr);
  assert.match(
    sharkErr.message,
    /anti-bot verification required: open www\.xiaoyunque\.com in a browser, pass the captcha, re-export cookies/i
  );
  assert.match(sharkErr.message, /ret=16012/);
  assert.match(sharkErr.message, /log_id=log_16012_shark/);
  assert.match(sharkErr.message, /starling_key=shark_block_key/);
});

test("get_task fallback to get_thread + .mp4 regex fallback, upload_image URL/base64/>30MB, and create_video wait_seconds", async (t) => {
  const f = await startFakeXYQServer(t);
  const hooks = await XiaoYunQuePlugin(
    {},
    {
      baseUrl: f.baseUrl,
      cookie: f.state.validCookie,
      workspaceId: "7600000000000000123",
      now: FIXED_NOW_MS,
    }
  );

  // 1. upload_image via URL and base64, and > 30MB rejection
  const fromUrl = await hooks.tool.upload_image.execute({
    url: `${f.baseUrl}/public/sample.png`,
  });
  assert.equal(fromUrl.format, "png");

  const b64Png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0xaa]).toString("base64");
  const fromB64 = await hooks.tool.upload_image.execute({
    base64: `data:image/png;base64,${b64Png}`,
    filename: "inline.png",
  });
  assert.equal(fromB64.format, "png");

  const oversizedB64 = Buffer.alloc(_internal.MAX_UPLOAD_BYTES + 16, 0x41).toString("base64");
  await assert.rejects(
    () => hooks.tool.upload_image.execute({ base64: oversizedB64 }),
    /exceeds the 30 MB maximum limit/
  );

  // 2. Make get_run fail so get_task falls back to get_thread, and test .mp4 regex fallback
  f.state.customHandler = async (req, sendJson, state) => {
    if (req.pathname === "/api/biz/v1/agent/get_run") {
      sendJson(500, { ret: "-1", errmsg: "get_run unavailable" });
      return true;
    }
    if (req.pathname === "/api/biz/v1/agent/submit_run") {
      const threadId = req.body.thread_id;
      const runId = req.body.run_id;
      const completedRun = {
        thread_id: threadId,
        run_id: runId,
        state: 3,
        entry_list: [
          {
            type: 1,
            message: {
              content: [
                {
                  type: "text",
                  data: "Result ready: https://v26-xyq-video.jianying.com/fallback/out.mp4?token=1&amp;flag=2",
                },
              ],
            },
          },
        ],
      };
      state.threads.set(threadId, {
        thread_id: threadId,
        run_list: [completedRun],
      });
      sendJson(200, {
        ret: "0",
        errmsg: "",
        data: {
          run: { thread_id: threadId, run_id: runId, state: 3 },
        },
      });
      return true;
    }
    return false;
  };

  const waited = await hooks.tool.create_video.execute({
    prompt: "Test wait_seconds and get_thread fallback",
    model: "Seedance_2.0_mini_lite",
    duration: 4,
    wait_seconds: 1,
  });

  assert.equal(waited.status, "completed");
  assert.equal(waited.timed_out, false);
  assert.equal(waited.videos.length, 1);
  assert.equal(
    waited.videos[0].video_url,
    "https://v26-xyq-video.jianying.com/fallback/out.mp4?token=1&flag=2"
  );
});

test("Access-Key backend: accessKey / accessKeyFile / XYQ_ACCESS_KEY priority, Bearer header, no cookies or a_bogus, and file hot-reload", async (t) => {
  const f = await startFakeXYQServer(t);

  // 1. Plain-text accessKeyFile and JSON browser-credential.json parsing + hot-reload
  const akFilePath = join(f.tempDir, "access_key");
  await writeFile(akFilePath, `  ${f.state.validAccessKey}\n`, "utf8");

  const hooksFromFile = await XiaoYunQuePlugin(
    {},
    {
      skillBaseUrl: f.baseUrl,
      baseUrl: f.baseUrl,
      accessKeyFile: akFilePath,
      // Even when a cookie is present, Access-Key mode must be the default
      cookie: f.state.validCookie,
      teamId: "889900",
      now: FIXED_NOW_MS,
    }
  );

  const accRes = await hooksFromFile.tool.account.execute({});
  assert.equal(accRes.auth_mode, "access_key");
  assert.equal(accRes.team_id, "889900");
  assert.deepEqual(accRes.credit, {
    total: 1242,
    total_remain_amount: "1242",
  });

  const skillCreditReq = f.state.requests.findLast(
    (r) => r.pathname === "/api/biz/v1/skill/get_credit_balance"
  );
  assert.ok(skillCreditReq, "account must call POST /api/biz/v1/skill/get_credit_balance in Access-Key mode");
  assert.equal(skillCreditReq.headers.authorization, `Bearer ${f.state.validAccessKey}`);
  assert.equal(skillCreditReq.headers["user-agent"], "Pippit-CLI/1.0");
  assert.equal(skillCreditReq.headers["x-team-id"], "889900");
  assert.equal(skillCreditReq.headers.cookie, undefined, "Skill API must not send Cookie header");
  assert.equal("a_bogus" in skillCreditReq.searchParams, false, "Skill API must not add a_bogus");
  assert.equal("aid" in skillCreditReq.searchParams, false, "Skill API must not add web query params");
  assert.equal(f.state.workspaceCalls, 0, "Access-Key mode must not call get_user_workspace");

  // 2. Hot-reload accessKeyFile when updated to pippit-cli browser-credential.json format
  const rotatedKey = "rotated_test_ak_1111111111111111111111111111111111111111111111111111111111111111";
  f.state.validAccessKey = rotatedKey;
  await writeFile(
    akFilePath,
    JSON.stringify({ access_key: rotatedKey, updated_at: "2026-11-11T00:00:00Z" }),
    "utf8"
  );
  const futureTime = new Date(Date.now() + 10_000);
  await utimes(akFilePath, futureTime, futureTime);

  const accResAfterReload = await hooksFromFile.tool.account.execute({});
  assert.equal(accResAfterReload.credit.total, 1242);
  const reloadedReq = f.state.requests.findLast(
    (r) => r.pathname === "/api/biz/v1/skill/get_credit_balance"
  );
  assert.equal(reloadedReq.headers.authorization, `Bearer ${rotatedKey}`);

  // 3. Env XYQ_ACCESS_KEY fallback when options omit accessKey / accessKeyFile
  const envKey = "env_test_ak_2222222222222222222222222222222222222222222222222222222222222222";
  f.state.validAccessKey = envKey;
  process.env.XYQ_ACCESS_KEY = envKey;

  const hooksFromEnv = await XiaoYunQuePlugin(
    {},
    {
      baseUrl: f.baseUrl,
      now: FIXED_NOW_MS,
    }
  );
  const envAcc = await hooksFromEnv.tool.account.execute({});
  assert.equal(envAcc.auth_mode, "access_key");
  assert.equal(envAcc.team_id, "0");
  const envReq = f.state.requests.findLast(
    (r) => r.pathname === "/api/biz/v1/skill/get_credit_balance"
  );
  assert.equal(envReq.headers.authorization, `Bearer ${envKey}`);
  assert.equal("x-team-id" in envReq.headers, false, "X-Team-Id must be omitted when teamId is 0/empty");
});

test("Access-Key backend: list_video_models, estimate_credits, upload_image, create_video, get_task/wait_task MP4 download, and key redaction", async (t) => {
  const f = await startFakeXYQServer(t);
  const hooks = await XiaoYunQuePlugin(
    {},
    {
      baseUrl: f.baseUrl,
      accessKey: f.state.validAccessKey,
      now: FIXED_NOW_MS,
    }
  );

  // 1. list_video_models via /api/biz/v1/skill/get_available_model_list
  const liveModels = await hooks.tool.list_video_models.execute({ seedance_only: false });
  assert.equal(liveModels.source, "live");
  assert.ok(liveModels.models.some((m) => m.key === "Seedance_2.5"));
  assert.ok(liveModels.models.some((m) => m.key === "seedance2.0_fast_vision"));
  assert.ok(liveModels.models.some((m) => m.key === "wan3.0"));
  const modelListReq = f.state.requests.findLast(
    (r) => r.pathname === "/api/biz/v1/skill/get_available_model_list"
  );
  assert.ok(modelListReq);
  assert.deepEqual(modelListReq.body, {
    scene: "web_turbo_video_generator",
    source_model_key: "",
  });
  assert.equal(f.state.workspaceCalls, 0);

  // 2. estimate_credits via /api/biz/v1/skill/get_credit_balance + static pricing table
  const estFast = await hooks.tool.estimate_credits.execute({
    model: "seedance2.0_fast",
    resolution: "480p",
    duration: 4,
  });
  assert.equal(estFast.model, "seedance2.0_fast_vision");
  assert.equal(estFast.resolution, "480p");
  assert.equal(estFast.duration, 4);
  assert.equal(estFast.per_second, 3);
  assert.equal(estFast.total, 12);
  assert.equal(estFast.enough_balance, true);
  assert.equal(estFast.check_deduct_status, 1);
  assert.equal(estFast.balance.total, 1242);

  // 3. upload_image via /api/biz/v1/skill/upload_file
  const sampleImgPath = join(f.tempDir, "frame1.png");
  await writeFile(sampleImgPath, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  const uploaded = await hooks.tool.upload_image.execute({ path: sampleImgPath });
  assert.equal(uploaded.pippit_asset_id, "4840000001001");
  assert.equal(uploaded.asset_id, "4840000001001");
  assert.equal(uploaded.format, "png");
  const uploadReq = f.state.requests.findLast((r) => r.pathname === "/api/biz/v1/skill/upload_file");
  assert.ok(uploadReq);
  assert.match(uploadReq.rawBody.toString("latin1"), /name="file"; filename="frame1\.png"/);

  // 4. create_video in Access-Key mode (T2V with Seedance 2.0 Fast, 480p, 4s, audio=false)
  const createdT2V = await hooks.tool.create_video.execute({
    prompt: "a cat walking on a beach at sunset",
    model: "seedance2.0_fast_vision",
    resolution: "480p",
    duration: 4,
    aspect_ratio: "16:9",
    audio: false,
    seed: 7,
  });
  assert.equal(createdT2V.model, "seedance2.0_fast_vision");
  assert.equal(createdT2V.estimated_credits, 12);
  assert.equal(createdT2V.audio_control, "prompt_hint");

  const submitT2VReq = f.state.requests.findLast((r) => r.pathname === "/api/biz/v1/skill/submit_run");
  assert.ok(submitT2VReq);
  const babiParam = JSON.parse(submitT2VReq.searchParams.babi_param);
  assert.equal(babiParam.enter_from, "skill");
  assert.equal(babiParam.tool_id, "instant_video");
  assert.equal(submitT2VReq.body.agent_name, "pippit_video_part_agent");
  assert.equal(submitT2VReq.body.call_source, "pippit_cli");
  assert.deepEqual(submitT2VReq.body.video_part_tool_param, {
    prompt: `a cat walking on a beach at sunset${_internal.SILENT_PROMPT_SUFFIX}`,
    duration_sec: 4,
    ratio: "16:9",
    model: "seedance2.0_fast_vision",
    resolution: "480p",
    seed: 7,
  });

  // 5. create_video first_last_frame in Access-Key mode sends images: [{ pippit_asset_id }]
  const createdFL = await hooks.tool.create_video.execute({
    prompt: "camera pans smoothly",
    model: "Seedance_2.5",
    resolution: "720p",
    duration: 5,
    first_frame: uploaded,
    last_frame: sampleImgPath,
  });
  assert.equal(createdFL.params_sent.generate_type, 1);
  assert.equal(createdFL.params_sent.task_type, "reference");
  const submitFLReq = f.state.requests.findLast((r) => r.pathname === "/api/biz/v1/skill/submit_run");
  assert.deepEqual(submitFLReq.body.video_part_tool_param.images, [
    { pippit_asset_id: "4840000001001" },
    { pippit_asset_id: "4840000001002" },
  ]);
  assert.equal(submitFLReq.body.video_part_tool_param.generate_type, 1);
  assert.equal(submitFLReq.body.video_part_tool_param.task_type, "reference");

  // 6. get_task / wait_task via /api/biz/v1/skill/get_thread + local MP4 download
  const runObj = f.state.runs.get(createdT2V.task_id);
  runObj.state = 3;
  runObj.credit_consumption = {
    actual_deduct_credits: "36",
    returned_credits: "0",
  };
  runObj.entry_list.push({
    type: 2,
    artifact: {
      artifact_id: "4780000999",
      thread_id: createdT2V.thread_id,
      run_id: createdT2V.run_id,
      content: [
        {
          type: "data",
          sub_type: "biz/x_data_video",
          pippit_asset_id: "4849999999",
          data: JSON.stringify({
            video: {
              asset_id: "7670000000009999",
              metadata: {
                width: 854,
                height: 480,
                duration_ms: 4000,
                ratio: "16:9",
              },
              url: `${f.baseUrl}/public/sample.mp4?download=true&amp;v=1`,
              download_url: `${f.baseUrl}/public/sample.mp4?download=true&amp;v=1`,
              preview_url: `${f.baseUrl}/public/sample.mp4?preview=true`,
              cover_url: `${f.baseUrl}/public/sample.png`,
              render_task_id: "44511999999",
              vid: "v0dc76g199999",
              width: 854,
              height: 480,
            },
          }),
        },
      ],
    },
  });

  const outMp4Path = join(f.tempDir, "downloaded", "test-out.mp4");
  const waitedRes = await hooks.tool.wait_task.execute({
    task_id: createdT2V.task_id,
    timeout_seconds: 2,
    interval_seconds: 0.05,
    output_path: outMp4Path,
  });
  assert.equal(waitedRes.status, "completed");
  assert.equal(waitedRes.timed_out, false);
  assert.equal(waitedRes.videos.length, 1);
  assert.equal(waitedRes.videos[0].local_path, outMp4Path);
  assert.equal(waitedRes.downloaded_files.length, 1);
  assert.equal(waitedRes.downloaded_files[0].path, outMp4Path);
  const savedBytes = await readFile(outMp4Path);
  assert.equal(savedBytes.length, 24);
  assert.equal(savedBytes.subarray(4, 8).toString("ascii"), "ftyp");

  // 7. Access-Key secret redaction on error
  f.state.customHandler = async (req, sendJson) => {
    if (req.pathname === "/api/biz/v1/skill/get_credit_balance") {
      sendJson(200, {
        ret: "1015",
        errmsg: `bad bearer ${f.state.validAccessKey}`,
        log_id: "log_ak_1015",
      });
      return true;
    }
    return false;
  };

  let akErr = null;
  try {
    await hooks.tool.account.execute({});
  } catch (err) {
    akErr = err;
  }
  assert.ok(akErr);
  assert.match(akErr.message, /Access Key invalid or expired/i);
  assert.ok(!akErr.message.includes(f.state.validAccessKey), "Access Key value must be redacted from error messages");
  assert.match(akErr.message, /\[REDACTED\]/);
});

test("config and auth hooks: declares 11 video models, auth.loader OpenAI adapter, Access-Key vs Cookie sign-in methods, usage hook safety, and createTools(singleClient) compatibility", async (t) => {
  const f = await startFakeXYQServer(t);
  const hooks = await XiaoYunQuePlugin(
    { directory: f.tempDir },
    {
      baseUrl: f.baseUrl,
      skillBaseUrl: f.baseUrl,
      now: FIXED_NOW_MS,
    }
  );

  // 1. config hook declares provider display name, npm, api, and all 11 video + 18 image models with modalities
  const cfg = {};
  await hooks.config(cfg);
  assert.equal(cfg.provider.xiaoyunque.name, "小云雀 (XiaoYunQue)");
  assert.equal(cfg.provider.xiaoyunque.npm, "@ai-sdk/openai-compatible");
  const modelKeys = Object.keys(cfg.provider.xiaoyunque.models);
  assert.equal(modelKeys.length, 29);
  assert.deepEqual(cfg.provider.xiaoyunque.models["gpt_image_2_5_sunburst"].modalities, {
    input: ["text", "image"],
    output: ["image"],
  });
  assert.deepEqual(cfg.provider.xiaoyunque.models["seedream_5.5"].modalities, {
    input: ["text", "image"],
    output: ["image"],
  });
  assert.deepEqual(cfg.provider.xiaoyunque.models["Seedance_2.5"].modalities, {
    input: ["text", "image", "video", "audio"],
    output: ["video"],
  });
  assert.deepEqual(cfg.provider.xiaoyunque.models["happyhorse-1.1"].modalities, {
    input: ["text", "image"],
    output: ["video"],
  });
  assert.equal(cfg.provider.xiaoyunque.models["Seedance_2.5"].tool_call, false);
  assert.deepEqual(await hooks.auth.loader(async () => undefined), {});
  const loadedAk = await hooks.auth.loader(async () => ({ type: "api", key: f.state.validAccessKey }));
  assert.equal(typeof loadedAk.fetch, "function");
  assert.equal(loadedAk.baseURL, `${f.baseUrl}/v1`);

  // 2. auth hook methods: Access Key (method 0) and Cookie/Session JSON (method 1), no authorize
  assert.equal(hooks.auth.provider, "xiaoyunque");
  assert.equal(hooks.auth.methods.length, 2);
  assert.equal(hooks.auth.methods[0].type, "api");
  assert.equal(hooks.auth.methods[0].authorize, undefined);
  assert.match(hooks.auth.methods[0].placeholder, /xiaoyunque\.com\/cli\?tab=api/);
  assert.ok(hooks.auth.methods[0].prompts.some((p) => p.key === "email" && p.type === "text"));

  assert.equal(hooks.auth.methods[1].type, "api");
  assert.equal(hooks.auth.methods[1].authorize, undefined);
  assert.ok(hooks.auth.methods[1].prompts.some((p) => p.key === "email" && p.type === "text"));
  const modePrompt = hooks.auth.methods[1].prompts.find((p) => p.key === "mode");
  assert.ok(modePrompt && modePrompt.type === "select");
  assert.equal(modePrompt.options[0].value, "cookie");

  // 3. auth.usage: returns balance window in Access-Key mode, empty windows in Cookie mode (no network call)
  const akUsage = await hooks.auth.usage(async () => ({
    type: "api",
    key: f.state.validAccessKey,
    metadata: { email: "主号" },
  }));
  assert.deepEqual(akUsage, {
    windows: [{ name: "积分", balance: 1242, unit: "积分" }],
  });

  const reqBeforeCookieUsage = f.state.requests.length;
  const cookieUsage = await hooks.auth.usage(async () => ({
    type: "api",
    key: JSON.stringify({
      cookies: [{ name: "sessionid", value: "secret_sess_abc123", domain: ".xiaoyunque.com" }],
    }),
    metadata: { email: "网页号", mode: "cookie" },
  }));
  assert.deepEqual(cookieUsage, { windows: [] });
  assert.equal(
    f.state.requests.length,
    reqBeforeCookieUsage,
    "Cookie mode auth.usage must not hit web commerce endpoints in background polling"
  );

  // 4. Direct createTools(singleClient) backward compatibility
  const singleClient = new _internal.XiaoYunQueClient({
    baseUrl: f.baseUrl,
    accessKey: f.state.validAccessKey,
    now: FIXED_NOW_MS,
  });
  const directTools = _internal.createTools(singleClient);
  const directAcc = await directTools.account.execute({});
  assert.equal(directAcc.auth_mode, "access_key");
  assert.equal(directAcc.credit.total, 1242);
  assert.equal("selected_account" in directAcc, false);
});

test("NovaDeskAccountPool multi-account priority: options fallback, logins.json switch, account selector, all_accounts, and provider off", async (t) => {
  const f = await startFakeXYQServer(t);
  const ak1 = "fake_ak_slot1_00000000000000000000000000000000000000000000001111";
  const ak2 = "fake_ak_slot2_00000000000000000000000000000000000000000000002222";
  const akLegacy = "fake_ak_legacy_0000000000000000000000000000000000000000000009999";

  f.state.customHandler = async (req, sendJson) => {
    if (req.pathname === "/api/biz/v1/skill/get_credit_balance") {
      const auth = req.headers.authorization || "";
      if (auth === `Bearer ${ak1}`) {
        sendJson(200, { ret: "0", data: { total_remain_amount: "1001" } });
        return true;
      }
      if (auth === `Bearer ${ak2}`) {
        sendJson(200, { ret: "0", data: { total_remain_amount: "2002" } });
        return true;
      }
      if (auth === `Bearer ${akLegacy}`) {
        sendJson(200, { ret: "0", data: { total_remain_amount: "999" } });
        return true;
      }
    }
    return false;
  };

  const hooks = await XiaoYunQuePlugin(
    { directory: f.tempDir },
    {
      baseUrl: f.baseUrl,
      skillBaseUrl: f.baseUrl,
      accessKey: akLegacy,
      defaultModel: "seedance2.0_fast_vision",
      now: FIXED_NOW_MS,
    }
  );

  // 1. Zero UI accounts -> seamless fallback to plugins.json options
  const fallbackAcc = await hooks.tool.account.execute({}, { directory: f.tempDir });
  assert.equal(fallbackAcc.account, "options");
  assert.deepEqual(fallbackAcc.selected_account, { slot: "options", label: "options" });
  assert.equal(fallbackAcc.credit.total, 999);

  // 2. Configure 2 UI accounts + Cookie session JSON on a 3rd disabled slot
  await writeFile(
    join(f.tempDir, "plugin-auth.json"),
    JSON.stringify({
      xiaoyunque: { type: "api", key: ak1, metadata: { email: "主号" } },
      "xiaoyunque#b2c3d4": { type: "api", key: ak2, metadata: { email: "二号机" } },
      "xiaoyunque#cookie3": {
        type: "api",
        key: JSON.stringify({
          cookies: [
            { name: "sessionid", value: "secret_sess_abc123", domain: ".xiaoyunque.com" },
            { name: "sid_tt", value: "secret_sid_xyz789", domain: ".xiaoyunque.com" },
          ],
          localStorage: [{ key: "xmst", value: "ms_tok_from_session_json" }],
        }),
        metadata: { email: "网页号", mode: "cookie" },
      },
    }),
    "utf8"
  );
  await writeFile(
    join(f.tempDir, "logins.json"),
    JSON.stringify([
      { agent: "plugin:xiaoyunque", home: "xiaoyunque", user: "主号", on: true, active: true, first: true },
      { agent: "plugin:xiaoyunque", home: "xiaoyunque#b2c3d4", user: "二号机", on: true, active: false },
      { agent: "plugin:xiaoyunque", home: "xiaoyunque#cookie3", user: "网页号", on: false, active: false },
    ]),
    "utf8"
  );
  await writeFile(
    join(f.tempDir, "providers.json"),
    JSON.stringify({
      providers: [
        {
          id: "xiaoyunque",
          accountNames: { 二号机: "剪辑专用号" },
        },
      ],
    }),
    "utf8"
  );

  // Default uses top enabled account ("主号"), while non-credential defaultModel still applies
  const acc1 = await hooks.tool.account.execute({}, { directory: f.tempDir });
  assert.equal(acc1.account, "主号");
  assert.deepEqual(acc1.selected_account, { slot: "xiaoyunque", label: "主号" });
  assert.equal(acc1.credit.total, 1001);

  const modelsOffline = await hooks.tool.list_video_models.execute(
    { offline: true },
    { directory: f.tempDir }
  );
  assert.equal(modelsOffline.account, "主号");
  assert.equal(modelsOffline.default_model, "seedance2.0_fast_vision");

  // 3. Switch default account in logins.json to "二号机" (alias "剪辑专用号")
  await writeFile(
    join(f.tempDir, "logins.json"),
    JSON.stringify([
      { agent: "plugin:xiaoyunque", home: "xiaoyunque#b2c3d4", user: "二号机", on: true, active: true },
      { agent: "plugin:xiaoyunque", home: "xiaoyunque", user: "主号", on: true, active: false },
      { agent: "plugin:xiaoyunque", home: "xiaoyunque#cookie3", user: "网页号", on: false, active: false },
    ]),
    "utf8"
  );
  const accSwitched = await hooks.tool.account.execute({}, { directory: f.tempDir });
  assert.equal(accSwitched.account, "剪辑专用号");
  assert.deepEqual(accSwitched.selected_account, {
    slot: "xiaoyunque#b2c3d4",
    label: "剪辑专用号",
  });
  assert.equal(accSwitched.credit.total, 2002);

  // 4. Explicit account selector: by user ("主号"), by key last-4 ("1111"), by Cookie slot, and by "options"
  const byUser = await hooks.tool.account.execute({ account: "主号" }, { directory: f.tempDir });
  assert.equal(byUser.credit.total, 1001);

  const byHint = await hooks.tool.account.execute({ account: "1111" }, { directory: f.tempDir });
  assert.equal(byHint.selected_account.slot, "xiaoyunque");
  assert.equal(byHint.credit.total, 1001);

  const byCookieSlot = await hooks.tool.account.execute(
    { account: "网页号" },
    { directory: f.tempDir }
  );
  assert.equal(byCookieSlot.account, "网页号");
  assert.equal(byCookieSlot.credit.total, 2200); // Cookie commerce endpoint mock

  const byOptions = await hooks.tool.account.execute(
    { account: "options" },
    { directory: f.tempDir }
  );
  assert.equal(byOptions.selected_account.slot, "options");
  assert.equal(byOptions.credit.total, 999);

  // 5. all_accounts: true lists all UI accounts + legacy options
  const allAcc = await hooks.tool.account.execute(
    { all_accounts: true },
    { directory: f.tempDir }
  );
  assert.equal(allAcc.selected_account.slot, "xiaoyunque#b2c3d4");
  assert.equal(allAcc.accounts.length, 4);
  assert.equal(allAcc.accounts[0].label, "剪辑专用号");
  assert.equal(allAcc.accounts[0].selected, true);
  assert.equal(allAcc.accounts[0].credit.total, 2002);

  // 6. Provider turned off in providers.json -> falls back to options
  await writeFile(
    join(f.tempDir, "providers.json"),
    JSON.stringify({ providers: [{ id: "xiaoyunque", off: true }] }),
    "utf8"
  );
  const afterOff = await hooks.tool.account.execute({}, { directory: f.tempDir });
  assert.equal(afterOff.selected_account.slot, "options");
  assert.equal(afterOff.credit.total, 999);
});

test("task_id -> slot sticky binding across default-account switches, plus cross-account fallback on ThreadNotFound (ret=16017)", async (t) => {
  const f = await startFakeXYQServer(t);
  const ak1 = "fake_ak_owner1_0000000000000000000000000000000000000000000001111";
  const ak2 = "fake_ak_owner2_0000000000000000000000000000000000000000000002222";
  const taskOwnerByKey = new Map();

  f.state.customHandler = async (req, sendJson) => {
    const auth = req.headers.authorization || "";
    if (req.pathname === "/api/biz/v1/skill/submit_run") {
      const threadId = `th_${taskOwnerByKey.size + 1}`;
      const runId = `run_${taskOwnerByKey.size + 1}`;
      taskOwnerByKey.set(`${threadId}:${runId}`, auth);
      sendJson(200, {
        ret: "0",
        data: { run: { thread_id: threadId, run_id: runId, state: 2 } },
      });
      return true;
    }
    if (req.pathname === "/api/biz/v1/skill/get_thread") {
      const key = `${req.body.thread_id}:${req.body.run_id}`;
      const expectedAuth = taskOwnerByKey.get(key);
      if (!expectedAuth || expectedAuth !== auth) {
        sendJson(200, {
          ret: "16017",
          errmsg: "ThreadNotFound",
          log_id: "log_16017",
        });
        return true;
      }
      sendJson(200, {
        ret: "0",
        data: {
          thread: {
            thread_id: req.body.thread_id,
            run_list: [{ thread_id: req.body.thread_id, run_id: req.body.run_id, state: 3, entry_list: [] }],
          },
        },
      });
      return true;
    }
    return false;
  };

  await writeFile(
    join(f.tempDir, "plugin-auth.json"),
    JSON.stringify({
      xiaoyunque: { type: "api", key: ak1, metadata: { email: "主号" } },
      "xiaoyunque#slot2": { type: "api", key: ak2, metadata: { email: "二号机" } },
    }),
    "utf8"
  );
  await writeFile(
    join(f.tempDir, "logins.json"),
    JSON.stringify({
      "plugin:xiaoyunque": [
        { user: "主号", on: true, first: true },
        { user: "二号机", on: true, first: false },
      ],
    }),
    "utf8"
  );

  const hooks = await XiaoYunQuePlugin(
    { directory: f.tempDir },
    { baseUrl: f.baseUrl, skillBaseUrl: f.baseUrl, now: FIXED_NOW_MS }
  );

  // Submit video on "主号"
  const created = await hooks.tool.create_video.execute(
    { prompt: "Sticky slot test", model: "seedance2.0_fast_vision", duration: 4 },
    { directory: f.tempDir }
  );
  assert.equal(created.account, "主号");

  // Switch default account in UI to "二号机"
  await writeFile(
    join(f.tempDir, "logins.json"),
    JSON.stringify({
      "plugin:xiaoyunque": [
        { user: "二号机", on: true, first: true },
        { user: "主号", on: true, first: false },
      ],
    }),
    "utf8"
  );

  // Sticky binding: get_task without `account` goes directly to "主号" without hitting "二号机"
  const reqCountBeforeSticky = f.state.requests.length;
  const stickyRes = await hooks.tool.get_task.execute(
    { task_id: created.task_id },
    { directory: f.tempDir }
  );
  assert.equal(stickyRes.account, "主号");
  assert.equal(stickyRes.status, "completed");
  assert.equal(
    f.state.requests.length - reqCountBeforeSticky,
    1,
    "Sticky task_id -> slot binding should hit owner account in 1 request"
  );

  // Simulate daemon restart (fresh plugin instance with empty _taskSlotMap):
  // Default is "二号机", which returns ret=16017 ThreadNotFound -> falls back to "主号" and binds!
  const freshHooks = await XiaoYunQuePlugin(
    { directory: f.tempDir },
    { baseUrl: f.baseUrl, skillBaseUrl: f.baseUrl, now: FIXED_NOW_MS }
  );
  const fallbackRes = await freshHooks.tool.wait_task.execute(
    { task_id: created.task_id, timeout_seconds: 2, interval_seconds: 0.05 },
    { directory: f.tempDir }
  );
  assert.equal(fallbackRes.account, "主号");
  assert.equal(fallbackRes.status, "completed");
});

test("model schema audit completions: Seedance_2.5_draft edit rejection, Seedance_1.0_fast reference/seed rejection, happyhorse-1.1 HEIC & seed rules, and wan3.0 20MB/GIF/30s/pricing rules", async (t) => {
  const f = await startFakeXYQServer(t);
  const hooks = await XiaoYunQuePlugin(
    { directory: f.tempDir },
    {
      baseUrl: f.baseUrl,
      skillBaseUrl: f.baseUrl,
      accessKey: f.state.validAccessKey,
      now: FIXED_NOW_MS,
    }
  );

  // 1. Seedance_2.5_draft rejects mode='edit' (disabled online), while Seedance_2.5 accepts edit
  await assert.rejects(
    () =>
      hooks.tool.create_video.execute({
        prompt: "Edit test",
        model: "Seedance_2.5_draft",
        mode: "edit",
        reference_videos: [{ asset_id: "v1" }],
      }),
    /video edit mode is only supported on Seedance_2\.5/
  );

  // 2. Seedance_1.0_fast rejects reference_generation and seed
  await assert.rejects(
    () =>
      hooks.tool.create_video.execute({
        prompt: "Ref on 1.0",
        model: "Seedance_1.0_fast",
        reference_images: [{ asset_id: "img1" }],
      }),
    /reference generation is not supported on "Seedance_1\.0_fast"/
  );
  await assert.rejects(
    () =>
      hooks.tool.create_video.execute({
        prompt: "Seed on 1.0",
        model: "Seedance_1.0_fast",
        seed: 42,
      }),
    /Invalid 'seed'.*Seedance_1\.0_fast.*does not support 'seed'/
  );

  // 3. happyhorse-1.1 rejects seed and .gif, accepts HEIC in upload_image
  await assert.rejects(
    () =>
      hooks.tool.create_video.execute({
        prompt: "Seed on happyhorse",
        model: "happyhorse-1.1",
        seed: 123,
      }),
    /Invalid 'seed'.*happyhorse-1\.1.*does not support 'seed'/
  );
  await assert.rejects(
    () =>
      hooks.tool.create_video.execute({
        prompt: "GIF on happyhorse",
        model: "happyhorse-1.1",
        reference_images: ["https://example.com/anim.gif"],
      }),
    /Invalid 'reference_images\[0\]' format \("\.gif"\) for model "happyhorse-1\.1"/
  );

  const heicPath = join(f.tempDir, "photo.heic");
  // Valid ISO-BMFF ftyp box with 'heic' brand
  const heicHeader = Buffer.from([
    0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63,
    0x00, 0x00, 0x00, 0x00,
  ]);
  await writeFile(heicPath, heicHeader);
  const uploadedHeic = await hooks.tool.upload_image.execute(
    { path: heicPath },
    { directory: f.tempDir }
  );
  assert.equal(uploadedHeic.format, "heic");

  // 4. wan3.0 rejects .gif, rejects >20MB image, enforces ref_video <=15s & input+output <=30s, and prices output_plus_reference
  await assert.rejects(
    () =>
      hooks.tool.create_video.execute({
        prompt: "GIF on wan",
        model: "wan3.0",
        first_frame: { asset_id: "a1", format: "gif" },
      }),
    /Invalid 'first_frame' format \("gif"\) for model "wan3\.0"/
  );
  await assert.rejects(
    () =>
      hooks.tool.create_video.execute({
        prompt: "25MB on wan",
        model: "wan3.0",
        first_frame: { asset_id: "a2", size_bytes: 25 * 1024 * 1024 },
      }),
    /exceeds the 20 MB limit/
  );
  await assert.rejects(
    () =>
      hooks.tool.estimate_credits.execute({
        model: "wan3.0",
        duration: 20,
        ref_video_seconds: 12,
      }),
    /Combined reference video duration \(12s\) \+ output duration \(20s\) = 32s exceeds the 30s limit for model "wan3\.0"/
  );

  const estWanRef = await hooks.tool.estimate_credits.execute(
    {
      model: "wan3.0",
      resolution: "720p",
      duration: 10,
      ref_video_seconds: 5,
    },
    { directory: f.tempDir }
  );
  assert.equal(estWanRef.pricing_policy, "output_plus_reference");
  assert.equal(estWanRef.per_second, 14);
  assert.equal(estWanRef.total, 14 * (10 + 5));
});

test("auth.loader OpenAI videos adapter: data URL upload on same account, size/seconds/extra mapping, polling, MP4 content, errors, and chat/responses 400 guard", async (t) => {
  const f = await startFakeXYQServer(t);
  const expectedSampleMp4 = Buffer.from([
    0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70,
    0x6d, 0x70, 0x34, 0x32, 0x00, 0x00, 0x00, 0x00,
    0x6d, 0x70, 0x34, 0x32, 0x69, 0x73, 0x6f, 0x6d,
  ]);
  const pngDataUrl =
    "data:image/png;base64," +
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 1]).toString("base64");

  const capturedBodies = [];
  f.state.customHandler = async (req, sendJson) => {
    if (req.pathname === "/api/biz/v1/skill/submit_run") {
      capturedBodies.push({ auth: req.headers.authorization, body: req.body });
      if (req.body?.video_part_tool_param?.prompt === "__CREDITS__") {
        sendJson(200, { ret: "16001", errmsg: "积分不足" });
        return true;
      }
      if (req.body?.video_part_tool_param?.prompt === "__EXPIRED__") {
        sendJson(200, { ret: "1015", errmsg: "check login failed" });
        return true;
      }
      if (req.body?.video_part_tool_param?.prompt === "__ANTIBOT__") {
        sendJson(200, { ret: "16014", errmsg: "shark captcha required" });
        return true;
      }
    }
    if (req.pathname === "/api/biz/v1/skill/get_thread") {
      const rid = String(req.body?.run_id || "");
      if (rid === "run_running") {
        sendJson(200, {
          ret: "0",
          data: {
            run_list: [
              {
                thread_id: "thr_1",
                run_id: "run_running",
                state: 2,
                entry_list: [
                  {
                    content: [
                      {
                        sub_type: "biz/x_data_predict_info",
                        data: JSON.stringify({ predict_duration: 100000, generate_start_time: FIXED_NOW_MS - 60000 }),
                      },
                    ],
                  },
                ],
              },
            ],
          },
        });
        return true;
      }
      if (rid === "run_done") {
        sendJson(200, {
          ret: "0",
          data: {
            run_list: [
              {
                thread_id: "thr_1",
                run_id: "run_done",
                state: 3,
                entry_list: [
                  {
                    content: [
                      {
                        sub_type: "biz/x_data_video",
                        data: JSON.stringify({ download_url: `${f.baseUrl}/public/sample.mp4` }),
                      },
                    ],
                  },
                ],
              },
            ],
          },
        });
        return true;
      }
      if (rid === "run_failed") {
        sendJson(200, {
          ret: "0",
          data: {
            run_list: [
              {
                thread_id: "thr_1",
                run_id: "run_failed",
                state: 4,
                fail_reason: { code: "14005", message: "ImageLabCVRiskHit: 安全审核未通过" },
              },
            ],
          },
        });
        return true;
      }
    }
    return false;
  };

  const hooks = await XiaoYunQuePlugin(
    { directory: f.tempDir },
    { baseUrl: f.baseUrl, skillBaseUrl: f.baseUrl, now: FIXED_NOW_MS }
  );
  const loaded = await hooks.auth.loader(async () => ({ type: "api", key: f.state.validAccessKey }));

  // 1. Rejects chat & responses immediately with 400 without hitting upstream
  const reqCountBeforeGuard = f.state.requests.length;
  const chatBad = await loaded.fetch(`${loaded.baseURL}/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ model: "Seedance_2.5", messages: [{ role: "user", content: "hi" }] }),
  });
  assert.equal(chatBad.status, 400);
  assert.equal((await chatBad.json()).error.code, "unsupported_endpoint");
  const respBad = await loaded.fetch(`${loaded.baseURL}/responses`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ model: "Seedance_2.5", input: "hi" }),
  });
  assert.equal(respBad.status, 400);
  assert.equal(f.state.requests.length, reqCountBeforeGuard);

  // 2. Creates video with data URL input_reference + size + seconds + overriding extras
  const createRes = await loaded.fetch(`${loaded.baseURL}/videos`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      model: "Seedance_2.5",
      prompt: "Ocean waves at dusk",
      seconds: "6",
      size: "1280x720",
      resolution: "1080p",
      aspect_ratio: "9:16",
      audio: false,
      seed: 42,
      input_reference: pngDataUrl,
      last_frame: pngDataUrl,
    }),
  });
  assert.equal(createRes.status, 200);
  const created = await createRes.json();
  assert.equal(created.object, "video");
  assert.equal(created.status, "queued");
  assert.equal(created.model, "Seedance_2.5");

  const uploadReqs = f.state.requests.filter((r) => r.pathname === "/api/biz/v1/skill/upload_file");
  assert.equal(uploadReqs.length, 2);
  assert.equal(uploadReqs[0].headers.authorization, `Bearer ${f.state.validAccessKey}`);

  const sentParam = capturedBodies[0].body.video_part_tool_param;
  assert.equal(sentParam.duration_sec, 6);
  assert.equal(sentParam.resolution, "1080p");
  assert.equal(sentParam.ratio, "9:16");
  assert.equal(sentParam.seed, 42);
  assert.match(sentParam.prompt, /静音/);
  assert.equal(sentParam.images.length, 2);

  // 3. Extra vendor fields: draft_task_id upgrade
  const draftUpgradeRes = await loaded.fetch(`${loaded.baseURL}/videos`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      model: "Seedance_2.5_draft",
      prompt: "",
      draft_task_id: "render_999",
    }),
  });
  assert.equal(draftUpgradeRes.status, 200);
  assert.equal(capturedBodies[1].body.video_part_tool_param.draft_task_id, "render_999");
  assert.equal(capturedBodies[1].body.video_part_tool_param.draft, false);

  // 4. Polling status/progress & /content MP4 streaming
  const running = await (await loaded.fetch(`${loaded.baseURL}/videos/thr_1:run_running`, { method: "GET" })).json();
  assert.equal(running.status, "in_progress");
  assert.equal(running.progress, 60);

  const failed = await (await loaded.fetch(`${loaded.baseURL}/videos/thr_1:run_failed`, { method: "GET" })).json();
  assert.equal(failed.status, "failed");
  assert.equal(failed.error.code, "14005");
  assert.match(failed.error.message, /ImageLabCVRiskHit/);

  const done = await (await loaded.fetch(`${loaded.baseURL}/videos/thr_1:run_done`, { method: "GET" })).json();
  assert.equal(done.status, "completed");
  assert.equal(done.progress, 100);

  const contentNotReady = await loaded.fetch(`${loaded.baseURL}/videos/thr_1:run_running/content`, { method: "GET" });
  assert.equal(contentNotReady.status, 409);

  const contentFailed = await loaded.fetch(`${loaded.baseURL}/videos/thr_1:run_failed/content`, { method: "GET" });
  assert.equal(contentFailed.status, 422);
  assert.match((await contentFailed.json()).error.message, /14005/);

  const contentOk = await loaded.fetch(`${loaded.baseURL}/videos/thr_1:run_done/content`, { method: "GET" });
  assert.equal(contentOk.status, 200);
  assert.equal(contentOk.headers.get("content-type"), "video/mp4");
  assert.deepEqual(Buffer.from(await contentOk.arrayBuffer()), expectedSampleMp4);

  // 5. OpenAI error translation (credits -> 402, expired -> 401 + header, antibot -> 403, validation -> 400)
  const errCredits = await loaded.fetch(`${loaded.baseURL}/videos`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ model: "Seedance_2.5", prompt: "__CREDITS__" }),
  });
  assert.equal(errCredits.status, 402);
  assert.equal((await errCredits.json()).error.type, "insufficient_quota");

  // 16008 and 16009 (insufficient credits codes from billing doc) also map to 402
  const err16008 = _internal.mapXiaoYunQueErrorToOpenAI(
    new _internal.XiaoYunQueApiError({ ret: "16008", errmsg: "quota exhausted", authMode: "access_key" })
  );
  assert.equal(err16008.status, 402);
  assert.equal((await err16008.json()).error.type, "insufficient_quota");
  const err16009 = _internal.mapXiaoYunQueErrorToOpenAI(
    new _internal.XiaoYunQueApiError({ ret: "16009", errmsg: "balance low", authMode: "access_key" })
  );
  assert.equal(err16009.status, 402);
  assert.equal((await err16009.json()).error.code, "insufficient_credits_16009");

  const errExpired = await loaded.fetch(`${loaded.baseURL}/videos`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ model: "Seedance_2.5", prompt: "__EXPIRED__" }),
  });
  assert.equal(errExpired.status, 401);
  assert.equal(errExpired.headers.get("x-novadesk-sign-in"), "expired");
  assert.equal((await errExpired.json()).error.type, "authentication_error");

  const errAnti = await loaded.fetch(`${loaded.baseURL}/videos`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ model: "Seedance_2.5", prompt: "__ANTIBOT__" }),
  });
  assert.equal(errAnti.status, 403);
  assert.equal(errAnti.headers.get("x-novadesk-sign-in"), "kept");

  const errValidation = await loaded.fetch(`${loaded.baseURL}/videos`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ model: "happyhorse-1.1", prompt: "bad seed", seed: 7 }),
  });
  assert.equal(errValidation.status, 400);
  assert.match((await errValidation.json()).error.message, /does not support 'seed'/);
});

test("auth.loader OpenAI GET /videos/{id} across restart: prefers local memory/persisted binding over upstream, whitelists upstream known models, and ignores unknown upstream models", async (t) => {
  const f = await startFakeXYQServer(t);
  await writeFile(
    join(f.tempDir, "plugin-auth.json"),
    JSON.stringify({ xiaoyunque: { type: "api", key: f.state.validAccessKey, metadata: { email: "主号" } } }),
    "utf8"
  );

  let persistedTaskId = "";
  f.state.customHandler = async (req, sendJson) => {
    if (req.pathname === "/api/biz/v1/skill/get_thread") {
      const rid = String(req.body?.run_id || "");
      if (persistedTaskId && rid === persistedTaskId.split(":")[1]) {
        // Upstream agent run echoes an internal chat LLM model; persisted binding must win
        sendJson(200, {
          ret: "0",
          data: {
            run_list: [
              {
                thread_id: String(req.body?.thread_id || "thr_p"),
                run_id: rid,
                model: "doubao-agent-chat-llm",
                state: 2,
                entry_list: [],
              },
            ],
          },
        });
        return true;
      }
      if (rid === "run_with_known_upstream_model") {
        sendJson(200, {
          ret: "0",
          data: {
            run_list: [
              {
                thread_id: "thr_u",
                run_id: "run_with_known_upstream_model",
                model_key: "happyhorse-1.1",
                state: 3,
                entry_list: [],
              },
            ],
          },
        });
        return true;
      }
      if (rid === "run_with_unknown_llm_model") {
        sendJson(200, {
          ret: "0",
          data: {
            run_list: [
              {
                thread_id: "thr_x",
                run_id: "run_with_unknown_llm_model",
                model: "internal-chat-llm-v2",
                state: 2,
                entry_list: [],
              },
            ],
          },
        });
        return true;
      }
      sendJson(200, {
        ret: "0",
        data: {
          run_list: [
            {
              thread_id: String(req.body?.thread_id || "thr_p"),
              run_id: rid,
              state: 2,
              entry_list: [],
            },
          ],
        },
      });
      return true;
    }
    return false;
  };

  // First plugin instance creates a non-default model task ("wan3.0")
  const hooks1 = await XiaoYunQuePlugin(
    { directory: f.tempDir },
    { baseUrl: f.baseUrl, skillBaseUrl: f.baseUrl, now: FIXED_NOW_MS }
  );
  const loaded1 = await hooks1.auth.loader(async () => ({
    type: "api",
    key: f.state.validAccessKey,
    metadata: { email: "主号" },
  }));
  const createdRes = await loaded1.fetch(`${loaded1.baseURL}/videos`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ model: "wan3.0", prompt: "Bamboo forest", seconds: 5 }),
  });
  assert.equal(createdRes.status, 200);
  const created = await createdRes.json();
  assert.equal(created.model, "wan3.0");
  persistedTaskId = created.id;

  // Simulate plugin restart: fresh plugin instance with empty in-memory maps
  const hooks2 = await XiaoYunQuePlugin(
    { directory: f.tempDir },
    { baseUrl: f.baseUrl, skillBaseUrl: f.baseUrl, now: FIXED_NOW_MS }
  );
  const loaded2 = await hooks2.auth.loader(async () => ({
    type: "api",
    key: f.state.validAccessKey,
    metadata: { email: "主号" },
  }));

  // 1) Reads persisted model ("wan3.0") even when upstream echoes a non-video model name
  const polledPersisted = await (await loaded2.fetch(`${loaded2.baseURL}/videos/${created.id}`, { method: "GET" })).json();
  assert.equal(polledPersisted.model, "wan3.0");

  // 2) When not locally recorded, accepts a whitelisted upstream video model ("happyhorse-1.1")
  const polledUpstream = await (await loaded2.fetch(`${loaded2.baseURL}/videos/thr_u:run_with_known_upstream_model`, { method: "GET" })).json();
  assert.equal(polledUpstream.model, "happyhorse-1.1");

  // 3) When not locally recorded and upstream returns an unrecognized/chat model name, ignores it and falls back to default
  const polledUnknownUpstream = await (await loaded2.fetch(`${loaded2.baseURL}/videos/thr_x:run_with_unknown_llm_model`, { method: "GET" })).json();
  assert.equal(polledUnknownUpstream.model, "Seedance_2.5");
});

test("image models: list_image_models, ratio enum mapping (1:1=6, 4:3=4, 3:4=5), create_image Skill API, and biz/x_data_image extraction", async (t) => {
  const f = await startFakeXYQServer(t);
  const capturedSubmits = [];

  f.state.customHandler = async (record, sendJson) => {
    if (record.pathname === "/api/biz/v1/skill/get_available_model_list" && record.body?.scene === "web_image_agent") {
      sendJson(200, {
        ret: "0",
        data: {
          scene: "web_image_agent",
          config: {
            models: [
              {
                kind: "image",
                key: "gpt_image_2_5_sunburst",
                name: "智能图片V2.5 Pro",
                supported_ratio_list: [2, 3, 4, 5, 6, 13],
                default_ratio: 2,
                image_total_limit: 16,
                parameter_config: {
                  dimensions: [
                    { key: "effort", default_value: "low", option_list: [{ value: "low" }, { value: "high" }] },
                    { key: "resolution", default_value: "1K", option_list: [{ value: "1K" }, { value: "2K" }] },
                  ],
                },
              },
            ],
          },
        },
      });
      return true;
    }
    if (record.pathname === "/api/biz/v1/skill/submit_run" && record.body?.agent_name === "pippit_nest_agent") {
      capturedSubmits.push(record.body);
      sendJson(200, {
        ret: "0",
        data: {
          run: { thread_id: "skill_img_thr_1", run_id: "skill_img_run_1", state: 1 },
          web_thread_link: "https://xyq.jianying.com/home?thread_id=skill_img_thr_1",
        },
      });
      return true;
    }
    if (record.pathname === "/api/biz/v1/skill/get_thread" && record.body?.thread_id === "skill_img_thr_1") {
      sendJson(200, {
        ret: "0",
        data: {
          thread: {
            thread_id: "skill_img_thr_1",
            run_list: [
              {
                thread_id: "skill_img_thr_1",
                run_id: "skill_img_run_1",
                state: 3,
                entry_list: [
                  {
                    type: 1,
                    message: {
                      content: [
                        {
                          sub_type: "biz/general_agent_settings",
                          data: JSON.stringify({ image_model: "gpt_image_2_5_sunburst", ratio: 6, resolution: "2K" }),
                        },
                      ],
                    },
                  },
                  {
                    type: 2,
                    artifact: {
                      content: [
                        {
                          sub_type: "biz/x_data_image",
                          pippit_asset_id: "99887766",
                          data: JSON.stringify({
                            image: {
                              asset_id: "7714212760960287256",
                              url: "https://img.xyq.test/out.jpg?a=1&amp;b=2",
                              metadata: { width: 1536, height: 1536, format: "jpeg" },
                              mime_format: "image/jpeg",
                            },
                            generation: { prompt: "Revised cat prompt" },
                          }),
                        },
                      ],
                    },
                  },
                ],
              },
            ],
          },
        },
      });
      return true;
    }
    return false;
  };

  const hooks = await XiaoYunQuePlugin(
    { directory: f.tempDir },
    {
      baseUrl: f.baseUrl,
      skillBaseUrl: f.baseUrl,
      accessKey: f.state.validAccessKey,
      now: FIXED_NOW_MS,
    }
  );

  // 1. Offline & live list_image_models
  const staticList = await hooks.tool.list_image_models.execute({});
  assert.equal(staticList.models.length, 18);
  assert.equal(staticList.scene, "web_image_agent");
  const liveList = await hooks.tool.list_image_models.execute({ live: true });
  assert.equal(liveList.source, "live");
  assert.equal(liveList.models.length, 1);
  assert.equal(liveList.models[0].key, "gpt_image_2_5_sunburst");

  // 2. Verify exact Pippit ratio codes (4=4:3, 5=3:4, 6=1:1) and name lookup
  const r1 = _internal.resolveAndValidateImageParams({ prompt: "cat", model: "智能图片V2.5 Pro", ratio: "1:1", resolution: "2k", effort: "high", count: 2 });
  assert.equal(r1.model, "gpt_image_2_5_sunburst");
  assert.equal(r1.ratio_code, 6);
  assert.equal(r1.resolution, "2K");
  assert.equal(r1.effort, "high");
  assert.equal(r1.generate_image_count, 2);

  assert.equal(_internal.resolveImageRatioInput("4:3").code, 4);
  assert.equal(_internal.resolveImageRatioInput("3:4").code, 5);
  assert.equal(_internal.resolveImageRatioInput("1:1").code, 6);
  assert.equal(_internal.resolveImageRatioInput("auto").code, 0);

  // 3. create_image submits agent_name="pippit_nest_agent" + general_agent_settings and wait_task extracts images[]
  const created = await hooks.tool.create_image.execute({
    prompt: "A sunny orange cat",
    model: "gpt_image_2_5_sunburst",
    ratio: "1:1",
    resolution: "2K",
    effort: "medium",
    count: 1,
    wait_seconds: 2,
  });
  assert.equal(capturedSubmits.length, 1);
  assert.equal(capturedSubmits[0].agent_name, "pippit_nest_agent");
  assert.deepEqual(capturedSubmits[0].general_agent_settings, {
    image_model: "gpt_image_2_5_sunburst",
    ratio: 6,
    resolution: "2K",
    image_effort: "medium",
    generate_image_count: 1,
  });
  assert.equal(created.status, "completed");
  assert.equal(created.images.length, 1);
  assert.equal(created.images[0].image_url, "https://img.xyq.test/out.jpg?a=1&b=2");
  assert.equal(created.images[0].revised_prompt, "Revised cat prompt");
});

test("auth.loader OpenAI images adapter: POST /images/generations, POST /images/edits (multipart + JSON), and chat 400 guard", async (t) => {
  const f = await startFakeXYQServer(t);
  const fakeImgBytes = Buffer.from("ffd8ffe000104a464946", "hex");
  const capturedSubmits = [];

  f.state.customHandler = async (record, sendJson) => {
    if (record.pathname === "/api/biz/v1/skill/submit_run" && record.body?.agent_name === "pippit_nest_agent") {
      capturedSubmits.push(record.body);
      const id = capturedSubmits.length;
      sendJson(200, {
        ret: "0",
        data: {
          run: { thread_id: `skill_oai_thr_${id}`, run_id: `skill_oai_run_${id}`, state: 1 },
        },
      });
      return true;
    }
    if (record.pathname === "/api/biz/v1/skill/get_thread" && String(record.body?.thread_id || "").startsWith("skill_oai_thr_")) {
      sendJson(200, {
        ret: "0",
        data: {
          thread: {
            thread_id: record.body.thread_id,
            run_list: [
              {
                thread_id: record.body.thread_id,
                run_id: record.body.run_id,
                state: 3,
                entry_list: [
                  {
                    type: 2,
                    artifact: {
                      content: [
                        {
                          sub_type: "biz/x_data_image",
                          data: JSON.stringify({
                            image: {
                              asset_id: "img_asset_1",
                              url: "https://img.xyq.test/generated.jpg",
                              metadata: { width: 1024, height: 1024, format: "jpeg" },
                            },
                            generation: { prompt: "Enhanced studio render" },
                          }),
                        },
                      ],
                    },
                  },
                ],
              },
            ],
          },
        },
      });
      return true;
    }
    return false;
  };

  const client = new _internal.XiaoYunQueClient({
    baseUrl: f.baseUrl,
    skillBaseUrl: f.baseUrl,
    accessKey: f.state.validAccessKey,
    now: FIXED_NOW_MS,
  });

  const oaiFetch = _internal.createXiaoYunQueOpenAIFetch({
    getClient: async () => client,
    imagePollIntervalSeconds: 0.02,
    imagePollTimeoutSeconds: 5,
    downloadFetch: async () =>
      new Response(fakeImgBytes, { status: 200, headers: { "content-type": "image/jpeg" } }),
  });

  // 1. Chat 400 guard distinguishes image model vs video model
  const chatRes = await oaiFetch(`${f.baseUrl}/v1/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ model: "seedream_5.5", messages: [{ role: "user", content: "hi" }] }),
  });
  assert.equal(chatRes.status, 400);
  const chatErr = await chatRes.json();
  assert.match(chatErr.error.message, /image generation model/i);
  assert.match(chatErr.error.message, /\/v1\/images\/generations/);

  // 2. POST /v1/images/generations -> b64_json + revised_prompt
  const genRes = await oaiFetch(`${f.baseUrl}/v1/images/generations`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      model: "gpt_image_2_5_sunburst",
      prompt: "Minimalist ceramic vase",
      size: "1024x1024",
      quality: "hd",
      n: 1,
    }),
  });
  assert.equal(genRes.status, 200);
  const genJson = await genRes.json();
  assert.equal(genJson.data.length, 1);
  assert.equal(genJson.data[0].b64_json, fakeImgBytes.toString("base64"));
  assert.equal(genJson.data[0].revised_prompt, "Enhanced studio render");
  assert.equal(capturedSubmits[0].general_agent_settings.ratio, 6);
  assert.equal(capturedSubmits[0].general_agent_settings.image_effort, "high");

  // 3. POST /v1/images/edits with multipart/form-data (NovaDesk draw.go format)
  const form = new FormData();
  form.set("model", "seedream_5.5");
  form.set("prompt", "Make it golden hour");
  form.set("size", "2048x1152");
  form.append("image", new Blob([fakeImgBytes], { type: "image/jpeg" }), "vase.jpg");

  const editRes = await oaiFetch(`${f.baseUrl}/v1/images/edits`, {
    method: "POST",
    body: form,
  });
  assert.equal(editRes.status, 200);
  const editJson = await editRes.json();
  assert.equal(editJson.data.length, 1);
  assert.equal(editJson.data[0].b64_json, fakeImgBytes.toString("base64"));
  assert.equal(capturedSubmits[1].general_agent_settings.image_model, "seedream_5.5");
  assert.equal(capturedSubmits[1].general_agent_settings.ratio, 2); // 16:9
  assert.equal(capturedSubmits[1].general_agent_settings.resolution, "2K");
  assert.equal(capturedSubmits[1].asset_ids.length, 1);

  // 4. POST /v1/images/edits without image -> 400
  const badEdit = await oaiFetch(`${f.baseUrl}/v1/images/edits`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ model: "seedream_5.5", prompt: "missing img" }),
  });
  assert.equal(badEdit.status, 400);

  // 5. Ratio-less models (Nano2 / NanoPro / nova2_1 / anycook_1_creative): omit ratio even when OpenAI size is supplied
  const nano2Res = await oaiFetch(`${f.baseUrl}/v1/images/generations`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      model: "Nano2",
      prompt: "Blue origami crane",
      size: "1024x1024",
      n: 1,
    }),
  });
  assert.equal(nano2Res.status, 200);
  assert.equal(capturedSubmits[2].general_agent_settings.image_model, "Nano2");
  assert.equal(capturedSubmits[2].general_agent_settings.ratio, undefined);
  assert.equal(capturedSubmits[2].general_agent_settings.resolution, "1K");

  const creativeValidated = _internal.resolveAndValidateImageParams({
    model: "anycook_1_creative",
    prompt: "Creative poster",
    ratio: "1:1",
    resolution: "2K",
  });
  assert.equal(creativeValidated.ratio_code, undefined);
  assert.equal(creativeValidated.resolution, undefined);
  assert.match(creativeValidated.warning || "", /omitted ratio/i);

  const sd45Mapped = _internal.mapXiaoYunQueImageRequestArgs({
    model: "seedream_4.5",
    prompt: "Square request snapped to closest allowed ratio",
    size: "1024x1024",
  });
  assert.ok(["4:3", "3:4"].includes(sd45Mapped.ratio));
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
      return new Response(JSON.stringify({ ret: "0", data: { ok: true } }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    const client = new _internal.XiaoYunQueClient({
      baseUrl: "https://mock.xyq.test",
      skillBaseUrl: "https://mock.xyq.test",
      accessKey: "ak_test_retry_123",
      networkRetryDelaysMs: [1, 1],
    });
    const res = await client.post("/api/biz/v1/skill/submit_run", { prompt: "hi" });
    assert.equal(res.ok, true);
    assert.equal(calls, 2);
    assert.equal(retryHadClose, true);

    globalThis.fetch = async () => {
      throw new Error("ECONNRESET: The socket connection was closed unexpectedly.");
    };
    let caught;
    try {
      await client.post("/api/biz/v1/skill/submit_run", { prompt: "hi" });
    } catch (e) {
      caught = e;
    }
    assert.equal(caught?.name, "XiaoYunQueNetworkError");
    assert.equal(caught?.status, 502);
    const oaiReset = _internal.mapXiaoYunQueErrorToOpenAI(caught);
    assert.equal(oaiReset.status, 502);
    assert.equal((await oaiReset.json()).error.code, "upstream_network_error");

    const oaiTimeout = _internal.mapXiaoYunQueErrorToOpenAI(
      Object.assign(new Error("The operation timed out."), { name: "TimeoutError" })
    );
    assert.equal(oaiTimeout.status, 504);
    assert.equal((await oaiTimeout.json()).error.code, "upstream_timeout");
  } finally {
    globalThis.fetch = origFetch;
  }
});



