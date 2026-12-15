// Shared harness for the impit native-binding healing tests: a minimal ustar
// writer, a fake npm-registry server, and helpers that build a broken install
// tree (impit present, its optional native binding missing) exactly like the
// upgrade/reinstall state behind issue #134. Everything operates inside
// tmpdirs; nothing touches the real plugin data.
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { gzipSync } from "node:zlib";

export function tarOctal(value, length) {
  const s = value.toString(8).padStart(length - 1, "0") + "\0";
  return Buffer.from(s, "ascii");
}

export function tarEntry(name, body) {
  const header = Buffer.alloc(512);
  header.write(name, 0, 100, "utf8");
  header.write("0000644\0", 100, 8);
  header.write("0000000\0", 108, 8);
  header.write("0000000\0", 116, 8);
  tarOctal(body.length, 12).copy(header, 124);
  tarOctal(Math.floor(Date.now() / 1000), 12).copy(header, 136);
  header.write("        ", 148, 8); // checksum placeholder: eight spaces
  header[156] = "0".charCodeAt(0);
  header.write("ustar", 257, 5);
  let sum = 0;
  for (const byte of header) sum += byte;
  Buffer.from(sum.toString(8).padStart(6, "0") + "\0 ", "ascii").copy(header, 148);
  const pad = Buffer.alloc((512 - (body.length % 512)) % 512);
  return Buffer.concat([header, body, pad]);
}

// npm tarballs are gzipped ustar archives whose entries live under `package/`.
export function makeTarball(files) {
  const chunks = Object.entries(files).map(([name, body]) =>
    tarEntry(`package/${name}`, Buffer.isBuffer(body) ? body : Buffer.from(body, "utf8")),
  );
  return gzipSync(Buffer.concat([...chunks, Buffer.alloc(1024)]));
}

// Serves `<base>/<pkg>/<version>` metadata and the tarball it points at.
// `tamper` returns different bytes for the tarball while keeping the metadata
// integrity fixed, simulating a corrupted or malicious download.
export function serveBinding(registry, { pkg, version = "0.14.9", binaryName, binary = Buffer.from("native-bytes"), tamper = false, dropBinary = false, tarballBase = null, extraFiles = {} }) {
  const files = {
    "package.json": JSON.stringify({ name: pkg, version, main: binaryName }),
    "README.md": "# binding",
    ...extraFiles,
  };
  if (!dropBinary) files[binaryName] = binary;
  const tarball = makeTarball(files);
  const integrity = `sha512-${createHash("sha512").update(tarball).digest("base64")}`;
  const server = Bun.serve({
    port: 0,
    fetch(req) {
      const url = new URL(req.url);
      if (url.pathname === `/${pkg}/${version}`) {
        return Response.json({
          name: pkg,
          version,
          dist: { tarball: `${tarballBase ?? `http://localhost:${server.port}`}/${pkg}/-/${pkg}-${version}.tgz`, integrity },
        });
      }
      if (url.pathname.endsWith(".tgz")) {
        const body = tamper ? Buffer.concat([tarball, Buffer.from("tampered")]) : tarball;
        return new Response(body, { headers: { "content-type": "application/octet-stream" } });
      }
      return new Response("not found", { status: 404 });
    },
  });
  registry.servers.push(server);
  return { base: `http://localhost:${server.port}`, tarball, integrity };
}

export function makeHarness() {
  const registry = { servers: [], workdirs: [] };
  return {
    registry,
    makeWorkdir(prefix = "cl-impit-heal-") {
      const dir = mkdtempSync(join(tmpdir(), prefix));
      registry.workdirs.push(dir);
      return dir;
    },
    serveBinding: (opts) => serveBinding(registry, opts),
    cleanup() {
      for (const server of registry.servers) server.stop(true);
      for (const dir of registry.workdirs) rmSync(dir, { recursive: true, force: true });
    },
  };
}

const requireFromHarness = createRequire(import.meta.url);

// Resolve the installed impit package via Node module resolution instead of a
// hardcoded `<repo>/node_modules/impit` path so tests pass inside git worktrees
// that share a parent `node_modules`.
export function resolveImpitSource(preferred) {
  if (preferred && existsSync(preferred)) return preferred;
  return dirname(requireFromHarness.resolve("impit/package.json"));
}

// A dependency tree shaped like a real install: <root>/lib/healer.mjs is the
// entry file ensureImpitNativeBinding resolves from, <root>/node_modules/impit
// is the (binding-less) impit package resolved via module lookup.
export function makeBrokenTree(harness, impitSource, { withPackageJson = true } = {}) {
  const root = harness.makeWorkdir();
  mkdirSync(join(root, "lib"), { recursive: true });
  writeFileSync(join(root, "lib", "healer.mjs"), "export {};\n");
  const impitRoot = join(root, "node_modules", "impit");
  cpSync(resolveImpitSource(impitSource), impitRoot, { recursive: true });
  if (!withPackageJson) rmSync(join(impitRoot, "package.json"));
  return { root, entryFile: join(root, "lib", "healer.mjs"), impitRoot };
}
