import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { defaultDataDir, defaultDownloadsDir } from "../lib/paths.mjs";

test("数据目录遵循 NovaDesk 的 XDG / ~/.config 约定", () => {
  assert.equal(
    defaultDataDir({ NOVADESK_PROMPT_HUB_DATA: "/tmp/custom" }, "linux", "/home/user"),
    path.resolve("/tmp/custom"),
  );
  assert.equal(
    defaultDataDir({ XDG_CONFIG_HOME: "/xdg" }, "linux", "/home/user"),
    path.join("/xdg", "novadesk-prompt-hub"),
  );
  assert.equal(
    defaultDataDir({ HOME: "/home/user" }, "linux", "/ignored"),
    path.join("/home/user", ".config", "novadesk-prompt-hub"),
  );
  assert.equal(
    defaultDataDir({ HOME: "/home/user" }, "win32", "C:\\Users\\user"),
    path.join("/home/user", ".config", "novadesk-prompt-hub"),
  );
  assert.equal(
    defaultDataDir({}, "darwin", "/Users/user"),
    path.join("/Users/user", "Library", "Application Support", "novadesk-prompt-hub"),
  );
});

test("备份目录默认在用户 Downloads，可覆盖", () => {
  assert.equal(
    defaultDownloadsDir({ NOVADESK_PROMPT_HUB_DOWNLOADS: "/tmp/downloads" }, "/home/user"),
    path.resolve("/tmp/downloads"),
  );
  assert.equal(defaultDownloadsDir({ HOME: "/home/user" }, "/ignored"), path.join("/home/user", "Downloads"));
  assert.equal(defaultDownloadsDir({}, "/home/user"), path.join("/home/user", "Downloads"));
});
