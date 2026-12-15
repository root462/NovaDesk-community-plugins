import { execFileSync, spawn } from "node:child_process"
import { accessSync, constants, existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import { join } from "node:path"

const WINDOWS_BROWSER_NAMES = [
  "chrome.exe",
  "msedge.exe",
  "brave.exe",
  "vivaldi.exe",
  "opera.exe",
  "chromium.exe",
  "360ChromeX.exe",
  "360chrome.exe",
  "360se.exe",
  "QQBrowser.exe",
  "SogouExplorer.exe",
  "2345Explorer.exe",
  "liebao.exe",
  "Maxthon.exe",
  "UCBrowser.exe",
  "Quark.exe",
  "browser.exe",
  "whale.exe",
  "Arc.exe",
]

const WINDOWS_APP_PATHS = [
  "Google\\Chrome\\Application\\chrome.exe",
  "Google\\Chrome SxS\\Application\\chrome.exe",
  "Google\\Chrome Beta\\Application\\chrome.exe",
  "Google\\Chrome Dev\\Application\\chrome.exe",
  "Microsoft\\Edge\\Application\\msedge.exe",
  "Microsoft\\Edge Beta\\Application\\msedge.exe",
  "Microsoft\\Edge Dev\\Application\\msedge.exe",
  "BraveSoftware\\Brave-Browser\\Application\\brave.exe",
  "Vivaldi\\Application\\vivaldi.exe",
  "Chromium\\Application\\chrome.exe",
  "360ChromeX\\Chrome\\Application\\360ChromeX.exe",
  "360Chrome\\Chrome\\Application\\360chrome.exe",
  "360se6\\Application\\360se.exe",
  "Tencent\\QQBrowser\\QQBrowser.exe",
  "SogouExplorer\\SogouExplorer.exe",
  "2345Explorer\\2345Explorer.exe",
  "liebao\\liebao.exe",
  "Maxthon3\\Bin\\Maxthon.exe",
  "UCBrowser\\Application\\UCBrowser.exe",
  "Quark\\Quark.exe",
  "Yandex\\YandexBrowser\\Application\\browser.exe",
  "Naver\\Naver Whale\\Application\\whale.exe",
  "Arc\\Arc.exe",
]

const WINDOWS_REGISTRY_KEYS = [
  "SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths",
  "SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\App Paths",
]

const DARWIN_BUNDLES = [
  ["Google Chrome", "Google Chrome"],
  ["Google Chrome Canary", "Google Chrome Canary"],
  ["Microsoft Edge", "Microsoft Edge"],
  ["Chromium", "Chromium"],
  ["Brave Browser", "Brave Browser"],
  ["Vivaldi", "Vivaldi"],
  ["Opera", "Opera"],
  ["Yandex", "Yandex"],
  ["Whale", "Whale"],
  ["Arc", "Arc"],
]

const UNIX_EXECUTABLES = [
  "google-chrome-stable",
  "google-chrome",
  "google-chrome-beta",
  "google-chrome-unstable",
  "chromium",
  "chromium-browser",
  "microsoft-edge-stable",
  "microsoft-edge",
  "microsoft-edge-beta",
  "microsoft-edge-dev",
  "brave-browser",
  "brave-browser-stable",
  "brave",
  "vivaldi",
  "vivaldi-stable",
  "opera",
  "yandex-browser",
  "yandex-browser-stable",
]

const UNIX_ABSOLUTE_PATHS = [
  "/usr/bin/google-chrome-stable",
  "/usr/bin/google-chrome",
  "/usr/bin/google-chrome-beta",
  "/usr/bin/google-chrome-unstable",
  "/opt/google/chrome/chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "/snap/bin/chromium",
  "/usr/bin/microsoft-edge-stable",
  "/usr/bin/microsoft-edge",
  "/usr/bin/microsoft-edge-beta",
  "/usr/bin/microsoft-edge-dev",
  "/usr/bin/brave-browser",
  "/usr/bin/brave-browser-stable",
  "/usr/bin/brave",
  "/usr/bin/vivaldi",
  "/usr/bin/vivaldi-stable",
  "/usr/bin/opera",
  "/usr/bin/yandex-browser",
  "/usr/bin/yandex-browser-stable",
  "/var/lib/flatpak/exports/bin/com.google.Chrome",
  "/var/lib/flatpak/exports/bin/com.microsoft.Edge",
  "/var/lib/flatpak/exports/bin/org.chromium.Chromium",
  "/var/lib/flatpak/exports/bin/com.brave.Browser",
  "/var/lib/flatpak/exports/bin/com.vivaldi.Vivaldi",
  "/var/lib/flatpak/exports/bin/com.opera.Opera",
  "/var/lib/flatpak/exports/bin/ru.yandex.Browser",
]

function isExecutableFile(candidatePath) {
  try {
    if (!statSync(candidatePath).isFile()) return false
    accessSync(candidatePath, constants.X_OK)
    return true
  } catch {
    return false
  }
}

let windowsRegistryCache = null

function windowsRegistryPaths() {
  if (windowsRegistryCache) return windowsRegistryCache
  const pathsByName = new Map()
  if (process.platform === "win32") {
    for (const root of ["HKCU", "HKLM"]) {
      for (const key of WINDOWS_REGISTRY_KEYS) {
        try {
          const output = execFileSync("reg", ["query", `${root}\\${key}`, "/s"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] })
          for (const match of output.matchAll(/([A-Za-z0-9._ -]+\.exe)\r?\n\s+\(Default\)\s+REG_SZ\s+(.+)/g)) {
            const executableName = match[1].trim().toLowerCase()
            if (!pathsByName.has(executableName)) pathsByName.set(executableName, match[2].trim())
          }
        } catch {}
      }
    }
  }
  windowsRegistryCache = pathsByName
  return pathsByName
}

function firstAccepted(candidates, accept) {
  for (const candidatePath of candidates) {
    if (candidatePath && accept(candidatePath)) return candidatePath
  }
  return ""
}

function windowsApplicationPaths({ env, homeDirectory }) {
  const roots = [env.LOCALAPPDATA, env.PROGRAMFILES, env["PROGRAMFILES(X86)"], env.ProgramW6432].filter(Boolean)
  const candidates = []
  for (const relativePath of WINDOWS_APP_PATHS) {
    for (const root of roots) candidates.push(join(root, relativePath))
    candidates.push(join(homeDirectory, "AppData", "Local", relativePath))
    candidates.push(join(homeDirectory, "AppData", "Roaming", relativePath))
  }
  return candidates
}

function windowsPathDirectories({ env }) {
  const candidates = []
  for (const directory of String(env.Path || env.PATH || "").split(";").filter(Boolean)) {
    for (const executableName of WINDOWS_BROWSER_NAMES) candidates.push(join(directory, executableName))
  }
  return candidates
}

function darwinApplicationPaths({ homeDirectory }) {
  const candidates = []
  for (const [bundleName, executableName] of DARWIN_BUNDLES) {
    candidates.push(`/Applications/${bundleName}.app/Contents/MacOS/${executableName}`)
    candidates.push(join(homeDirectory, "Applications", `${bundleName}.app`, "Contents", "MacOS", executableName))
  }
  return candidates
}

function linuxApplicationPaths({ env, homeDirectory }) {
  const candidates = [...UNIX_ABSOLUTE_PATHS]
  for (const directory of String(env.PATH || "").split(":").filter(Boolean)) {
    for (const executableName of UNIX_EXECUTABLES) candidates.push(join(directory, executableName))
  }
  candidates.push(join(homeDirectory, ".local", "bin", "google-chrome"))
  return candidates
}

export function findChromiumBrowser({ platform = process.platform, env = process.env, homeDirectory = homedir(), overridePath = "" } = {}) {
  const configuredPath = String(overridePath || "").trim()
  if (configuredPath) return isExecutableFile(configuredPath) ? configuredPath : ""
  if (platform === "win32") {
    const fromApplications = firstAccepted(windowsApplicationPaths({ env, homeDirectory }), isExecutableFile)
    if (fromApplications) return fromApplications
    const registryPaths = windowsRegistryPaths()
    for (const executableName of WINDOWS_BROWSER_NAMES) {
      const registryPath = registryPaths.get(executableName.toLowerCase())
      if (registryPath && isExecutableFile(registryPath)) return registryPath
    }
    return firstAccepted(windowsPathDirectories({ env }), isExecutableFile)
  }
  const candidates = platform === "darwin" ? darwinApplicationPaths({ homeDirectory }) : linuxApplicationPaths({ env, homeDirectory })
  return firstAccepted(candidates, isExecutableFile)
}

export function chromiumLaunchArguments({ port, profile, url }) {
  return [
    `--remote-debugging-port=${port}`,
    "--remote-allow-origins=*",
    `--user-data-dir=${profile}`,
    "--disable-blink-features=AutomationControlled",
    "--exclude-switches=enable-automation",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-features=Translate",
    "--disable-background-networking",
    "--disable-sync",
    "--disable-extensions",
    "--new-window",
    url,
  ]
}

function sleep(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds))
}

async function debuggerWebSocketUrl(port) {
  const response = await fetch(`http://127.0.0.1:${port}/json/version`)
  if (!response.ok) throw new Error(`调试端口返回 ${response.status}`)
  const payload = await response.json()
  const socketUrl = String(payload?.webSocketDebuggerUrl || "")
  if (!socketUrl) throw new Error("调试端口没有返回 websocket 地址")
  return socketUrl
}

async function waitForDebugPort(profile, { timeoutMs, signal } = {}) {
  const portFile = join(profile, "DevToolsActivePort")
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (signal?.aborted) throw new Error("登录已取消")
    if (existsSync(portFile)) {
      try {
        const [portLine = "", socketPath = ""] = readFileSync(portFile, "utf8").split(/\r?\n/)
        const port = Number(portLine)
        if (Number.isInteger(port) && port > 0 && socketPath.trim()) return port
      } catch {}
    }
    await sleep(120)
  }
  throw new Error(`浏览器调试端口 ${Math.round(timeoutMs / 1000)} 秒内没有就绪`)
}

async function closeThroughDevTools(port) {
  let socket
  try {
    socket = new WebSocket(await debuggerWebSocketUrl(port))
    await new Promise((resolve, reject) => {
      socket.addEventListener("open", resolve, { once: true })
      socket.addEventListener("error", () => reject(new Error("CDP 连接失败")), { once: true })
      setTimeout(() => reject(new Error("CDP 连接超时")), 3000)
    })
    socket.send(JSON.stringify({ id: 1, method: "Browser.close" }))
    await sleep(300)
  } catch {
    return false
  } finally {
    try {
      socket?.close()
    } catch {}
  }
  return true
}

function killProcessTree(child, platform) {
  try {
    if (platform === "win32" && child.pid) {
      execFileSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore" })
      return
    }
    child.kill("SIGKILL")
  } catch {}
}

async function removeProfile(profile) {
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      rmSync(profile, { recursive: true, force: true })
      return
    } catch {
      await sleep(250)
    }
  }
}

export async function launchChromiumLoginWindow({
  url,
  executable,
  profilePrefix = "novadesk-login-",
  startupTimeoutMs = 20000,
  platform = process.platform,
  spawnProcess = spawn,
  signal,
} = {}) {
  const profile = mkdtempSync(join(tmpdir(), profilePrefix))
  const child = spawnProcess(executable, chromiumLaunchArguments({ port: 0, profile, url }), {
    stdio: "ignore",
    windowsHide: false,
  })
  let port = 0
  try {
    port = await waitForDebugPort(profile, { timeoutMs: startupTimeoutMs, signal })
  } catch (error) {
    killProcessTree(child, platform)
    await removeProfile(profile)
    throw error
  }
  let stopped = false
  const stop = async () => {
    if (stopped) return
    stopped = true
    const closed = await closeThroughDevTools(port)
    if (!closed) killProcessTree(child, platform)
    await sleep(200)
    await removeProfile(profile)
  }
  return { port, profile, executable, stop }
}

export function openBrowserWindow(url, { platform = process.platform, spawnProcess = spawn } = {}) {
  const launch = (command, argumentsList) => {
    const childProcess = spawnProcess(command, argumentsList, { detached: true, stdio: "ignore" })
    childProcess.on("error", () => {})
    childProcess.unref()
  }
  if (platform === "win32") {
    launch("cmd", ["/c", "start", "", url])
    return true
  }
  if (platform === "darwin") {
    launch("open", [url])
    return true
  }
  launch("xdg-open", [url])
  return true
}

export function desktopApplicationRoots({ platform = process.platform, env = process.env, homeDirectory = homedir() } = {}) {
  if (platform === "win32") {
    return [
      env.APPDATA,
      env.LOCALAPPDATA,
    ].filter(Boolean)
  }
  if (platform === "darwin") {
    return [
      join(homeDirectory, "Library", "Application Support"),
      join(homeDirectory, "Library", "Preferences"),
    ]
  }
  return [
    join(homeDirectory, ".config"),
    join(homeDirectory, ".local", "share"),
  ]
}

export async function waitForCondition(check, { timeoutMs = 300000, intervalMs = 1500, signal } = {}) {
  const deadline = Date.now() + timeoutMs
  let lastReason = ""
  while (Date.now() < deadline) {
    if (signal?.aborted) return { ok: false, reason: "登录已取消" }
    try {
      const outcome = await check()
      if (outcome?.done) return outcome
      lastReason = outcome?.reason || lastReason
    } catch (error) {
      lastReason = String(error?.message || error)
    }
    await sleep(intervalMs)
  }
  return { ok: false, reason: lastReason || "等待登录超时" }
}
