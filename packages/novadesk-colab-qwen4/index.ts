import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  allocateOrGetPort,
  computeSessionName,
  computeSlug,
  ensureAccountLayout,
  getAccountPaths,
  pluginDataRoot,
  resolveAccountIdentity,
  syncAdcFile,
} from "./accounts.ts";
import { resolveConfig, truncateText } from "./config.ts";
import {
  createAuthorizeSession,
  exchangeCodeForTokens,
  fetchCcuInfo,
  fetchUserInfo,
  refreshAccessToken,
  resolveColabOAuthClient,
} from "./oauth.ts";
import { RuntimeManager } from "./runtime.ts";
import {
  ACTION_INIT_DRIVE_CACHE,
  ACTION_RELEASE_G4,
  HttpStatusError,
  OPTION_AUTO_EVICT_IDLE,
  OPTION_DRIVE_CACHE,
  PROVIDER_ID,
  SignInExpiredError,
  type ActionResult,
  type ColabAuth,
  type PluginHooks,
  type PluginInput,
  type UsageAction,
  type UsageResult,
  type UsageWindow,
} from "./types.ts";

const PLUGIN_DIR = path.dirname(fileURLToPath(import.meta.url));

function makeOpenAiErrorResponse(status: number, message: string, code = "server_error"): Response {
  return new Response(
    JSON.stringify({
      error: {
        message,
        type: status === 503 ? "service_unavailable" : "server_error",
        code,
      },
    }),
    {
      status,
      headers: { "content-type": "application/json; charset=utf-8" },
    },
  );
}

/**
 * Ensures OpenAI Chat Completions payload does not trigger Infernix HTTP 400
 * `conflicting_template_option` when both `reasoning_effort` and `enable_thinking` exist,
 * and propagates NovaDesk's `x-novadesk-effort` header when `reasoning_effort` is absent.
 */
function sanitizeChatRequestBody(
  body: BodyInit | null | undefined,
  effortHeader: string | null,
): BodyInit | null | undefined {
  if (typeof body !== "string" || !body.trim().startsWith("{")) {
    return body;
  }
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(body) as Record<string, unknown>;
  } catch {
    return body;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return body;
  }

  let modified = false;

  const hasReasoningEffort =
    typeof parsed.reasoning_effort === "string" && parsed.reasoning_effort.trim().length > 0;
  const ctk =
    parsed.chat_template_kwargs &&
    typeof parsed.chat_template_kwargs === "object" &&
    !Array.isArray(parsed.chat_template_kwargs)
      ? (parsed.chat_template_kwargs as Record<string, unknown>)
      : null;

  if (hasReasoningEffort) {
    const normalized = String(parsed.reasoning_effort).trim().toLowerCase();
    if (normalized === "off") {
      parsed.reasoning_effort = "none";
      modified = true;
    }
    // Remove conflicting enable_thinking flags when reasoning_effort is explicitly set.
    if ("enable_thinking" in parsed) {
      delete parsed.enable_thinking;
      modified = true;
    }
    if (ctk && "enable_thinking" in ctk) {
      delete ctk.enable_thinking;
      modified = true;
    }
  } else if (effortHeader && effortHeader.trim()) {
    const hasEnableThinking =
      typeof parsed.enable_thinking === "boolean" ||
      (ctk !== null && typeof ctk.enable_thinking === "boolean");
    if (!hasEnableThinking) {
      const normalized = effortHeader.trim().toLowerCase();
      parsed.reasoning_effort = normalized === "off" ? "none" : normalized;
      modified = true;
    }
  }

  return modified ? JSON.stringify(parsed) : body;
}

/**
 * Wraps an upstream fetch Response so `release()` is guaranteed to execute exactly once on:
 * - Normal stream EOF
 * - Upstream read error
 * - Consumer stream cancellation (mid-stream disconnect)
 * - Request AbortSignal firing
 * Also marks local 401 responses with `X-NovaDesk-Sign-In: kept` so NovaDesk never flags Google OAuth expired.
 */
function wrapStreamingResponse(
  res: Response,
  release: () => void,
  signal?: AbortSignal | null,
): Response {
  const headers = new Headers(res.headers);
  if (res.status === 401 && !headers.has("x-novadesk-sign-in")) {
    headers.set("x-novadesk-sign-in", "kept");
  }

  if (!res.body) {
    release();
    return new Response(null, {
      status: res.status,
      statusText: res.statusText,
      headers,
    });
  }

  headers.delete("content-length");
  headers.delete("content-encoding");

  const reader = res.body.getReader();
  const onAbort = () => {
    void reader.cancel().catch(() => {});
    release();
  };
  if (signal) {
    if (signal.aborted) {
      onAbort();
    } else {
      signal.addEventListener("abort", onAbort, { once: true });
    }
  }

  const cleanup = () => {
    if (signal) signal.removeEventListener("abort", onAbort);
    release();
  };

  const wrappedBody = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (done) {
          cleanup();
          try {
            controller.close();
          } catch {
            // Stream already closed/cancelled.
          }
          return;
        }
        if (value && value.byteLength > 0) {
          controller.enqueue(value);
        }
      } catch (err) {
        cleanup();
        try {
          controller.error(err);
        } catch {
          // Stream already closed/cancelled.
        }
      }
    },
    async cancel(reason) {
      try {
        await reader.cancel(reason);
      } catch {
        // Ignore upstream cancel errors.
      } finally {
        cleanup();
      }
    },
  });

  return new Response(wrappedBody, {
    status: res.status,
    statusText: res.statusText,
    headers,
  });
}

function makeModelDefinition(name: string, id: string) {
  return {
    name,
    id,
    limit: { context: 131072, output: 32768 },
    reasoning: true,
    tool_call: true,
    attachment: true,
    modalities: { input: ["text", "image"], output: ["text"] },
    variants: {
      none: { reasoningEffort: "none" },
      low: { reasoningEffort: "low" },
      medium: { reasoningEffort: "medium" },
      high: { reasoningEffort: "high" },
    },
  };
}

const server = async (
  input: PluginInput = {},
  rawOptions?: Record<string, unknown>,
): Promise<PluginHooks> => {
  const cfg = resolveConfig(rawOptions);
  const dataRoot = pluginDataRoot(input.directory);

  const log = (level: "info" | "warn" | "error", message: string) => {
    const line = `[colab-qwen4] ${message}`;
    if (input.client?.app?.log) {
      void input.client.app.log({ body: { service: PROVIDER_ID, level, message } }).catch(() => {});
    }
    if (level === "error") console.error(line);
    else console.log(line);
  };

  const runtimeManager = new RuntimeManager({
    cfg,
    dataRoot,
    pluginDir: PLUGIN_DIR,
    novadesk: input.novadesk,
    log,
  });

  const buildCardActions = (): UsageAction[] | undefined => {
    if (input.novadesk?.cardActions !== true) return undefined;
    return [
      {
        id: ACTION_RELEASE_G4,
        label: "Release G4 Now",
        labels: { zh: "立即释放 G4", "zh-TW": "立即釋放 G4" },
        confirm: "Immediately stop this account's Colab G4 runtime and close its SSH tunnel?",
        confirms: {
          zh: "确认立即停止当前账号的 Colab G4 实例并关闭 SSH 隧道？",
          "zh-TW": "確認立即停止目前帳號的 Colab G4 執行階段並關閉 SSH 隧道？",
        },
      },
      {
        id: ACTION_INIT_DRIVE_CACHE,
        label: "Init Drive Cache",
        labels: { zh: "一键初始化 Drive 缓存", "zh-TW": "一鍵初始化 Drive 快取" },
        confirm:
          "Start a background Colab G4 task to build Infernix and cache Qwen4 weights (~41.4 GiB) into Google Drive? G4 will stop automatically when done.",
        confirms: {
          zh: "启动后台 Colab G4 任务，编译 Infernix 并将 Qwen4 权重（约 41.4 GiB）缓存至 Google Drive？完成后将自动释放 G4。",
          "zh-TW": "啟動背景 Colab G4 任務，編譯 Infernix 並將 Qwen4 權重（約 41.4 GiB）快取至 Google Drive？完成後將自動釋放 G4。",
        },
      },
    ];
  };

  return {
    config: async (novadeskCfg) => {
      novadeskCfg.provider ??= {};
      novadeskCfg.provider[PROVIDER_ID] ??= {
        name: "Colab G4 Qwen4",
        npm: "@ai-sdk/openai-compatible",
        api: `http://127.0.0.1:${cfg.basePort}/v1`,
        website: "https://colab.research.google.com",
        models: {
          "qwen4-35b-a3b": makeModelDefinition("Qwen4 35B-A3B (Colab G4)", "qwen4-35b-a3b"),
          "qwen4-35b-a3b-heretic": makeModelDefinition(
            "Qwen4 35B-A3B Heretic (Colab G4)",
            "qwen4-35b-a3b-heretic",
          ),
        },
      };
    },

    auth: {
      provider: PROVIDER_ID,
      keepAlive: true,
      refreshLead: 300_000,
      maxAccounts: cfg.maxActiveG4,
      maxConcurrency: 4,

      // Boolean-only switches rendered in NovaDesk Provider editor (hot-reloaded without host restart).
      options: [
        {
          key: OPTION_DRIVE_CACHE,
          label: "Enable Google Drive cache",
          description:
            "Mount Google Drive on Colab G4 to reuse cached Infernix binaries and Qwen4 weights for fast warm boots.",
          default: true,
          placement: "top",
          labels: { zh: "启用 Google Drive 缓存", "zh-TW": "啟用 Google Drive 快取" },
          descriptions: {
            zh: "在 Colab G4 上挂载 Google Drive 以复用预编译 Infernix 和 Qwen4 模型权重，大幅加速冷启动。",
            "zh-TW": "在 Colab G4 上掛載 Google Drive 以重複使用預編譯 Infernix 與 Qwen4 模型權重，大幅加速冷啟動。",
          },
        },
        {
          key: OPTION_AUTO_EVICT_IDLE,
          label: "Auto-release idle G4 at limit",
          description:
            "When maxActiveG4 is reached, automatically stop an idle account's G4 (0 active streams) to make room for a new request.",
          default: true,
          placement: "top",
          labels: {
            zh: "达到 G4 上限时自动释放空闲实例",
            "zh-TW": "達到 G4 上限時自動釋放閒置執行階段",
          },
          descriptions: {
            zh: "达到同时运行 G4 数量上限时，自动释放没有活跃流式请求的空闲账号实例，为新请求腾出配额。",
            "zh-TW": "達到同時執行 G4 數量上限時，自動釋放沒有活躍串流請求的閒置帳號執行階段，為新請求騰出配額。",
          },
        },
      ],

      same: (a, b) => {
        if (typeof a?.uid === "string" && a.uid && typeof b?.uid === "string" && b.uid) {
          return a.uid === b.uid;
        }
        const ea = (a?.email ?? a?.accountId ?? "").toString().trim().toLowerCase();
        const eb = (b?.email ?? b?.accountId ?? "").toString().trim().toLowerCase();
        if (ea && eb) return ea === eb;
        return undefined;
      },

      methods: [
        {
          type: "oauth",
          label: "Sign in with Google (Colab OOB)",
          labels: {
            zh: "使用 Google 账号登录 (Colab OOB)",
            "zh-TW": "使用 Google 帳號登入 (Colab OOB)",
          },
          authorize: async (_inputs, _opts) => {
            let session;
            try {
              session = createAuthorizeSession(cfg);
            } catch (err) {
              const message = err instanceof Error ? err.message : String(err);
              return { type: "failed", error: truncateText(message, 480) };
            }
            return {
              url: session.url,
              instructions:
                "Open the Google sign-in link shown in THIS dialog in your browser, approve Colab permissions, and paste the authorization code (or full redirect URL) back into this same dialog.",
              method: "code",
              callback: async (rawCode = "", { signal } = {}) => {
                try {
                  const oauthClient = resolveColabOAuthClient(cfg);
                  const tokens = await exchangeCodeForTokens(
                    rawCode,
                    cfg,
                    signal,
                    session.codeVerifier,
                  );
                  const profile = await fetchUserInfo(tokens.access, cfg.proxyUrl, signal);
                  const email = profile.email || profile.sub;
                  const uid = profile.sub || profile.email;
                  const xdgSlug = computeSlug(uid, email, PROVIDER_ID);
                  const localPort = allocateOrGetPort(dataRoot, xdgSlug, cfg.basePort);
                  const sessionName = computeSessionName(xdgSlug);
                  const paths = getAccountPaths(dataRoot, xdgSlug);
                  ensureAccountLayout(paths);
                  syncAdcFile(paths, tokens.refresh ?? "", oauthClient);

                  log(
                    "info",
                    `Signed in Google Colab account ${email} (slug=${xdgSlug}, port=${localPort}, session=${sessionName}).`,
                  );

                  return {
                    type: "success",
                    refresh: tokens.refresh,
                    access: tokens.access,
                    expires: tokens.expires,
                    accountId: email,
                    uid,
                    email,
                    xdgSlug,
                    localPort,
                    sessionName,
                  };
                } catch (err) {
                  const message = err instanceof Error ? err.message : String(err);
                  return { type: "failed", error: truncateText(message, 480) };
                }
              },
            };
          },
        },
      ],

      async refresh(auth: ColabAuth) {
        if (auth?.type !== "oauth" || !auth.refresh) {
          throw new SignInExpiredError("Colab account missing OAuth refresh token; sign in again.");
        }
        const oauthClient = resolveColabOAuthClient(cfg);
        const refreshed = await refreshAccessToken(auth.refresh, cfg);
        // Keep per-account adc.json synced if Google rotated the refresh token (or if missing).
        const accountKey = input.novadesk?.account(PROVIDER_ID) ?? PROVIDER_ID;
        const { paths } = resolveAccountIdentity(auth, accountKey, dataRoot, cfg, oauthClient);
        syncAdcFile(paths, refreshed.refresh ?? auth.refresh, oauthClient);

        return {
          access: refreshed.access,
          expires: refreshed.expires,
          ...(refreshed.refresh ? { refresh: refreshed.refresh } : {}),
        };
      },

      async loader(getAuth) {
        return {
          apiKey: "colab-local",
          baseURL: `http://127.0.0.1:${cfg.basePort}/v1`,
          async fetch(url, init) {
            const auth = await getAuth();
            if (!auth || auth.type !== "oauth" || !auth.refresh) {
              throw new SignInExpiredError("Google Colab account is not signed in.");
            }
            const accountKey = input.novadesk?.account(PROVIDER_ID) ?? PROVIDER_ID;
            const { identity, paths } = resolveAccountIdentity(auth, accountKey, dataRoot, cfg);
            const { runtime, release } = runtimeManager.acquireStream(identity, paths);

            const signal = init?.signal ?? undefined;
            try {
              const localPort = await runtimeManager.ensureReady(runtime, auth, signal);
              const parsed = new URL(typeof url === "string" || url instanceof URL ? String(url) : url.url);
              const targetUrl = `http://127.0.0.1:${localPort}${parsed.pathname}${parsed.search}`;

              const reqHeaders = new Headers(init?.headers);
              const effortHeader = reqHeaders.get("x-novadesk-effort");
              reqHeaders.delete("x-novadesk-effort");
              const sanitizedBody = sanitizeChatRequestBody(init?.body, effortHeader);
              if (sanitizedBody !== init?.body) {
                reqHeaders.delete("content-length");
              }

              // Loopback request: host.js bypasses proxy automatically.
              const upstreamRes = await fetch(targetUrl, {
                ...init,
                headers: reqHeaders,
                body: sanitizedBody,
                signal,
              });

              return wrapStreamingResponse(upstreamRes, release, signal);
            } catch (err) {
              release();
              if (err instanceof HttpStatusError) {
                return makeOpenAiErrorResponse(err.status, err.message, err.code);
              }
              if (err instanceof SignInExpiredError) {
                throw err;
              }
              if (signal?.aborted || (err as { name?: string })?.name === "AbortError") {
                throw err;
              }
              const msg = err instanceof Error ? err.message : String(err);
              return makeOpenAiErrorResponse(503, `Colab G4 runtime error: ${truncateText(msg, 400)}`);
            }
          },
        };
      },

      async usage(getAuth, _provider, opts): Promise<UsageResult> {
        const auth = await getAuth();
        if (!auth || auth.type !== "oauth" || !auth.access) {
          return {
            error: "Google Colab account is not signed in.",
            signIn: "expired",
            windows: [],
          };
        }

        const accountKey = input.novadesk?.account(PROVIDER_ID) ?? PROVIDER_ID;
        const { identity, paths } = resolveAccountIdentity(auth, accountKey, dataRoot, cfg);
        const rt = runtimeManager.getSnapshot(identity, paths);
        const actions = buildCardActions();
        const runtimeDisplay = runtimeManager.formatStatusDisplay(rt);

        const queryCcuWithRetry = async () => {
          try {
            return await fetchCcuInfo(auth.access, cfg.proxyUrl, opts?.signal);
          } catch (firstErr) {
            if (!(firstErr instanceof SignInExpiredError) || !auth.refresh) {
              throw firstErr;
            }
            const oauthClient = resolveColabOAuthClient(cfg);
            const refreshed = await refreshAccessToken(auth.refresh, cfg, opts?.signal);
            syncAdcFile(paths, refreshed.refresh ?? auth.refresh, oauthClient);
            if (input.client?.auth?.set) {
              await input.client.auth
                .set({
                  path: { id: PROVIDER_ID },
                  body: {
                    ...auth,
                    access: refreshed.access,
                    expires: refreshed.expires,
                    ...(refreshed.refresh ? { refresh: refreshed.refresh } : {}),
                  },
                })
                .catch(() => {});
            }
            return fetchCcuInfo(refreshed.access, cfg.proxyUrl, opts?.signal);
          }
        };

        try {
          const ccu = await queryCcuWithRetry();
          const cuText = `${ccu.currentBalance.toFixed(1)} CU`;
          const burnText =
            ccu.consumptionRateHourly > 0
              ? `${cuText} (~${ccu.consumptionRateHourly.toFixed(2)} CU/h · ${ccu.assignmentsCount} active)`
              : `${cuText} (0.00 CU/h · ${ccu.assignmentsCount} active)`;

          const windows: UsageWindow[] = [
            {
              name: "Compute Units",
              balance: ccu.currentBalance,
              unit: "CU",
              display: burnText,
            },
            {
              name: "G4 Runtime",
              aside: true,
              display: runtimeDisplay,
            },
          ];

          return {
            plan: ccu.eligibleGpus.some((g) => /G4/i.test(g)) ? "Colab Pro (G4)" : "Colab",
            user: identity.email || undefined,
            balance: cuText,
            windows,
            actions,
            signIn: "renewed",
          };
        } catch (err) {
          if (err instanceof SignInExpiredError) {
            return {
              user: identity.email || undefined,
              error: err.message,
              signIn: "expired",
              windows: [],
            };
          }
          const msg = err instanceof Error ? err.message : String(err);
          // Keep card actions & runtime status visible even if ccu-info had a transient network error.
          return {
            user: identity.email || undefined,
            windows: [
              {
                name: "Compute Units",
                aside: true,
                display: `CU read failed: ${truncateText(msg, 120)}`,
              },
              {
                name: "G4 Runtime",
                aside: true,
                display: runtimeDisplay,
              },
            ],
            actions,
            signIn: "kept",
          };
        }
      },

      // SINGULAR auth.action hook (NovaDesk 0.1.5910+; 2-minute hard timeout on NovaDesk side).
      async action(getAuth, _provider, { id, signal }): Promise<ActionResult> {
        const auth = await getAuth();
        if (!auth || auth.type !== "oauth" || !auth.refresh) {
          throw new Error("Account is not signed in.");
        }
        const accountKey = input.novadesk?.account(PROVIDER_ID) ?? PROVIDER_ID;
        const { identity, paths } = resolveAccountIdentity(auth, accountKey, dataRoot, cfg);

        if (id === ACTION_RELEASE_G4) {
          const res = await runtimeManager.releaseAccount(identity, paths, "user-card-action", signal);
          if (!res.ok) {
            throw new Error(`Failed to release G4 (${identity.sessionName}): ${res.detail}`);
          }
          return {
            message: `Released G4 runtime (${identity.sessionName}).`,
            messages: {
              zh: `已立即释放 G4 实例（${identity.sessionName}）。`,
              "zh-TW": `已立即釋放 G4 執行階段（${identity.sessionName}）。`,
            },
          };
        }

        if (id === ACTION_INIT_DRIVE_CACHE) {
          const res = runtimeManager.startWarmup(identity, paths, auth);
          if (res.alreadyRunning) {
            return {
              message: `Drive cache warmup is already running (${res.stage}). Refresh usage card for progress.`,
              messages: {
                zh: `Drive 缓存初始化正在后台运行（当前阶段：${res.stage}），可刷新卡片查看进度。`,
                "zh-TW": `Drive 快取初始化正在背景執行（目前階段：${res.stage}），可重新整理卡片查看進度。`,
              },
            };
          }
          return {
            message: `Started background Drive cache warmup for ${identity.email || identity.sessionName}. Refresh usage card for progress.`,
            messages: {
              zh: `已启动后台 Drive 缓存初始化任务（${identity.email || identity.sessionName}），完成后将自动释放 G4，请刷新卡片查看进度。`,
              "zh-TW": `已啟動背景 Drive 快取初始化任務（${identity.email || identity.sessionName}），完成後將自動釋放 G4，請重新整理卡片查看進度。`,
            },
          };
        }

        throw new Error(`Unknown card action: ${id}`);
      },
    },
  };
};

export default {
  id: PROVIDER_ID,
  server,
};
