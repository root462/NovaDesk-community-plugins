// Unit tests for scripts/build-slim-artifact.mjs: Windows/Linux raw zip fast
// path, darwin .app bundle detection, non-macOS safety refusal, --skip-codesign
// escape hatch, and the macOS unpack -> codesign -> verify -> repack pipeline.
import { afterEach, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  buildSlimArtifact,
  detectDarwinAppBundle,
  parseArgs,
  parseZipEntries,
} from "../scripts/build-slim-artifact.mjs";

const tempDirs = [];

function makeTempDir(prefix = "cl-slim-test-") {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

// Minimal CRC-32 (IEEE 802.3) + stored-entry ZIP writer for self-contained
// test fixtures without any external zip tool dependency.
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeZip(files) {
  const chunks = [];
  const central = [];
  let offset = 0;
  for (const [nameStr, rawBody, opts = {}] of files) {
    const name = Buffer.from(nameStr, "utf8");
    const body = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(rawBody, "utf8");
    const crc = crc32(body);
    const versionMadeBy = opts.versionMadeBy ?? 0x031e; // Unix
    const extAttrs = (opts.extAttrs ?? (nameStr.endsWith("/") ? 0o040755 << 16 : 0o100644 << 16)) >>> 0;

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(0, 8); // store
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0x0021, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(body.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    chunks.push(local, name, body);

    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(versionMadeBy, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(0x0800, 8);
    cd.writeUInt16LE(0, 10);
    cd.writeUInt16LE(0, 12);
    cd.writeUInt16LE(0x0021, 14);
    cd.writeUInt32LE(crc, 16);
    cd.writeUInt32LE(body.length, 20);
    cd.writeUInt32LE(body.length, 24);
    cd.writeUInt16LE(name.length, 28);
    cd.writeUInt32LE(extAttrs, 38);
    cd.writeUInt32LE(offset, 42);
    central.push(cd, name);

    offset += 30 + name.length + body.length;
  }
  const cdBuf = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  chunks.push(cdBuf, eocd);
  return Buffer.concat(chunks);
}

function readStoredZipMap(zipBuf) {
  const entries = parseZipEntries(zipBuf);
  const out = new Map();
  for (const e of entries) {
    const lo = e.localOffset;
    const lNameLen = zipBuf.readUInt16LE(lo + 26);
    const lExtraLen = zipBuf.readUInt16LE(lo + 28);
    const dataStart = lo + 30 + lNameLen + lExtraLen;
    out.set(e.nameStr, zipBuf.subarray(dataStart, dataStart + e.compSize));
  }
  return out;
}

function walkFiles(rootDir, rel = "") {
  const out = [];
  for (const entry of readdirSync(join(rootDir, rel), { withFileTypes: true })) {
    const nextRel = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      out.push(...walkFiles(rootDir, nextRel));
    } else {
      out.push([nextRel, readFileSync(join(rootDir, nextRel))]);
    }
  }
  return out;
}

test("parseArgs parses standard flags and treats --skip-codesign as a boolean flag", () => {
  const parsed = parseArgs([
    "--in",
    "in.zip",
    "--skip-codesign",
    "positional",
    "--out",
    "out.zip",
    "--fonts-prefix",
    "Camoufox.app/Contents/Resources/fonts/",
    "--keep",
    "TwemojiMozilla.ttf",
  ]);
  expect(parsed.in).toBe("in.zip");
  expect(parsed.out).toBe("out.zip");
  expect(parsed["fonts-prefix"]).toBe("Camoufox.app/Contents/Resources/fonts/");
  expect(parsed.keep).toBe("TwemojiMozilla.ttf");
  expect(parsed["skip-codesign"]).toBe(true);
  expect(parsed._).toEqual(["positional"]);
});

test("detectDarwinAppBundle detects top-level .app bundles and ignores Windows/Linux zips", () => {
  expect(
    detectDarwinAppBundle([
      { nameStr: "Camoufox.app/Contents/MacOS/camoufox" },
      { nameStr: "Camoufox.app/Contents/Resources/fonts/TwemojiMozilla.ttf" },
    ]),
  ).toBe("Camoufox.app");
  expect(
    detectDarwinAppBundle([
      { nameStr: "camoufox.exe" },
      { nameStr: "fonts/TwemojiMozilla.ttf" },
    ]),
  ).toBeNull();
  expect(
    detectDarwinAppBundle([
      { nameStr: "camoufox-bin" },
      { nameStr: "fonts/TwemojiMozilla.ttf" },
    ]),
  ).toBeNull();
});

test("Windows/Linux slim build stays on the raw zip fast path without spawning tools", () => {
  const dir = makeTempDir();
  const inputPath = join(dir, "win-upstream.zip");
  const outputPath = join(dir, "win-slim.zip");
  writeFileSync(
    inputPath,
    makeZip([
      ["fonts/ExtraFont.ttf", "extra-font-bytes"],
      ["fonts/TwemojiMozilla.ttf", "sentinel-font-bytes"],
      ["camoufox.exe", "pe-binary"],
      ["fonts/", ""],
    ]),
  );

  const logs = [];
  const { report, sha256 } = buildSlimArtifact({
    inputPath,
    outputPath,
    fontsPrefix: "fonts/",
    keepLeaf: "TwemojiMozilla.ttf",
    platform: "win32",
    exec: () => {
      throw new Error("Windows/Linux build must never spawn external commands");
    },
    log: (m) => logs.push(m),
  });

  const outBuf = readFileSync(outputPath);
  expect(createHash("sha256").update(outBuf).digest("hex")).toBe(sha256);
  const outMap = readStoredZipMap(outBuf);
  expect([...outMap.keys()]).toEqual(["camoufox.exe", "fonts/", "fonts/TwemojiMozilla.ttf"]);
  expect(outMap.get("fonts/TwemojiMozilla.ttf").toString("utf8")).toBe("sentinel-font-bytes");
  expect(outMap.has("fonts/ExtraFont.ttf")).toBe(false);
  expect(report.kept_entries).toBe(3);
  expect(report.dropped_entries).toBe(1);
  expect("codesigned" in report).toBe(false);
  expect(existsSync(`${outputPath}.inventory.json`)).toBe(true);
  expect(logs.length).toBe(1);
});

test("darwin .app bundle fails clearly on non-macOS host unless --skip-codesign is passed", () => {
  const dir = makeTempDir();
  const inputPath = join(dir, "mac-upstream.zip");
  const outputPath = join(dir, "mac-slim.zip");
  writeFileSync(
    inputPath,
    makeZip([
      ["Camoufox.app/Contents/MacOS/camoufox", "mach-o"],
      ["Camoufox.app/Contents/_CodeSignature/CodeResources", "stale-signature"],
      ["Camoufox.app/Contents/Resources/fonts/TwemojiMozilla.ttf", "sentinel"],
      ["Camoufox.app/Contents/Resources/fonts/NotoExtra.ttf", "extra"],
    ]),
  );

  expect(() =>
    buildSlimArtifact({
      inputPath,
      outputPath,
      fontsPrefix: "Camoufox.app/Contents/Resources/fonts/",
      keepLeaf: "TwemojiMozilla.ttf",
      platform: "linux",
    }),
  ).toThrow(/codesign.*--skip-codesign/i);

  // Must not leave a broken unsigned archive behind on refusal.
  expect(existsSync(outputPath)).toBe(false);
  expect(existsSync(`${outputPath}.inventory.json`)).toBe(false);

  // With explicit --skip-codesign, it warns and marks the report honestly.
  const warnings = [];
  const { report } = buildSlimArtifact({
    inputPath,
    outputPath,
    fontsPrefix: "Camoufox.app/Contents/Resources/fonts/",
    keepLeaf: "TwemojiMozilla.ttf",
    platform: "linux",
    skipCodesign: true,
    log: () => {},
    warn: (m) => warnings.push(m),
  });
  expect(warnings.some((w) => w.includes("--skip-codesign"))).toBe(true);
  expect(existsSync(outputPath)).toBe(true);
  expect(report.app_bundle).toBe("Camoufox.app");
  expect(report.codesigned).toBe(false);
  expect(report.codesign_skipped).toBe(true);
  expect(report.dropped_entries).toBe(1);
});

test("darwin .app bundle unpacks stripped archive, ad-hoc re-signs, verifies, repacks, and cleans tmpdir", () => {
  const dir = makeTempDir();
  const tmpBase = makeTempDir("cl-slim-tmpbase-");
  const inputPath = join(dir, "mac-upstream.zip");
  const outputPath = join(dir, "mac-slim.zip");
  writeFileSync(
    inputPath,
    makeZip([
      ["Camoufox.app/Contents/MacOS/camoufox", "mach-o-binary", { extAttrs: 0o100755 << 16 }],
      ["Camoufox.app/Contents/_CodeSignature/CodeResources", "stale-pre-strip-signature"],
      ["Camoufox.app/Contents/Resources/fonts/TwemojiMozilla.ttf", "sentinel-font"],
      ["Camoufox.app/Contents/Resources/fonts/ExtraA.ttf", "drop-a"],
      ["Camoufox.app/Contents/Resources/fonts/ExtraB.ttf", "drop-b"],
    ]),
  );

  const calls = [];
  const fakeExec = (cmd, args, opts = {}) => {
    calls.push({ cmd, args, cwd: opts.cwd ?? null });
    if (cmd === "unzip") {
      const zipPath = args[1];
      const destDir = args[3];
      const map = readStoredZipMap(readFileSync(zipPath));
      // Stripped fonts must already be gone before unpacking!
      expect(map.has("Camoufox.app/Contents/Resources/fonts/ExtraA.ttf")).toBe(false);
      expect(map.has("Camoufox.app/Contents/Resources/fonts/ExtraB.ttf")).toBe(false);
      expect(map.has("Camoufox.app/Contents/Resources/fonts/TwemojiMozilla.ttf")).toBe(true);
      for (const [nameStr, bytes] of map.entries()) {
        if (nameStr.endsWith("/")) {
          mkdirSync(join(destDir, nameStr), { recursive: true });
        } else {
          const full = join(destDir, ...nameStr.split("/"));
          mkdirSync(dirname(full), { recursive: true });
          writeFileSync(full, bytes);
        }
      }
      return { status: 0, stdout: "", stderr: "" };
    }
    if (cmd === "codesign" && args[0] === "--force") {
      expect(args.slice(0, 4)).toEqual(["--force", "--deep", "--sign", "-"]);
      const appPath = args[4];
      const sigFile = join(appPath, "Contents", "_CodeSignature", "CodeResources");
      writeFileSync(sigFile, "fresh-adhoc-codesign-resources", "utf8");
      return { status: 0, stdout: "", stderr: "" };
    }
    if (cmd === "codesign" && args[0] === "--verify") {
      expect(args.slice(0, 3)).toEqual(["--verify", "--deep", "--strict"]);
      const appPath = args[3];
      const sig = readFileSync(join(appPath, "Contents", "_CodeSignature", "CodeResources"), "utf8");
      expect(sig).toBe("fresh-adhoc-codesign-resources");
      return { status: 0, stdout: "", stderr: "" };
    }
    if (cmd === "zip") {
      expect(args.slice(0, 3)).toEqual(["-r", "-y", "-q"]);
      const outZipPath = args[3];
      const targets = args.slice(4);
      expect(targets).toEqual(["Camoufox.app"]);
      const files = walkFiles(opts.cwd);
      writeFileSync(outZipPath, makeZip(files));
      return { status: 0, stdout: "", stderr: "" };
    }
    throw new Error(`unexpected command: ${cmd} ${args.join(" ")}`);
  };

  const { report, sha256 } = buildSlimArtifact({
    inputPath,
    outputPath,
    fontsPrefix: "Camoufox.app/Contents/Resources/fonts/",
    keepLeaf: "TwemojiMozilla.ttf",
    platform: "darwin",
    exec: fakeExec,
    tmpBase,
    log: () => {},
  });

  // Exact pipeline order: unzip -> codesign --force --deep --sign - -> codesign --verify -> zip -r -y -q
  expect(calls.map((c) => `${c.cmd} ${c.args[0]}`)).toEqual([
    "unzip -q",
    "codesign --force",
    "codesign --verify",
    "zip -r",
  ]);

  // Output zip reflects the fresh re-signed CodeResources and keeps only the sentinel font.
  const outBuf = readFileSync(outputPath);
  expect(createHash("sha256").update(outBuf).digest("hex")).toBe(sha256);
  const outMap = readStoredZipMap(outBuf);
  expect(outMap.get("Camoufox.app/Contents/_CodeSignature/CodeResources").toString("utf8")).toBe(
    "fresh-adhoc-codesign-resources",
  );
  expect(outMap.has("Camoufox.app/Contents/Resources/fonts/TwemojiMozilla.ttf")).toBe(true);
  expect(outMap.has("Camoufox.app/Contents/Resources/fonts/ExtraA.ttf")).toBe(false);
  expect(outMap.has("Camoufox.app/Contents/Resources/fonts/ExtraB.ttf")).toBe(false);

  expect(report.app_bundle).toBe("Camoufox.app");
  expect(report.codesigned).toBe(true);
  expect(report.dropped_entries).toBe(2);
  expect(report.kept_entries).toBe(outMap.size);

  // Temporary work directory was cleaned up completely.
  expect(readdirSync(tmpBase)).toEqual([]);
});

test("darwin codesign failure aborts cleanly without writing output or leaking tmpdir", () => {
  const dir = makeTempDir();
  const tmpBase = makeTempDir("cl-slim-fail-tmp-");
  const inputPath = join(dir, "mac-upstream.zip");
  const outputPath = join(dir, "mac-slim.zip");
  writeFileSync(
    inputPath,
    makeZip([
      ["Camoufox.app/Contents/MacOS/camoufox", "mach-o"],
      ["Camoufox.app/Contents/Resources/fonts/TwemojiMozilla.ttf", "sentinel"],
      ["Camoufox.app/Contents/Resources/fonts/Extra.ttf", "extra"],
    ]),
  );

  expect(() =>
    buildSlimArtifact({
      inputPath,
      outputPath,
      fontsPrefix: "Camoufox.app/Contents/Resources/fonts/",
      keepLeaf: "TwemojiMozilla.ttf",
      platform: "darwin",
      tmpBase,
      exec: (cmd, args) => {
        if (cmd === "unzip") {
          const destDir = args[3];
          mkdirSync(join(destDir, "Camoufox.app"), { recursive: true });
          return { status: 0, stdout: "", stderr: "" };
        }
        if (cmd === "codesign") {
          throw new Error("codesign exited with code 1: invalid bundle");
        }
        throw new Error(`unexpected ${cmd}`);
      },
    }),
  ).toThrow(/codesign exited with code 1/);

  expect(existsSync(outputPath)).toBe(false);
  expect(readdirSync(tmpBase)).toEqual([]);
});

test("CLI invocation builds Windows slim zip and respects --skip-codesign for darwin zips", () => {
  const dir = makeTempDir();
  const scriptPath = join(import.meta.dir, "..", "scripts", "build-slim-artifact.mjs");

  const winIn = join(dir, "win.zip");
  const winOut = join(dir, "win-slim.zip");
  writeFileSync(
    winIn,
    makeZip([
      ["camoufox.exe", "exe"],
      ["fonts/TwemojiMozilla.ttf", "keep"],
      ["fonts/Drop.ttf", "drop"],
    ]),
  );
  const winRes = spawnSync(
    process.execPath,
    [scriptPath, "--in", winIn, "--out", winOut, "--fonts-prefix", "fonts/", "--keep", "TwemojiMozilla.ttf"],
    { encoding: "utf8", timeout: 15_000 },
  );
  expect(winRes.status).toBe(0);
  expect(existsSync(winOut)).toBe(true);

  if (process.platform !== "darwin") {
    const macIn = join(dir, "mac.zip");
    const macOut = join(dir, "mac-slim.zip");
    writeFileSync(
      macIn,
      makeZip([
        ["Camoufox.app/Contents/MacOS/camoufox", "mach-o"],
        ["Camoufox.app/Contents/Resources/fonts/TwemojiMozilla.ttf", "keep"],
        ["Camoufox.app/Contents/Resources/fonts/Drop.ttf", "drop"],
      ]),
    );
    const refused = spawnSync(
      process.execPath,
      [
        scriptPath,
        "--in",
        macIn,
        "--out",
        macOut,
        "--fonts-prefix",
        "Camoufox.app/Contents/Resources/fonts/",
        "--keep",
        "TwemojiMozilla.ttf",
      ],
      { encoding: "utf8", timeout: 15_000 },
    );
    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain("--skip-codesign");
    expect(existsSync(macOut)).toBe(false);

    const skipped = spawnSync(
      process.execPath,
      [
        scriptPath,
        "--in",
        macIn,
        "--out",
        macOut,
        "--fonts-prefix",
        "Camoufox.app/Contents/Resources/fonts/",
        "--keep",
        "TwemojiMozilla.ttf",
        "--skip-codesign",
      ],
      { encoding: "utf8", timeout: 15_000 },
    );
    expect(skipped.status).toBe(0);
    expect(existsSync(macOut)).toBe(true);
  }
});
