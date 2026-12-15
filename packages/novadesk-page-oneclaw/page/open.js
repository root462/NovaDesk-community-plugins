(async () => {
  await novadesk.ready;
  const language = novadesk.theme?.lang || "en";
  const dark = novadesk.theme?.dark ? "dark" : "light";
  document.getElementById("status").textContent = language.startsWith("zh") ? "正在打开 OneClaw…" : "Opening OneClaw…";
  let service = novadesk.service;
  if (!service) {
    const options = await novadesk.options.get();
    const port = Number(options?.port ?? 3479);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error("Invalid OneClaw page port");
    service = `http://127.0.0.1:${port}/`;
  }
  const target = new URL(service);
  target.searchParams.set("lang", language);
  target.searchParams.set("appearance", dark);
  if (novadesk.theme?.tokens) target.hash = new URLSearchParams(novadesk.theme.tokens).toString();
  location.replace(target.href);
})().catch(error => { document.getElementById("status").textContent = error.message; });
