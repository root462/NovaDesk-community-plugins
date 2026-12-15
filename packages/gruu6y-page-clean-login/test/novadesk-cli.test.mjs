import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { novadeskCli, resolveNovaDeskCli } from "../lib/novadesk-cli.mjs";
import { novadeskCli as nativeNovaDeskCli } from "../lib/native-signin.mjs";

const neverExists = () => false;

test("native-signin re-exports the shared novadeskCli resolver", () => {
  expect(nativeNovaDeskCli).toBe(novadeskCli);
});

test("explicit NOVADESK_CLI path wins and is trimmed", () => {
  expect(
    resolveNovaDeskCli(
      { NOVADESK_CLI: "  /opt/custom/novadesk  ", PATH: "/usr/bin" },
      { platform: "linux", existsSync: () => true },
    ),
  ).toBe("/opt/custom/novadesk");
});

test("boolean NOVADESK_CLI flags and blank values are ignored and fall through to probing", () => {
  for (const raw of ["", "   ", "1", "0", "true", "false", "TRUE", "False", " 1 ", "  true  "]) {
    const resolved = resolveNovaDeskCli(
      { NOVADESK_CLI: raw, PATH: "/custom/bin" },
      {
        platform: "linux",
        homedir: () => "/home/alice",
        existsSync: (p) => p === "/custom/bin/novadesk",
      },
    );
    expect(resolved).toBe("/custom/bin/novadesk");
  }

  // Even when nothing exists on disk, boolean flags must never be returned as the binary.
  for (const raw of ["1", "0", "true", "false"]) {
    expect(resolveNovaDeskCli({ NOVADESK_CLI: raw }, { platform: "linux", homedir: () => "/home/alice", existsSync: neverExists })).toBe("novadesk");
    expect(resolveNovaDeskCli({ NOVADESK_CLI: raw }, { platform: "win32", existsSync: neverExists })).toBe("novadesk.exe");
  }
});

test("PATH entries are searched in order before OS-specific fallbacks", () => {
  const probed = [];
  const resolved = resolveNovaDeskCli(
    { PATH: "/first/bin:/second/bin" },
    {
      platform: "darwin",
      homedir: () => "/Users/alice",
      existsSync: (p) => {
        probed.push(p);
        return p === "/second/bin/novadesk" || p === "/Applications/novadesk.app/Contents/MacOS/novadesk";
      },
    },
  );
  expect(resolved).toBe("/second/bin/novadesk");
  expect(probed).toEqual(["/first/bin/novadesk", "/second/bin/novadesk"]);
});

test("injected pathEntries overrides env.PATH", () => {
  const resolved = resolveNovaDeskCli(
    { PATH: "/ignored/bin" },
    {
      platform: "linux",
      homedir: () => "/home/alice",
      pathEntries: ["/injected/bin"],
      existsSync: (p) => p === "/injected/bin/novadesk",
    },
  );
  expect(resolved).toBe("/injected/bin/novadesk");
});

test("macOS probes /Applications, ~/Applications, then ~/.local/bin in order", () => {
  const order = [];
  expect(
    resolveNovaDeskCli(
      { NOVADESK_CLI: "1" },
      {
        platform: "darwin",
        homedir: () => "/Users/alice",
        existsSync: (p) => {
          order.push(p);
          return false;
        },
      },
    ),
  ).toBe("novadesk");
  expect(order).toEqual([
    "/Applications/novadesk.app/Contents/MacOS/novadesk",
    "/Users/alice/Applications/novadesk.app/Contents/MacOS/novadesk",
    "/Users/alice/.local/bin/novadesk",
  ]);

  expect(
    resolveNovaDeskCli(
      {},
      {
        platform: "darwin",
        homedir: () => "/Users/alice",
        existsSync: (p) =>
          p === "/Applications/novadesk.app/Contents/MacOS/novadesk" ||
          p === "/Users/alice/Applications/novadesk.app/Contents/MacOS/novadesk",
      },
    ),
  ).toBe("/Applications/novadesk.app/Contents/MacOS/novadesk");

  expect(
    resolveNovaDeskCli(
      {},
      {
        platform: "darwin",
        homedir: () => "/Users/alice",
        existsSync: (p) => p === "/Users/alice/Applications/novadesk.app/Contents/MacOS/novadesk",
      },
    ),
  ).toBe("/Users/alice/Applications/novadesk.app/Contents/MacOS/novadesk");

  expect(
    resolveNovaDeskCli(
      {},
      {
        platform: "darwin",
        homedir: () => "/Users/alice",
        existsSync: (p) => p === "/Users/alice/.local/bin/novadesk",
      },
    ),
  ).toBe("/Users/alice/.local/bin/novadesk");
});

test("Windows prefers novadesk.com over novadesk.exe in PATH and %LOCALAPPDATA%\\Programs\\novadesk", () => {
  const localAppData = "C:\\Users\\Alice\\AppData\\Local";
  const probed = [];
  const resolved = resolveNovaDeskCli(
    {
      NOVADESK_CLI: "1",
      Path: '"C:\\Tools\\Bin";C:\\Empty',
      LocalAppData: localAppData,
    },
    {
      platform: "win32",
      existsSync: (p) => {
        probed.push(p);
        return false;
      },
    },
  );
  expect(resolved).toBe("novadesk.exe");
  expect(probed).toEqual([
    "C:\\Tools\\Bin\\novadesk.com",
    "C:\\Tools\\Bin\\novadesk.exe",
    "C:\\Empty\\novadesk.com",
    "C:\\Empty\\novadesk.exe",
    "C:\\Users\\Alice\\AppData\\Local\\Programs\\novadesk\\novadesk.com",
    "C:\\Users\\Alice\\AppData\\Local\\Programs\\novadesk\\novadesk.exe",
  ]);

  // When both novadesk.com and novadesk.exe exist in %LOCALAPPDATA%\Programs\novadesk, novadesk.com wins.
  expect(
    resolveNovaDeskCli(
      { LOCALAPPDATA: localAppData },
      {
        platform: "win32",
        existsSync: (p) =>
          p === "C:\\Users\\Alice\\AppData\\Local\\Programs\\novadesk\\novadesk.com" ||
          p === "C:\\Users\\Alice\\AppData\\Local\\Programs\\novadesk\\novadesk.exe",
      },
    ),
  ).toBe("C:\\Users\\Alice\\AppData\\Local\\Programs\\novadesk\\novadesk.com");

  // When only novadesk.exe exists, novadesk.exe is returned.
  expect(
    resolveNovaDeskCli(
      { LOCALAPPDATA: localAppData },
      {
        platform: "win32",
        existsSync: (p) => p === "C:\\Users\\Alice\\AppData\\Local\\Programs\\novadesk\\novadesk.exe",
      },
    ),
  ).toBe("C:\\Users\\Alice\\AppData\\Local\\Programs\\novadesk\\novadesk.exe");

  // PATH entry novadesk.com wins over novadesk.exe in the same directory.
  expect(
    resolveNovaDeskCli(
      { PATH: "C:\\Custom\\NovaDesk" },
      {
        platform: "win32",
        existsSync: (p) =>
          p === "C:\\Custom\\NovaDesk\\novadesk.com" || p === "C:\\Custom\\NovaDesk\\novadesk.exe",
      },
    ),
  ).toBe("C:\\Custom\\NovaDesk\\novadesk.com");
});

test("Linux probes ~/.local/bin/novadesk before /usr/local/bin/novadesk", () => {
  const probed = [];
  expect(
    resolveNovaDeskCli(
      {},
      {
        platform: "linux",
        homedir: () => "/home/alice",
        existsSync: (p) => {
          probed.push(p);
          return false;
        },
      },
    ),
  ).toBe("novadesk");
  expect(probed).toEqual(["/home/alice/.local/bin/novadesk", "/usr/local/bin/novadesk"]);

  expect(
    resolveNovaDeskCli(
      { HOME: "/home/bob" },
      {
        platform: "linux",
        existsSync: (p) => p === "/home/bob/.local/bin/novadesk" || p === "/usr/local/bin/novadesk",
      },
    ),
  ).toBe("/home/bob/.local/bin/novadesk");

  expect(
    resolveNovaDeskCli(
      { HOME: "/home/bob" },
      {
        platform: "linux",
        existsSync: (p) => p === "/usr/local/bin/novadesk",
      },
    ),
  ).toBe("/usr/local/bin/novadesk");
});

test("probe errors on individual candidates are ignored while continuing fallback search", () => {
  const resolved = resolveNovaDeskCli(
    { PATH: "/restricted:/ok" },
    {
      platform: "linux",
      homedir: () => "/home/alice",
      existsSync: (p) => {
        if (p.startsWith("/restricted")) throw Object.assign(new Error("EACCES"), { code: "EACCES" });
        return p === "/ok/novadesk";
      },
    },
  );
  expect(resolved).toBe("/ok/novadesk");
});

test("real filesystem probing ignores directories named like the binary and picks the real file", () => {
  const root = mkdtempSync(join(tmpdir(), "cl-novadesk-cli-"));
  try {
    const dirWithFolder = join(root, "first");
    const dirWithFile = join(root, "second");
    const binaryName = process.platform === "win32" ? "novadesk.com" : "novadesk";
    mkdirSync(join(dirWithFolder, binaryName), { recursive: true });
    mkdirSync(dirWithFile, { recursive: true });
    const realFile = join(dirWithFile, binaryName);
    writeFileSync(realFile, "");

    const delimiter = process.platform === "win32" ? ";" : ":";
    const resolved = novadeskCli({
      NOVADESK_CLI: "1",
      PATH: `${dirWithFolder}${delimiter}${dirWithFile}`,
    });
    expect(resolved).toBe(realFile);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
