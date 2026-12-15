(async () => {
  const statusEl = document.getElementById("status");
  const errEl = document.getElementById("err");
  try {
    const theme = await novadesk.ready;
    const opts = (await novadesk.options.get().catch(() => ({}))) || {};
    const rawPort = Number(opts.port);
    const port =
      Number.isInteger(rawPort) && rawPort >= 1 && rawPort <= 65535
        ? rawPort
        : 3489;

    const base = novadesk.service
      ? novadesk.service.replace(/\/+$/, "") + "/"
      : `http://127.0.0.1:${port}/`;

    const url = new URL(base);
    if (theme && typeof theme.dark === "boolean") {
      url.searchParams.set("dark", theme.dark ? "1" : "0");
    }
    if (theme && typeof theme.lang === "string" && theme.lang) {
      url.searchParams.set("lang", theme.lang);
    }

    if (statusEl) statusEl.textContent = "Entering Voight-Kampff terminal…";
    location.replace(url.toString());
  } catch (err) {
    if (statusEl) statusEl.textContent = "Failed to connect to Cyber Dream service.";
    if (errEl) {
      errEl.hidden = false;
      errEl.textContent = String(err && err.message ? err.message : err);
    }
  }
})();
