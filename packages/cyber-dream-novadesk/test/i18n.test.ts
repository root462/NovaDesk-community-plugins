import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, test } from "bun:test";
import { DREAM_SENSITIVITY_PRESETS, resolveSensitivity } from "../src/config.ts";
import { DreamRuntime } from "../src/scheduler.ts";
import { createServiceHandler } from "../src/server.ts";
import { DreamStore } from "../src/store.ts";
import { renderAppHtml } from "../src/ui/appHtml.ts";
import { resolveUiLang } from "../src/ui/i18n.ts";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("sidebar UI i18n", () => {
  test("renders every label from the chosen dictionary", () => {
    const zh = renderAppHtml("zh");
    expect(zh).toContain('<html lang="zh-CN">');
    expect(zh).toContain("梦境日记");
    expect(zh).toContain("立即入梦");
    expect(zh).not.toContain("Dream Journal");

    const en = renderAppHtml("en");
    expect(en).toContain('<html lang="en">');
    expect(en).toContain("Dream Journal");
    expect(en).toContain("Enter REM Sleep");
    expect(en).not.toContain("梦境日记");
    // No stray hard-coded Chinese left in the English build.
    expect(/[\u4e00-\u9fff]/.test(en)).toBe(false);
  });

  test("points the exit links at the configured archive, not a hard-coded host", () => {
    const zh = renderAppHtml("zh", "https://dreams.example.test/");
    // Brand + header entrance, both as sandbox-safe
    // data-external links so the shared click handler can hand them to the OS.
    expect(zh.match(/data-external="https:\/\/dreams\.example\.test"/g)?.length).toBe(2);
    expect(zh).toContain(">主站首页</a>");

    const en = renderAppHtml("en", "https://dreams.example.test");
    expect(en).toContain(">Homepage</a>");
    // No trailing-slash duplication when the endpoint is configured with one.
    expect(en).not.toContain('data-external="https://dreams.example.test/"');
  });

  test("the sensitivity select offers exactly the three presets", () => {
    for (const lang of ["zh", "en"] as const) {
      const html = renderAppHtml(lang);
      const select = html.match(/<select id="cfgSensitivity">([\s\S]*?)<\/select>/)?.[1] ?? "";
      const values = [...select.matchAll(/value="([a-z]+)"/g)].map((m) => m[1]);
      expect(values).toEqual(["sensitive", "standard", "sparse"]);
      // The custom option is added at runtime only when the config matches no preset.
      expect(select).not.toContain('value="custom"');
    }
  });

  test("the sensitivity control stays compact enough for the settings grid", () => {
    for (const lang of ["zh", "en"] as const) {
      const html = renderAppHtml(lang);
      const select = html.match(/<select id="cfgSensitivity">([\s\S]*?)<\/select>/)?.[1] ?? "";
      const labels = [...select.matchAll(/>([^<>]+)</g)]
        .map((m) => m[1]!.trim())
        .filter((text) => text && !text.startsWith("/"));
      expect(labels.length).toBe(3);
      // A native <select> is as wide as its longest option, so the options must
      // stay words — the explanation belongs on the note line below the grid.
      for (const label of labels) {
        expect(label.length).toBeLessThanOrEqual(10);
        expect(label).not.toContain("—");
      }
    }
  });

  test("the settings form carries no explanatory prose under the fields", () => {
    for (const lang of ["zh", "en"] as const) {
      const html = renderAppHtml(lang);
      // The three options read for themselves; a resolved-numbers line and a
      // per-preset explainer were both noise under a form this small.
      expect(html).not.toContain('id="sensitivityDetail"');
      expect(html).not.toContain('id="sensitivityHint"');
      expect(html).not.toContain("class=\"form-note\"");
    }
  });

  test("every preset resolves back to itself, and a hybrid config to custom", () => {
    for (const name of Object.keys(DREAM_SENSITIVITY_PRESETS) as Array<
      keyof typeof DREAM_SENSITIVITY_PRESETS
    >) {
      const preset = DREAM_SENSITIVITY_PRESETS[name];
      expect(resolveSensitivity({ ...preset })).toBe(name);
      // Denser presets must be strictly harder to satisfy on every gate.
      expect(preset.minFragments).toBeGreaterThan(0);
      expect(preset.minSessions).toBeGreaterThan(0);
    }
    const ordered = ["sensitive", "standard", "sparse"] as const;
    for (let i = 1; i < ordered.length; i++) {
      const looser = DREAM_SENSITIVITY_PRESETS[ordered[i - 1]!];
      const tighter = DREAM_SENSITIVITY_PRESETS[ordered[i]!];
      expect(tighter.minFragments).toBeGreaterThan(looser.minFragments);
      expect(tighter.minSessions).toBeGreaterThanOrEqual(looser.minSessions);
      expect(tighter.minSpanMinutes).toBeGreaterThan(looser.minSpanMinutes);
      expect(tighter.idleMinutes).toBeGreaterThanOrEqual(looser.idleMinutes);
    }

    const hybrid = { ...DREAM_SENSITIVITY_PRESETS.standard, minSpanMinutes: 45 };
    expect(resolveSensitivity(hybrid)).toBe("custom");
  });

  test("language resolution: bridge query wins, novadesk settings next", () => {
    expect(resolveUiLang("zh-CN")).toBe("zh");
    expect(resolveUiLang("zh-Hant")).toBe("zh");
    expect(resolveUiLang("en-US")).toBe("en");
    expect(resolveUiLang("en_GB")).toBe("en");

    const dir = makeTempDir("cyber-dream-i18n-");
    fs.writeFileSync(path.join(dir, "settings.json"), JSON.stringify({ lang: "en" }), "utf8");
    // novadesk's own setting is honoured when the bridge only says "system".
    expect(resolveUiLang("system", dir)).toBe("en");
    // The bridge overrides the stored setting when it carries a real locale.
    expect(resolveUiLang("zh-CN", dir)).toBe("zh");
  });

  test("service serves the English build when the bridge passes ?lang=en", async () => {
    const store = new DreamStore(makeTempDir("cyber-dream-i18n-svc-"));
    const runtime = new DreamRuntime(store);
    const handle = createServiceHandler(runtime);

    const en = await handle(new Request("http://127.0.0.1:3489/?lang=en"));
    const enHtml = await en.text();
    expect(en.status).toBe(200);
    expect(enHtml).toContain("Specimen Archive");
    expect(enHtml).not.toContain("梦境标本馆");

    const zh = await handle(new Request("http://127.0.0.1:3489/?lang=zh-CN"));
    expect(await zh.text()).toContain("梦境标本馆");
  });
});
