(async () => {
  const defaultPort = 46187;
  const bridge = window.novadesk;
  let theme;
  let options;
  if (bridge) {
    try {
      [theme, options] = await Promise.race([
        Promise.all([bridge.ready, bridge.options.get()]),
        new Promise((resolve) => setTimeout(() => resolve([]), 3_000)),
      ]);
    } catch {
      // Use the host's default port and the browser's appearance.
    }
  }
  const value = Number(options?.port);
  const port = Number.isInteger(value) && value > 0 && value < 65536 ? value : defaultPort;
  const url = new URL(`http://127.0.0.1:${port}/antigravity-quota/`);
  url.searchParams.set('lang', theme?.lang || navigator.language);
  if (typeof theme?.dark === 'boolean') url.searchParams.set('theme', theme.dark ? 'dark' : 'light');
  location.replace(url.href);
})();
