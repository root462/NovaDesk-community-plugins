// 浏览器集成登录：拉起独立临时配置目录的 Chrome / Edge，通过 CDP 读取贾维斯公益站登录后的 localStorage 会话。
//
// 站点（https://jarvisai.to/login）启用了 Cloudflare Turnstile 人机校验 / OAuth，
// 无头脚本无法直接提交账号密码登录；由本地浏览器完成登录后，
// 插件安全读取本地回环调试端口的 localStorage 凭据后立即关闭临时浏览器并清理目录。

import { spawn } from "node:child_process"
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync } from "node:fs"
import { rm } from "node:fs/promises"
import { createServer } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"

const activeBrowsers = new Set()
process.once("exit", () => {
  for (const child of activeBrowsers) {
    try {
      child.kill("SIGKILL")
    } catch {}
  }
})

export function browserArgs(profileDir, port, url) {
  return [
    `--user-data-dir=${profileDir}`,
    `--remote-debugging-port=${port}`,
    "--remote-debugging-address=127.0.0.1",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-sync",
    "--disable-default-apps",
    "--disable-background-mode",
    "--new-window",
    url,
  ]
}

export function browserProfileDir(env = process.env, platform = process.platform) {
  if (env.JARVISAI_PROFILE) return env.JARVISAI_PROFILE
  if (platform === "win32") {
    return join(env.LOCALAPPDATA || env.APPDATA || tmpdir(), "novadesk", "jarvisai-browser")
  }
  return join(
    env.XDG_CONFIG_HOME || join(env.HOME || tmpdir(), ".config"),
    "novadesk",
    "jarvisai-browser",
  )
}

// Playwright keeps its own Chromium ("Google Chrome for Testing") in a cache
// directory. Many machines have one even when no regular Chrome / Edge is
// installed, so it is a useful last resort for the browser sign-in.
export function playwrightChromiumCandidates(env = process.env, platform = process.platform) {
  const roots = []
  if (env.PLAYWRIGHT_BROWSERS_PATH) roots.push(env.PLAYWRIGHT_BROWSERS_PATH)
  const home = env.HOME || ""
  if (platform === "darwin") roots.push(join(home, "Library", "Caches", "ms-playwright"))
  else if (platform === "win32") roots.push(join(env.LOCALAPPDATA || "", "ms-playwright"))
  else roots.push(join(env.XDG_CACHE_HOME || join(home, ".cache"), "ms-playwright"))

  const candidates = []
  for (const root of roots.filter(Boolean)) {
    let entries = []
    try {
      entries = readdirSync(root)
    } catch {
      continue
    }
    const builds = entries
      .filter((entry) => /^chromium-\d+$/.test(entry))
      .sort((a, b) => Number(b.split("-")[1]) - Number(a.split("-")[1]))
    for (const build of builds) {
      const base = join(root, build)
      if (platform === "darwin") {
        candidates.push(
          join(
            base,
            "chrome-mac-arm64",
            "Google Chrome for Testing.app",
            "Contents",
            "MacOS",
            "Google Chrome for Testing",
          ),
          join(
            base,
            "chrome-mac-x64",
            "Google Chrome for Testing.app",
            "Contents",
            "MacOS",
            "Google Chrome for Testing",
          ),
          join(base, "chrome-mac", "Chromium.app", "Contents", "MacOS", "Chromium"),
        )
      } else if (platform === "win32") {
        candidates.push(join(base, "chrome-win", "chrome.exe"))
      } else {
        candidates.push(join(base, "chrome-linux", "chrome"))
      }
    }
  }
  return candidates
}

export function findBrowser(platform = process.platform, env = process.env) {
  for (const key of ["JARVISAI_BROWSER", "NOVADESK_BROWSER"]) {
    const custom = env[key]
    if (custom && existsSync(custom)) return custom
  }
  const home = env.HOME || ""
  const candidates =
    platform === "darwin"
      ? [
          "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
          "/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary",
          "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
          "/Applications/Chromium.app/Contents/MacOS/Chromium",
          "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
          "/Applications/Arc.app/Contents/MacOS/Arc",
          "/Applications/Vivaldi.app/Contents/MacOS/Vivaldi",
          "/Applications/Opera.app/Contents/MacOS/Opera",
          join(home, "Applications/Google Chrome.app/Contents/MacOS/Google Chrome"),
          join(home, "Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"),
          join(home, "Applications/Chromium.app/Contents/MacOS/Chromium"),
          join(home, "Applications/Brave Browser.app/Contents/MacOS/Brave Browser"),
        ]
      : platform === "win32"
        ? [
            join(env.PROGRAMFILES || "", "Google/Chrome/Application/chrome.exe"),
            join(env["PROGRAMFILES(X86)"] || "", "Google/Chrome/Application/chrome.exe"),
            join(env.LOCALAPPDATA || "", "Google/Chrome/Application/chrome.exe"),
            join(env.PROGRAMFILES || "", "Microsoft/Edge/Application/msedge.exe"),
            join(env["PROGRAMFILES(X86)"] || "", "Microsoft/Edge/Application/msedge.exe"),
            join(env.LOCALAPPDATA || "", "Microsoft/Edge/Application/msedge.exe"),
            join(env.PROGRAMFILES || "", "BraveSoftware/Brave-Browser/Application/brave.exe"),
            join(env.LOCALAPPDATA || "", "BraveSoftware/Brave-Browser/Application/brave.exe"),
            join(env.LOCALAPPDATA || "", "Vivaldi/Application/vivaldi.exe"),
            join(env.LOCALAPPDATA || "", "Programs/Arc/Arc.exe"),
          ]
        : [
            "/usr/bin/google-chrome",
            "/usr/bin/google-chrome-stable",
            "/usr/bin/microsoft-edge",
            "/usr/bin/chromium",
            "/usr/bin/chromium-browser",
            "/snap/bin/chromium",
            "/usr/bin/brave-browser",
            "/usr/bin/vivaldi",
          ]
  candidates.push(...playwrightChromiumCandidates(env, platform))
  return candidates.find((candidate) => candidate && existsSync(candidate)) ?? ""
}

export function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.on("error", reject)
    server.listen(0, "127.0.0.1", () => {
      const address = server.address()
      const port = typeof address === "object" && address ? address.port : 0
      server.close(() => resolve(port))
    })
  })
}

export async function cdpTarget(port, targetPrefixes) {
  const prefixes = Array.isArray(targetPrefixes) ? targetPrefixes : [targetPrefixes]
  try {
    const res = await fetch(`http://127.0.0.1:${port}/json/list`, {
      signal: AbortSignal.timeout(1500),
    })
    if (!res.ok) return null
    const list = await res.json()
    if (!Array.isArray(list)) return null
    return (
      list.find(
        (target) =>
          target?.type === "page" &&
          typeof target.url === "string" &&
          prefixes.some((prefix) => target.url.startsWith(prefix)) &&
          target.webSocketDebuggerUrl,
      ) ?? null
    )
  } catch {
    return null
  }
}

export function cdpEvaluate(
  webSocketUrl,
  expression,
  timeout = 3000,
  WebSocketImpl = globalThis.WebSocket,
) {
  return new Promise((resolve, reject) => {
    let ws
    let settled = false
    const finish = (fn, value) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      try {
        ws?.close()
      } catch {}
      fn(value)
    }

    try {
      ws = new WebSocketImpl(webSocketUrl)
    } catch (error) {
      reject(error)
      return
    }

    const timer = setTimeout(() => {
      finish(reject, new Error("CDP evaluation timed out"))
    }, timeout)

    ws.onopen = () => {
      try {
        ws.send(
          JSON.stringify({
            id: 1,
            method: "Runtime.evaluate",
            params: { expression, returnByValue: true, awaitPromise: true },
          }),
        )
      } catch (error) {
        finish(reject, error)
      }
    }

    ws.onerror = () => {
      finish(reject, new Error("CDP connection failed"))
    }

    ws.onmessage = async (event) => {
      let raw = event?.data
      if (raw && typeof raw !== "string") {
        if (typeof raw.text === "function") raw = await raw.text()
        else raw = Buffer.from(raw).toString("utf8")
      }
      let message
      try {
        message = JSON.parse(String(raw ?? ""))
      } catch {
        return
      }
      if (message?.id !== 1) return
      if (message.error) {
        finish(reject, new Error(message.error.message || "CDP error"))
        return
      }
      const details = message.result?.exceptionDetails
      if (details) {
        const text =
          details.exception?.description ||
          details.exception?.value ||
          details.text ||
          "CDP evaluation failed"
        finish(reject, Object.assign(new Error(String(text)), { fatal: true }))
        return
      }
      finish(resolve, message.result?.result?.value)
    }
  })
}

export function browserApiKeyPickerExpression(keys) {
  const choices = (Array.isArray(keys) ? keys : []).map((item, index) => ({
    value: String(item?.id || item?.name || `key-${index + 1}`),
    name: String(item?.name || `Key ${index + 1}`),
    groupName: String(item?.groupName || ""),
    maskedKey: String(item?.maskedKey || ""),
  }))
  return `(() => {
    const rootId = "__novadesk_jarvisai_key_picker__";
    const choices = ${JSON.stringify(choices)};
    let root = document.getElementById(rootId);
    if (!root) {
      root = document.createElement("div");
      root.id = rootId;
      root.setAttribute("role", "dialog");
      root.setAttribute("aria-modal", "true");
      Object.assign(root.style, {
        position: "fixed", inset: "0", zIndex: "2147483647", display: "flex",
        alignItems: "center", justifyContent: "center", padding: "24px",
        background: "rgba(4, 4, 6, 0.86)", backdropFilter: "blur(8px)",
        fontFamily: "Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif"
      });
      const card = document.createElement("div");
      Object.assign(card.style, {
        width: "min(640px, calc(100vw - 32px))", maxHeight: "min(720px, calc(100vh - 48px))",
        overflow: "auto", boxSizing: "border-box", padding: "24px", color: "#f6ecd8",
        background: "linear-gradient(160deg, #17120c 0%, #0a0806 100%)",
        border: "1px solid rgba(232, 181, 74, 0.38)", borderRadius: "18px",
        boxShadow: "0 28px 90px rgba(0, 0, 0, 0.6), inset 0 1px 0 rgba(255,255,255,0.06)"
      });
      const title = document.createElement("div");
      title.textContent = "选择用于 Agent2API 的 API 密钥";
      Object.assign(title.style, { fontSize: "21px", fontWeight: "750", letterSpacing: "-0.01em", color: "#ffdf8a" });
      const hint = document.createElement("div");
      hint.textContent = "贾维斯公益站只支持 Codex 使用的 Responses 接口，请选择分组为「Codex(GPT)」的密钥。";
      Object.assign(hint.style, { marginTop: "8px", marginBottom: "18px", color: "#b9aa98", fontSize: "13px", lineHeight: "1.55" });
      const list = document.createElement("div");
      Object.assign(list.style, { display: "grid", gap: "10px" });
      const confirm = document.createElement("button");
      confirm.type = "button";
      confirm.textContent = "使用选中的密钥";
      Object.assign(confirm.style, {
        width: "100%", marginTop: "18px", padding: "13px 16px", border: "0", borderRadius: "12px",
        color: "#2b1a04", background: "linear-gradient(135deg, #ffdf8a, #e8b54a)", fontSize: "14px",
        fontWeight: "750", cursor: "pointer", opacity: "0.45"
      });
      confirm.disabled = true;
      const footer = document.createElement("div");
      footer.textContent = "插件只保存选中的密钥；完整密钥不会出现在账号备注或日志中。";
      Object.assign(footer.style, { marginTop: "12px", color: "#8d8172", fontSize: "11.5px", lineHeight: "1.5" });

      function applyChoice(value) {
        window.__novadeskJarvisAiKeyChoice = value;
        for (const row of list.querySelectorAll("[data-novadesk-key-choice]")) {
          const active = row.getAttribute("data-novadesk-key-choice") === value;
          row.style.borderColor = active ? "#e8b54a" : "rgba(140, 122, 96, 0.32)";
          row.style.background = active ? "rgba(232, 181, 74, 0.14)" : "rgba(255, 255, 255, 0.035)";
          row.style.boxShadow = active ? "0 0 0 1px rgba(232, 181, 74, 0.3)" : "none";
        }
        confirm.disabled = false;
        confirm.style.opacity = "1";
      }

      for (const choice of choices) {
        const row = document.createElement("button");
        row.type = "button";
        row.setAttribute("data-novadesk-key-choice", choice.value);
        Object.assign(row.style, {
          width: "100%", padding: "14px 16px", boxSizing: "border-box", textAlign: "left",
          color: "#f6ecd8", background: "rgba(255, 255, 255, 0.035)", cursor: "pointer",
          border: "1px solid rgba(140, 122, 96, 0.32)", borderRadius: "12px"
        });
        const name = document.createElement("div");
        name.textContent = choice.name;
        Object.assign(name.style, { fontSize: "15px", fontWeight: "700", marginBottom: "4px" });
        const meta = document.createElement("div");
        meta.textContent = [choice.groupName, choice.maskedKey].filter(Boolean).join(" · ");
        Object.assign(meta.style, { color: "#e8b54a", fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace", fontSize: "12px", lineHeight: "1.5" });
        row.append(name, meta);
        row.addEventListener("click", () => applyChoice(choice.value));
        list.append(row);
      }
      confirm.addEventListener("click", () => {
        if (window.__novadeskJarvisAiKeyChoice) window.__novadeskJarvisAiKeyConfirmed = true;
      });
      card.append(title, hint, list, confirm, footer);
      root.append(card);
      document.documentElement.append(root);
      const previous = String(window.__novadeskJarvisAiKeyChoice || "");
      if (choices.some(choice => choice.value === previous)) applyChoice(previous);
    }
    const selected = String(window.__novadeskJarvisAiKeyChoice || "");
    const valid = choices.some(choice => choice.value === selected);
    return {
      selected: valid ? selected : "",
      confirmed: valid && window.__novadeskJarvisAiKeyConfirmed === true,
      visible: Boolean(document.getElementById(rootId)),
      count: choices.length
    };
  })()`
}

export async function chooseBrowserApiKey(
  evaluate,
  keys,
  timeoutMs,
  { pollMs = 500, emptyGraceMs = 15_000, signal } = {},
) {
  const choices = (Array.isArray(keys) ? keys : []).filter((item) => item?.id || item?.name)
  if (!choices.length) return null
  if (choices.length === 1) return String(choices[0].id || choices[0].name)
  const expression = browserApiKeyPickerExpression(choices)
  const deadline = Date.now() + timeoutMs
  const emptyDeadline = Math.max(emptyGraceMs, pollMs * 4)
  let emptySince = Date.now()
  while (Date.now() < deadline && !signal?.aborted) {
    try {
      const value = await evaluate(expression)
      if (value) {
        emptySince = 0
        if (value.confirmed && value.selected) return value.selected
      } else if (!emptySince) {
        emptySince = Date.now()
      }
      if (emptySince && Date.now() - emptySince >= emptyDeadline) return null
    } catch {}
    await sleep(pollMs, signal)
  }
  return null
}

export function waitForExit(child, timeoutMs) {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve()
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, timeoutMs)
    child.once("exit", () => {
      clearTimeout(timer)
      resolve()
    })
  })
}

function sleep(ms, signal) {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve()
      return
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      resolve()
    }
    signal?.addEventListener("abort", onAbort, { once: true })
  })
}

const READ_SESSION_EXPR = `(() => {
  try {
    return {
      access: localStorage.getItem("auth_token"),
      refresh: localStorage.getItem("refresh_token"),
      user: localStorage.getItem("auth_user"),
      expiresAt: localStorage.getItem("token_expires_at")
    };
  } catch (e) {
    return { error: String(e && e.message || e) };
  }
})()`

export async function waitForBrowserSession(
  evaluate,
  timeoutMs,
  { isActive = () => true, pollMs = 750, fatalGraceMs = 4000, signal } = {},
) {
  const deadline = Date.now() + timeoutMs
  let lastFatalText = ""
  let fatalSince = 0

  while (Date.now() < deadline && isActive() && !signal?.aborted) {
    try {
      const value = await evaluate(READ_SESSION_EXPR)
      const access = typeof value?.access === "string" ? value.access.trim() : ""
      if (access) {
        let user = null
        try {
          user = value?.user ? JSON.parse(String(value.user)) : null
        } catch {}
        const expiresAt = Number(value?.expiresAt)
        return {
          accessToken: access,
          refreshToken: typeof value?.refresh === "string" ? value.refresh.trim() : "",
          user: user && typeof user === "object" ? user : null,
          email: typeof user?.email === "string" ? user.email.trim() : undefined,
          expiresAt: Number.isFinite(expiresAt) && expiresAt > 0 ? expiresAt : 0,
        }
      }
      lastFatalText = ""
      fatalSince = 0
    } catch (error) {
      if (signal?.aborted) break
      if (error?.fatal) {
        const text = String(error.message ?? error)
        const now = Date.now()
        if (text !== lastFatalText) {
          lastFatalText = text
          fatalSince = now
        } else if (now - fatalSince >= fatalGraceMs) {
          throw error
        }
      }
    }
    await sleep(pollMs, signal)
  }
  if (signal?.aborted) return null
  if (lastFatalText) throw new Error(lastFatalText)
  return null
}

export async function openBrowserSession(
  url,
  {
    targetPrefix = ["https://jarvisai.to/", "https://www.jarvisai.to/"],
    profileDir: profileRoot = browserProfileDir(),
  } = {},
) {
  const browser = findBrowser()
  if (!browser) {
    throw new Error(
      "未找到 Chrome / Edge / Chromium 等基于 Chromium 的浏览器；请安装 Chrome，或设置环境变量 JARVISAI_BROWSER 指向浏览器可执行文件，或改用「网页令牌」方式登录",
    )
  }

  const port = await freePort()
  mkdirSync(profileRoot, { recursive: true, mode: 0o700 })
  const profileDir = mkdtempSync(join(profileRoot, "login-"))
  try {
    chmodSync(profileDir, 0o700)
  } catch {}

  const child = spawn(browser, browserArgs(profileDir, port, url), {
    stdio: "ignore",
    detached: false,
  })
  activeBrowsers.add(child)

  let closed = false
  let exited = false
  let spawnError = ""
  child.once("error", (error) => {
    spawnError = String(error?.message ?? error)
    exited = true
  })
  child.once("exit", () => {
    exited = true
  })

  let closing = null
  const session = {
    profilePath: profileDir,
    close,
    async evaluate(expression) {
      const target = await cdpTarget(port, targetPrefix)
      if (!target?.webSocketDebuggerUrl) return null
      return await cdpEvaluate(target.webSocketDebuggerUrl, expression)
    },
    async session(timeoutMs, signal) {
      const onAbort = () => {
        void close()
      }
      signal?.addEventListener("abort", onAbort, { once: true })
      try {
        const found = await waitForBrowserSession(
          (expression) => session.evaluate(expression),
          timeoutMs,
          { isActive: () => !closed && !exited, signal },
        )
        if (spawnError) throw new Error(`启动浏览器失败：${spawnError}`)
        return found
      } finally {
        signal?.removeEventListener("abort", onAbort)
      }
    },
  }

  function close() {
    if (closing) return closing
    closed = true
    closing = (async () => {
      activeBrowsers.delete(child)
      if (child.exitCode === null && child.signalCode === null) {
        if (process.platform === "win32" && child.pid) {
          try {
            spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], {
              stdio: "ignore",
              detached: false,
            })
          } catch {}
        }
        try {
          child.kill("SIGTERM")
        } catch {}
        await waitForExit(child, 2000)
      }
      if (child.exitCode === null && child.signalCode === null) {
        try {
          child.kill("SIGKILL")
        } catch {}
        await waitForExit(child, 1000)
      }
      try {
        await rm(profileDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
      } catch {}
    })()
    return closing
  }

  return session
}
