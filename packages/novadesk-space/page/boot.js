"use strict";

// The plugin frame has connect-src 'none'. Its only network path is navigation
// to the host's service, exactly as in NovaDesk's official page-chat example.
(async () => {
  const DEFAULT_PORT = 3489;
  let port = DEFAULT_PORT;
  let service = "";

  try {
    await window.novadesk?.ready;
  } catch {
    // Navigation can still use the defaults; an unreachable service is reported below.
  }

  try {
    const options = await window.novadesk?.options?.get?.();
    const candidate = Number(options?.port);
    if (Number.isInteger(candidate) && candidate > 0 && candidate <= 65535) port = candidate;
  } catch {
    // Older hosts or missing options use the manifest's default port.
  }

  try {
    const candidate = window.novadesk?.service;
    if (typeof candidate === "string" && candidate) {
      const url = new URL(candidate, location.href);
      if (url.protocol === "http:" || url.protocol === "https:") {
        if (!url.pathname.endsWith("/")) url.pathname += "/";
        url.hash = "";
        service = url.href;
      }
    }
  } catch {
    // Desktop and older NovaDesk versions use direct loopback.
  }

  const status = document.getElementById("bootStatus");

  function showFailure(message) {
    if (!status || document.getElementById("bootRetry")) return;
    status.textContent = message;
    status.style.color = "#b3261e";
    const retry = document.createElement("button");
    retry.id = "bootRetry";
    retry.type = "button";
    retry.textContent = "Retry";
    retry.addEventListener("click", () => location.reload());
    status.appendChild(document.createElement("br"));
    status.appendChild(retry);
  }

  function isLoopback(hostname) {
    const value = String(hostname || "").toLowerCase().replace(/^\[|\]$/g, "");
    return value === "" || value === "localhost" || value.endsWith(".localhost") || value === "::1" || /^127\./.test(value);
  }

  if (!service && !isLoopback(location.hostname)) {
    showFailure("This NovaDesk version did not provide a web service address. Open ChatGPT Space in the desktop app or upgrade NovaDesk.");
    return;
  }

  const target = service || `http://127.0.0.1:${port}/`;
  setTimeout(() => {
    showFailure(`Could not open the Space UI service${service ? " through NovaDesk" : ` at 127.0.0.1:${port}`}. Check that the plugin is running, then retry.`);
  }, 5000);
  location.replace(target);
})();
