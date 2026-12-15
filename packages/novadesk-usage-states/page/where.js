// Where the frame goes, and the words to say while it is on its way: pure,
// so the tests can load this file alone.
globalThis.UsageStatesBoot = (function () {
  const DEFAULT_PORT = 3462; // package.json's novadesk.page.service.port
  // the window's colours its theme carries (ui/model.js has the same list)
  const TOKENS = ["bg", "card", "fg", "fg-2", "muted", "faint", "line", "accent", "accent-soft", "accent-fg", "green", "red", "amber", "font", "code"];
  const WORDS = {
    zh: { title: "用量状态", say: "正在打开…", hint: "一直在等？插件的端口可能被占用了：在插件的选项里换一个。" },
    en: { title: "Usage states", say: "Opening…", hint: "Still waiting? The plugin's port may be taken: change it in the plugin's options." },
  };

  // inTime: what promise settles to, or null after ms
  const inTime = (promise, ms) => Promise.race([
    Promise.resolve(promise).then((v) => v ?? null, () => null),
    new Promise((done) => setTimeout(() => done(null), ms)),
  ]);
  // address: an http(s) one, resolved against the page's own; null when it
  // isn't one. (An empty address would resolve to the page itself.)
  const address = (given, base) => {
    if (typeof given !== "string" || given.trim() === "") return null;
    try {
      const url = new URL(given, base);
      return /^https?:$/.test(url.protocol) ? url.href : null;
    } catch { return null; }
  };

  // where(novadesk, href, language) is { url, words }: the service's address
  // with the window's language and theme — and the colours its theme is
  // made of, which novadesk computes from the accent its reader chose — and
  // the words in that language.
  async function where(novadesk, href, language = "") {
    let lang = "", dark = null, service = "", tokens = null;
    let port = DEFAULT_PORT;
    if (novadesk) {
      const theme = await inTime(novadesk.ready, 2500);
      if (theme) {
        lang = String(theme.lang || "");
        dark = typeof theme.dark === "boolean" ? theme.dark : null;
        tokens = theme.tokens && typeof theme.tokens === "object" ? theme.tokens : null;
      }
      const n = Number((await inTime(novadesk.options?.get?.(), 1000))?.port);
      if (Number.isInteger(n) && n > 0 && n < 65536) port = n;
      service = address(novadesk.service, href) ?? "";
    }
    const zh = /^zh/i.test(lang || language || "");
    const url = new URL(service || `http://127.0.0.1:${port}/`);
    url.searchParams.set("lang", zh ? "zh" : "en");
    if (dark !== null) url.searchParams.set("theme", dark ? "dark" : "light");
    for (const name of TOKENS) {
      const value = tokens?.[name];
      if (typeof value === "string" && value.trim() !== "" && value.length <= 400) url.searchParams.set(name, value);
    }
    return { url: url.href, words: zh ? WORDS.zh : WORDS.en };
  }

  return { DEFAULT_PORT, TOKENS, where };
})();
