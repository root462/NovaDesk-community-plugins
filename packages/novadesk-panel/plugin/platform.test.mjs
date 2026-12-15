// Unit tests for the pure platform policy. They must pass on any host: every
// function takes the platform name explicitly, so no real filesystem or OS
// lookup happens here.

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  ASSETS,
  appBundleOf,
  dataDir,
  installerCandidates,
  targetFor,
  versionBinary,
} from "./platform.js";

const pluginDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(pluginDir, "..");

test("supported platforms map to the right asset and payload", () => {
  const cases = [
    ["win32", "x64", "windows", ASSETS.windowsZip, "novadesk-panel.exe"],
    ["darwin", "x64", "macos", ASSETS.macosZip, "NovaDesk Panel"],
    ["darwin", "arm64", "macos", ASSETS.macosZip, "NovaDesk Panel"],
    ["linux", "x64", "linux", ASSETS.linuxAmd64, "novadesk-panel"],
    ["linux", "arm64", "linux", ASSETS.linuxArm64, "novadesk-panel"],
  ];
  for (const [platform, arch, os, asset, binaryName] of cases) {
    const target = targetFor(platform, arch);
    assert.ok(target, `${platform}/${arch} must be supported`);
    assert.equal(target.os, os);
    assert.equal(target.asset, asset);
    assert.equal(target.binaryName, binaryName);
    assert.ok(Object.isFrozen(target), "targets must be immutable");
  }
});

test("unsupported platforms return null", () => {
  for (const [platform, arch] of [
    ["win32", "ia32"],
    ["win32", "arm64"],
    ["darwin", "arm"],
    ["linux", "ppc64"],
    ["freebsd", "x64"],
  ]) {
    assert.equal(
      targetFor(platform, arch),
      null,
      `${platform}/${arch} must be unsupported`,
    );
  }
});

test("data directories follow the per-OS convention", () => {
  assert.equal(
    dataDir("win32", { APPDATA: "C:\\Users\\u\\AppData\\Roaming" }, "C:\\Users\\u"),
    "C:\\Users\\u\\AppData\\Roaming\\NovaDeskPanel",
  );
  assert.equal(
    dataDir("win32", {}, "C:\\Users\\u"),
    "C:\\Users\\u\\AppData\\Roaming\\NovaDeskPanel",
  );
  assert.equal(
    dataDir("darwin", {}, "/Users/u"),
    "/Users/u/Library/Application Support/NovaDeskPanel",
  );
  assert.equal(
    dataDir("linux", { XDG_CONFIG_HOME: "/home/u/.config-alt" }, "/home/u"),
    "/home/u/.config-alt/NovaDeskPanel",
  );
  assert.equal(
    dataDir("linux", {}, "/home/u"),
    "/home/u/.config/NovaDeskPanel",
  );
  // A relative XDG_CONFIG_HOME is not a valid base; fall back to ~/.config.
  assert.equal(
    dataDir("linux", { XDG_CONFIG_HOME: "relative/config" }, "/home/u"),
    "/home/u/.config/NovaDeskPanel",
  );
  assert.throws(
    () => dataDir("linux", {}, ""),
    (error) => error && error.code === "no-config-dir",
  );
});

test("installer candidates follow each platform's install layouts", () => {
  assert.deepEqual(
    installerCandidates(
      "win32",
      { LOCALAPPDATA: "C:\\Users\\u\\AppData\\Local" },
      "C:\\Users\\u",
    ),
    [
      "C:\\Users\\u\\AppData\\Local\\Programs\\NovaDesk Panel\\NovaDesk Panel.exe",
      "C:\\Users\\u\\AppData\\Local\\Programs\\NovaDesk-Panel\\NovaDesk-Panel.exe",
      "C:\\Users\\u\\AppData\\Local\\Programs\\NovaDeskPanel\\NovaDeskPanel.exe",
      "C:\\Users\\u\\AppData\\Local\\Programs\\novadesk-panel\\novadesk-panel.exe",
    ],
  );
  assert.deepEqual(installerCandidates("darwin", {}, "/Users/u"), [
    "/Applications/NovaDesk Panel.app/Contents/MacOS/NovaDesk Panel",
    "/Users/u/Applications/NovaDesk Panel.app/Contents/MacOS/NovaDesk Panel",
  ]);
  assert.deepEqual(installerCandidates("linux", {}, "/home/u"), [
    "/home/u/.local/novadesk-panel.app/novadesk-panel",
    "/home/u/.local/bin/novadesk-panel",
    "/opt/novadesk-panel/novadesk-panel",
    "/usr/local/bin/novadesk-panel",
    "/usr/bin/novadesk-panel",
  ]);
  // Absolute system locations do not depend on a home directory.
  assert.deepEqual(installerCandidates("linux", {}, ""), [
    "/opt/novadesk-panel/novadesk-panel",
    "/usr/local/bin/novadesk-panel",
    "/usr/bin/novadesk-panel",
  ]);
  assert.deepEqual(installerCandidates("darwin", {}, ""), [
    "/Applications/NovaDesk Panel.app/Contents/MacOS/NovaDesk Panel",
  ]);
});

test("versionBinary resolves the payload of a downloaded version", () => {
  assert.equal(
    versionBinary("C:\\Users\\u\\AppData\\Roaming\\NovaDeskPanel\\bin", "0.2.0", "win32"),
    "C:\\Users\\u\\AppData\\Roaming\\NovaDeskPanel\\bin\\0.2.0\\novadesk-panel.exe",
  );
  assert.equal(
    versionBinary("/Users/u/Library/Application Support/NovaDeskPanel/bin", "0.2.0", "darwin"),
    "/Users/u/Library/Application Support/NovaDeskPanel/bin/0.2.0/NovaDesk Panel.app/Contents/MacOS/NovaDesk Panel",
  );
  assert.equal(
    versionBinary("/home/u/.config/NovaDeskPanel/bin", "0.2.0", "linux"),
    "/home/u/.config/NovaDeskPanel/bin/0.2.0/novadesk-panel",
  );
});

test("appBundleOf derives the .app bundle", () => {
  assert.equal(
    appBundleOf("/Applications/NovaDesk Panel.app/Contents/MacOS/NovaDesk Panel"),
    "/Applications/NovaDesk Panel.app",
  );
  assert.equal(
    appBundleOf("/Applications/NovaDesk Panel.app"),
    "/Applications/NovaDesk Panel.app",
  );
  assert.equal(
    appBundleOf("/Applications/NovaDesk Panel.app/"),
    "/Applications/NovaDesk Panel.app",
  );
  assert.equal(appBundleOf("/usr/bin/novadesk-panel"), "");
  assert.equal(appBundleOf("C:\\Tools\\panel.exe"), "");
  assert.equal(appBundleOf(""), "");
});

// Drift guard: the plugin and the release workflow must agree on asset names.
// `publish-public.yml` removes `.github/public-workflows` from the public
// snapshot, so the workflow lives in one of two places.
test("release workflow produces every asset the plugin selects", () => {
  const workflowPath = [
    path.join(repoRoot, ".github", "public-workflows", "release.yml"),
    path.join(repoRoot, ".github", "workflows", "release.yml"),
  ].find((candidate) => existsSync(candidate));
  assert.ok(workflowPath, "release workflow not found");
  const workflow = readFileSync(workflowPath, "utf8");

  for (const name of [
    ASSETS.windowsZip,
    ASSETS.macosDmg,
    ASSETS.macosZip,
    ASSETS.linuxAmd64,
    ASSETS.linuxArm64,
    ASSETS.installSh,
    ASSETS.sums,
  ]) {
    assert.ok(
      workflow.includes(name),
      `release workflow does not mention ${name}`,
    );
  }
  assert.ok(workflow.includes("novadesk-panel_"), "release workflow must copy the .deb files");
  assert.ok(workflow.includes("_amd64.deb"), "release workflow must publish the amd64 .deb");
  assert.ok(workflow.includes("_arm64.deb"), "release workflow must publish the arm64 .deb");

  assert.ok(
    workflow.includes("darwin/universal"),
    "release workflow must build darwin/universal",
  );
  assert.ok(
    workflow.includes("linux/amd64,linux/arm64"),
    "release workflow must build both Linux architectures",
  );
});
