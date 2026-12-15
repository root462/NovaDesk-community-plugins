// The guide page. Its frame is sandboxed to scripts and its policy is
// connect-src 'none', so it cannot fetch the loopback service. It can load
// a script from its own folder, though, and the service publishes the port
// it actually bound (plus a heartbeat) as page/runtime.js. That file is
// served by NovaDesk, not by the service, so this works inside the sandbox
// and never mistakes another program on the preferred port for this one.
//
// The runtime file is written after the service listens and refreshed every
// few seconds. If the service is still starting, or the file is stale
// because an old process died, the page keeps checking and then offers a
// retry instead of navigating to a dead or foreign address.
(async () => {
  const DEFAULT_PORT = 3487;
  const NAVIGATE_AFTER_MS = 3000;
  const RUNTIME_WAIT_MS = 20_000;
  const RUNTIME_FRESH_MS = 30_000;
  const RUNTIME_POLL_MS = 500;
  const SERVICE_PROBE_ATTEMPTS = 4;
  const SERVICE_PROBE_POLL_MS = 400;

  let theme = "";
  let tokens = null;
  let configuredPort = DEFAULT_PORT;

  function parsePort(value) {
    const number = Number(value);
    return Number.isInteger(number) && number > 0 && number < 65536 ? number : null;
  }

  function timeout(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms, null));
  }

  function said(text) {
    const element = document.getElementById("said");
    if (element) element.textContent = text;
  }

  function showRetry(text) {
    said(text);
    if (document.getElementById("boot-retry")) return;
    const button = document.createElement("button");
    button.id = "boot-retry";
    button.type = "button";
    button.textContent = "重试";
    button.addEventListener("click", () => {
      button.remove();
      connect();
    });
    document.querySelector(".box")?.append(button);
  }

  function loadRuntime() {
    return new Promise((resolve) => {
      const script = document.createElement("script");
      script.src = new URL("runtime.js", location.href).href + `?t=${Date.now()}`;
      script.onload = () => {
        const runtime = window.__PROMPT_HUB_RUNTIME__;
        script.remove();
        resolve(runtime && typeof runtime === "object" ? runtime : null);
      };
      script.onerror = () => {
        script.remove();
        resolve(null);
      };
      document.head.append(script);
    });
  }

  function freshPort(runtime) {
    const candidate = Number(runtime?.port);
    const aliveAt = Date.parse(runtime?.aliveAt || "");
    if (
      Number.isInteger(candidate) &&
      candidate > 0 &&
      candidate < 65536 &&
      Number.isFinite(aliveAt) &&
      Date.now() - aliveAt <= RUNTIME_FRESH_MS
    ) {
      return candidate;
    }
    return null;
  }

  async function waitForRuntime() {
    const deadline = Date.now() + RUNTIME_WAIT_MS;
    while (Date.now() < deadline) {
      const port = freshPort(await loadRuntime());
      if (port) return port;
      await timeout(RUNTIME_POLL_MS);
    }
    return null;
  }

  function queryString() {
    const query = new URLSearchParams();
    if (theme) query.set("theme", theme);
    if (tokens) {
      const slim = {};
      for (const [key, value] of Object.entries(tokens)) {
        const text = String(value ?? "").trim();
        if (text) slim[key] = text;
      }
      if (Object.keys(slim).length) query.set("tokens", JSON.stringify(slim));
    }
    return query.size ? `?${query.toString()}` : "";
  }

  function serviceBaseUrl() {
    const match = location.href.match(/^(.*\/_novadesk\/plugin\/[^/?#]+\/)/);
    return match ? `${match[1]}_novadesk/service/` : null;
  }

  function probeService(serviceBase) {
    return new Promise((resolve) => {
      try {
        delete window.PromptSearch;
      } catch {
        window.PromptSearch = undefined;
      }
      const script = document.createElement("script");
      const timer = setTimeout(() => {
        script.remove();
        resolve(false);
      }, 1500);
      script.src = `${serviceBase}search.cjs?t=${Date.now()}`;
      script.onload = () => {
        clearTimeout(timer);
        script.remove();
        resolve(Boolean(window.PromptSearch));
      };
      script.onerror = () => {
        clearTimeout(timer);
        script.remove();
        resolve(false);
      };
      document.head.append(script);
    });
  }

  async function waitForService(serviceBase) {
    for (let attempt = 0; attempt < SERVICE_PROBE_ATTEMPTS; attempt += 1) {
      if (await probeService(serviceBase)) return true;
      if (attempt + 1 < SERVICE_PROBE_ATTEMPTS) {
        await timeout(SERVICE_PROBE_POLL_MS);
      }
    }
    return false;
  }

  function directTarget(runtimePort) {
    return `http://127.0.0.1:${runtimePort}/${queryString()}`;
  }

  async function resolveDestination() {
    const qs = queryString();
    if (window.novadesk) {
      const serviceBase = serviceBaseUrl();
      if (serviceBase && (await waitForService(serviceBase))) {
        return `${serviceBase}${qs}`;
      }
      // Older NovaDesk builds (such as 0.1.4424) do not serve _novadesk/service/,
      // and writing runtime.js inside the plugin folder triggers pathsStamp
      // restarts. Fall back to the configured local service port directly.
      const port = freshPort(await loadRuntime()) || configuredPort;
      return directTarget(port);
    }
    const port = await waitForRuntime();
    return port ? directTarget(port) : null;
  }

  async function connect() {
    said("正在连接本地提示词服务…");
    const dest = await resolveDestination();
    if (!dest) {
      showRetry("本地提示词服务没有就绪。启动 NovaDesk 或稍后重试。");
      return;
    }
    // If the navigation is refused, this document stays alive; offer a
    // retry rather than leaving a blank frame.
    setTimeout(() => {
      showRetry("无法打开本地页面，请重试。");
    }, 5000);
    location.replace(dest);
  }

  try {
    const ready = await Promise.race([window.novadesk?.ready ?? null, timeout(NAVIGATE_AFTER_MS)]);
    if (ready) {
      if (typeof ready.dark === "boolean") theme = ready.dark ? "dark" : "light";
      if (ready.tokens && typeof ready.tokens === "object") tokens = ready.tokens;
      const optionPort = parsePort(ready.options?.port ?? ready.port);
      if (optionPort) configuredPort = optionPort;
    }
  } catch {
    // No bridge, or it did not answer: go on with the defaults.
  }

  await connect();
})();
