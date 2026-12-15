// A query on index.html is not inherited by its relative resources.
// Load the same-origin assets under the document's build-specific URLs.
(async () => {
  const build = new URL(location.href).searchParams.get("wb-build") || `startup-${Date.now()}`;
  const asset = name => `${name}?wb-build=${encodeURIComponent(build)}`;
  function load(src) {
    return new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = src;
      script.onload = resolve;
      script.onerror = () => reject(new Error(`Could not load ${src}`));
      document.head.append(script);
    });
  }
  for (const name of ["board.css", "style.css", "usage.css"]) {
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = asset(name);
    document.head.append(link);
  }
  // The backend may not have published data.js on a cold start.
  try { await load(`data.js?t=${Date.now()}`); } catch {}
  for (const name of ["board.js", "usage.js", "requests.js", "app.js"]) await load(asset(name));
})().catch(error => console.error("[workbuddy-plus]", error));
