import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  isolatedProfileDir,
  openIsolatedOAuthBrowser,
} from "../src/browser.mjs";

function tempConfig() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "croli-bridge-browser-"));
}

test("isolated OAuth profiles live under NovaDesk's config and are unique", () => {
  const novadeskConfigDir = tempConfig();
  const first = isolatedProfileDir({ novadeskConfigDir });
  const second = isolatedProfileDir({ novadeskConfigDir });

  assert.match(first, /croli-oauth-profiles/);
  assert.equal(path.dirname(path.dirname(first)), novadeskConfigDir);
  assert.notEqual(first, second);
});

test("opens the authorization URL in a separate Chrome profile", () => {
  const novadeskConfigDir = tempConfig();
  const calls = [];
  const child = {
    on() {},
    unref() {},
  };
  const result = openIsolatedOAuthBrowser("https://clerk.croli.net/oauth/authorize?x=1", {
    platform: "darwin",
    novadeskConfigDir,
    exists: (file) => file.includes("Google Chrome.app"),
    spawn: (command, args, options) => {
      calls.push({ command, args, options });
      return child;
    },
  });

  assert.equal(result.opened, true);
  assert.equal(calls.length, 1);
  assert.match(calls[0].command, /Google Chrome\.app/);
  assert.ok(calls[0].args.some((arg) => arg === `--user-data-dir=${result.profile}`));
  assert.ok(calls[0].args.includes("--new-window"));
  assert.ok(calls[0].args.includes("https://clerk.croli.net/oauth/authorize?x=1"));
  assert.equal(calls[0].options.detached, true);
  assert.equal(fs.statSync(result.profile).isDirectory(), true);
});

test("falls back without opening when no Chrome is installed", () => {
  const novadeskConfigDir = tempConfig();
  const result = openIsolatedOAuthBrowser("https://clerk.croli.net/oauth/authorize", {
    platform: "darwin",
    novadeskConfigDir,
    exists: () => false,
    spawn: () => {
      throw new Error("must not spawn");
    },
  });

  assert.equal(result.opened, false);
  assert.equal(result.reason, "chrome-not-found");
});
