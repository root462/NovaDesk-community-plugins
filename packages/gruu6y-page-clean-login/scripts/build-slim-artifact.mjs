#!/usr/bin/env node
// Build a "slim" Camoufox archive from an upstream release zip by stripping the
// bundled font bundle while preserving the single stock sentinel font file.
//
// Upstream archives carry a per-OS fonts/ bundle (Windows zip: top-level
// fonts/, ~860 MB uncompressed; macOS zip:
// Camoufox.app/Contents/Resources/fonts/, ~2.1 GB uncompressed) that Camoufox
// activates only when spoofing a *foreign* OS. For a native identity these
// fonts are dead weight, so the plugin ships slim archives that keep exactly
// the stock sentinel font (`twemojimozilla.ttf` on Windows — upstream ships it
// under a randomized leaf name such as TwemojiMozilla.ttf — required by
// font-hijacker.patch's IsStockBundledFontFile check) and drop everything
// else.
//
// Windows and Linux builds use a byte-deterministic raw zip stream: compressed
// payloads are copied verbatim (no recompression), entry order is
// lexicographic, DOS timestamps are pinned to 1980-01-01, and no extra fields
// or ZIP64 records are emitted.
//
// macOS builds (`Camoufox.app/...`) invalidate `_CodeSignature/CodeResources`
// when bundled font files are stripped (`codesign --verify --deep --strict`
// fails). Therefore, when a darwin `.app` bundle is detected, the script
// unpacks the stripped archive to a tmpdir on macOS, ad-hoc re-signs it via
// `codesign --force --deep --sign - <Camoufox.app>`, strictly verifies it via
// `codesign --verify --deep --strict`, repacks preserving symlinks and Unix
// modes, and normalizes the zip headers. Running a darwin `.app` build on a
// non-macOS host fails clearly unless `--skip-codesign` is explicitly passed so
// broken unsigned macOS bundles are never silently shipped.
//
// Usage:
//   node scripts/build-slim-artifact.mjs --in <upstream.zip> --out <slim.zip> \
//     --fonts-prefix <zip path prefix> --keep <fonts/leaf> [--report <file>] \
//     [--skip-codesign]
//
// `--fonts-prefix` for macOS is "Camoufox.app/Contents/Resources/fonts/"; for
// Windows it is "fonts/". `--keep` is the randomized stock-font leaf name.

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const BOOLEAN_FLAGS = new Set(["skip-codesign"]);

export function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const key = a.slice(2);
      if (BOOLEAN_FLAGS.has(key)) {
        args[key] = true;
        continue;
      }
      const next = argv[i + 1];
      if (next === undefined || next.startsWith("--")) {
        args[key] = true;
      } else {
        args[key] = next;
        i += 1;
      }
    } else {
      args._.push(a);
    }
  }
  return args;
}

function fail(msg) {
  console.error(`build-slim-artifact: ${msg}`);
  process.exit(1);
}

export function parseZipEntries(buf, label = "archive") {
  if (buf.length < 22 || buf.readUInt32LE(0) !== 0x04034b50) {
    throw new Error(`${label} is not a zip archive`);
  }

  // --- locate EOCD (end of central directory) ---
  let eocdOffset = -1;
  for (let i = buf.length - 22; i >= 0 && i >= buf.length - 22 - 65536; i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) throw new Error("EOCD record not found");
  const cdCount = buf.readUInt16LE(eocdOffset + 10);
  const cdSize = buf.readUInt32LE(eocdOffset + 12);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);
  if (cdOffset + cdSize > buf.length) throw new Error("central directory out of bounds");

  // --- parse central directory ---
  const entries = [];
  let p = cdOffset;
  for (let i = 0; i < cdCount; i += 1) {
    if (buf.readUInt32LE(p) !== 0x02014b50) {
      throw new Error(`bad central directory signature at entry ${i}`);
    }
    const flags = buf.readUInt16LE(p + 8);
    const method = buf.readUInt16LE(p + 10);
    const crc = buf.readUInt32LE(p + 16);
    const compSize = buf.readUInt32LE(p + 20);
    const uncompSize = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const extAttrs = buf.readUInt32LE(p + 38);
    const localOffset = buf.readUInt32LE(p + 42);
    const versionMadeBy = buf.readUInt16LE(p + 4);
    const name = buf.subarray(p + 46, p + 46 + nameLen);
    const nameStr = name.toString(flags & 0x800 ? "utf8" : "latin1");
    entries.push({
      name,
      nameStr,
      flags,
      method,
      crc,
      compSize,
      uncompSize,
      extAttrs,
      localOffset,
      versionMadeBy,
    });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

export function selectEntries(entries, fontsPrefix, keepLeaf) {
  const keepPath = fontsPrefix + keepLeaf;
  const kept = [];
  const dropped = [];
  for (const e of entries) {
    if (e.nameStr.startsWith(fontsPrefix) && e.nameStr !== fontsPrefix && e.nameStr !== keepPath) {
      dropped.push(e);
    } else {
      kept.push(e);
    }
  }
  kept.sort((a, b) => Buffer.compare(a.name, b.name));
  return { kept, dropped, keepPath };
}

// Detect a macOS application bundle root (e.g. "Camoufox.app") inside a zip
// archive so darwin builds can be unpacked and ad-hoc re-signed after font
// stripping. Windows and Linux zips have no top-level `.app/` directory.
export function detectDarwinAppBundle(entries) {
  for (const e of entries) {
    const match = /^([^/]+\.app)\//.exec(e.nameStr);
    if (match) return match[1];
  }
  return null;
}

export function emitDeterministicZip(buf, entries) {
  // --- emit the slim zip: raw payload copies + rewritten headers ---
  const DOS_DATE = 0x0021; // 1980-01-01
  const DOS_TIME = 0x0000;
  const chunks = [];
  const central = [];
  let offset = 0;

  for (const e of entries) {
    // Read the local header of the source entry to find its payload.
    const lo = e.localOffset;
    if (buf.readUInt32LE(lo) !== 0x04034b50) {
      throw new Error(`bad local header for ${e.nameStr}`);
    }
    const lNameLen = buf.readUInt16LE(lo + 26);
    const lExtraLen = buf.readUInt16LE(lo + 28);
    const dataStart = lo + 30 + lNameLen + lExtraLen;
    const payload = buf.subarray(dataStart, dataStart + e.compSize);
    if (payload.length !== e.compSize) {
      throw new Error(`truncated payload for ${e.nameStr}`);
    }

    // Normalize flags: keep the UTF-8 bit only if already set; drop data-
    // descriptor / encryption bits (upstream never sets them anyway).
    const flags = e.flags & 0x0800;

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(flags, 6);
    local.writeUInt16LE(e.method, 8);
    local.writeUInt16LE(DOS_TIME, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(e.crc, 14);
    local.writeUInt32LE(e.compSize, 18);
    local.writeUInt32LE(e.uncompSize, 22);
    local.writeUInt16LE(e.name.length, 26);
    local.writeUInt16LE(0, 28); // no extra

    chunks.push(local, e.name, payload);

    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    // version made by: keep the source's host-OS byte (upper byte) so the
    // external attributes' meaning is preserved (0=DOS/fat, 3=Unix).
    cd.writeUInt16LE(e.versionMadeBy, 4);
    cd.writeUInt16LE(20, 6); // version needed
    cd.writeUInt16LE(flags, 8);
    cd.writeUInt16LE(e.method, 10);
    cd.writeUInt16LE(DOS_TIME, 12);
    cd.writeUInt16LE(DOS_DATE, 14);
    cd.writeUInt32LE(e.crc, 16);
    cd.writeUInt32LE(e.compSize, 20);
    cd.writeUInt32LE(e.uncompSize, 24);
    cd.writeUInt16LE(e.name.length, 28);
    // extra/comment/disk/int-attr lengths all zero
    cd.writeUInt32LE(e.extAttrs, 38); // host-specific attrs incl. Unix mode bits
    cd.writeUInt32LE(offset, 42);
    central.push(cd, e.name);

    offset += 30 + e.name.length + e.compSize;
  }

  const cdBuf = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  chunks.push(cdBuf, eocd);

  return Buffer.concat(chunks);
}

function defaultExec(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: options.cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (result.error) {
    throw new Error(`${command} failed to spawn: ${result.error.message}`);
  }
  if (result.status !== 0) {
    const detail = (result.stderr || result.stdout || "").trim();
    throw new Error(
      `${command} ${args.join(" ")} exited with code ${result.status}${detail ? `: ${detail}` : ""}`,
    );
  }
  return result;
}

// Unpack a stripped darwin zip to a tmpdir, ad-hoc re-sign its `.app` bundle so
// `_CodeSignature/CodeResources` reflects the stripped font tree, verify the
// signature strictly, repack preserving symlinks/modes, and normalize headers.
export function resignDarwinAppZip(
  strippedZipBuf,
  { appBundle, exec = defaultExec, tmpBase = tmpdir() } = {},
) {
  const workDir = mkdtempSync(join(tmpBase, "cl-slim-codesign-"));
  try {
    const strippedZipPath = join(workDir, "stripped.zip");
    const unpackedDir = join(workDir, "unpacked");
    const signedZipPath = join(workDir, "signed.zip");
    mkdirSync(unpackedDir, { recursive: true });
    writeFileSync(strippedZipPath, strippedZipBuf);

    // Unpack only the already-stripped archive (preserving symlinks and Unix
    // permissions) so the dropped ~2.1 GB of fonts never touch disk.
    exec("unzip", ["-q", strippedZipPath, "-d", unpackedDir]);

    const appPath = join(unpackedDir, appBundle);
    if (!existsSync(appPath)) {
      throw new Error(`expected unpacked macOS bundle at ${appPath}`);
    }

    exec("codesign", ["--force", "--deep", "--sign", "-", appPath]);
    exec("codesign", ["--verify", "--deep", "--strict", appPath]);

    const topEntries = readdirSync(unpackedDir).sort();
    if (topEntries.length === 0) {
      throw new Error(`unpacked directory ${unpackedDir} is empty after codesign`);
    }
    exec("zip", ["-r", "-y", "-q", signedZipPath, ...topEntries], { cwd: unpackedDir });

    const signedBuf = readFileSync(signedZipPath);
    const signedEntries = parseZipEntries(signedBuf, signedZipPath);
    signedEntries.sort((a, b) => Buffer.compare(a.name, b.name));
    const outBuf = emitDeterministicZip(signedBuf, signedEntries);
    return { outBuf, entries: signedEntries };
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

export function buildSlimArtifact({
  inputPath,
  outputPath,
  fontsPrefix,
  keepLeaf,
  reportPath,
  skipCodesign = false,
  platform = process.platform,
  exec = defaultExec,
  tmpBase = tmpdir(),
  log = console.log,
  warn = console.warn,
} = {}) {
  if (!inputPath || !outputPath || !fontsPrefix || !keepLeaf) {
    throw new Error("required: --in --out --fonts-prefix --keep [--report] [--skip-codesign]");
  }

  const buf = readFileSync(inputPath);
  const entries = parseZipEntries(buf, inputPath);
  const { kept, dropped, keepPath } = selectEntries(entries, fontsPrefix, keepLeaf);
  const strippedBuf = emitDeterministicZip(buf, kept);

  const appBundle = detectDarwinAppBundle(entries);
  let out = strippedBuf;
  let finalEntries = kept;
  let codesigned = null;
  let codesignSkipped = false;

  if (appBundle) {
    if (skipCodesign) {
      codesigned = false;
      codesignSkipped = true;
      warn(
        `build-slim-artifact: WARNING: --skip-codesign set for ${appBundle}; _CodeSignature/CodeResources will NOT be re-signed after font stripping.`,
      );
    } else if (platform !== "darwin") {
      throw new Error(
        `cannot re-sign macOS bundle "${appBundle}" on ${platform}: stripping fonts invalidates _CodeSignature/CodeResources and breaks \`codesign --verify --deep --strict\`. Run this script on macOS (darwin), or pass --skip-codesign only if you intentionally want an un-resigned archive.`,
      );
    } else {
      const signed = resignDarwinAppZip(strippedBuf, { appBundle, exec, tmpBase });
      out = signed.outBuf;
      finalEntries = signed.entries;
      codesigned = true;
    }
  }

  writeFileSync(outputPath, out);

  const sha256 = createHash("sha256").update(out).digest("hex");
  // Report filename may contain path separators only via --report.
  const report = {
    input: basename(inputPath),
    input_bytes: statSync(inputPath).size,
    output: basename(outputPath),
    output_bytes: out.length,
    output_sha256: sha256,
    fonts_prefix: fontsPrefix,
    kept_entries: finalEntries.length,
    dropped_entries: dropped.length,
    kept_font_entry: keepPath,
    ...(appBundle
      ? {
          app_bundle: appBundle,
          codesigned,
          ...(codesignSkipped ? { codesign_skipped: true } : {}),
        }
      : {}),
    entry_names: finalEntries.map((e) => e.nameStr),
  };
  writeFileSync(reportPath ?? `${outputPath}.inventory.json`, JSON.stringify(report, null, 2));
  const signNote = appBundle ? (codesigned ? "; codesigned (ad-hoc)" : "; codesign skipped") : "";
  log(
    `slim: ${finalEntries.length} kept / ${dropped.length} dropped; ${out.length} bytes; sha256 ${sha256}${signNote}`,
  );
  return { report, sha256, outBytes: out.length };
}

function sameModulePath(a, b) {
  const norm = (p) => {
    let resolved;
    try {
      resolved = realpathSync(p);
    } catch {
      resolved = resolve(p);
    }
    return process.platform === "win32" ? resolved.toLowerCase() : resolved;
  };
  return norm(a) === norm(b);
}

// Works when invoked by both `node` and `bun` (node has no import.meta.main).
const isDirectRun =
  Boolean(process.argv[1]) && sameModulePath(resolve(process.argv[1]), fileURLToPath(import.meta.url));

if (isDirectRun) {
  try {
    const args = parseArgs(process.argv.slice(2));
    buildSlimArtifact({
      inputPath: args.in,
      outputPath: args.out,
      fontsPrefix: args["fonts-prefix"],
      keepLeaf: args.keep,
      reportPath: args.report,
      skipCodesign: Boolean(args["skip-codesign"]),
    });
  } catch (error) {
    fail(error?.message ?? String(error));
  }
}
