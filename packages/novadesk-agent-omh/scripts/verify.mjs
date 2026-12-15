// End-to-end check with the real novadesk CLI, in a sandbox of its own: add the
// plugin, pick a model on the OH-MY-HERMES row, read the Hermes config the way
// omh reads it, then take novadesk out and check the config is back. Neither the
// local novadesk, ~/.hermes nor ~/.omh is touched.
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { delimiter, dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const isWindows = process.platform === "win32"
const novadesk = process.env.NOVADESK_BIN || Bun.which("novadesk") || "novadesk"
const addr = `127.0.0.1:${3490 + Math.floor(Math.random() * 8)}`
let failed = 0
let total = 0

function check(name, passed, detail = "") {
  total++
  if (!passed) failed++
  console.log(`${passed ? "ok  " : "FAIL"} ${name}${passed || !detail ? "" : `\n     ${detail}`}`)
}

function makeSandbox() {
  const dir = mkdtempSync(join(tmpdir(), "novadesk-omh-verify-"))
  mkdirSync(join(dir, "bin"), { recursive: true })
  mkdirSync(join(dir, ".config", "novadesk"), { recursive: true })
  mkdirSync(join(dir, ".cache"), { recursive: true })
  writeFileSync(
    join(dir, ".config", "novadesk", "providers.json"),
    JSON.stringify({ providers: [{ id: "test", name: "Test", chat: "http://127.0.0.1:9/v1", key: "dummy", models: ["m1", "m2"] }] }),
  )
  writeFileSync(join(dir, "bin", isWindows ? "omh.cmd" : "omh"), isWindows ? "@exit /b 0\r\n" : "#!/bin/sh\nexit 0\n")
  if (!isWindows) chmodSync(join(dir, "bin", "omh"), 0o755)
  return dir
}

function envFor(dir) {
  return {
    ...process.env,
    HOME: dir,
    USERPROFILE: dir,
    LOCALAPPDATA: join(dir, "AppData", "Local"),
    XDG_CONFIG_HOME: join(dir, ".config"),
    XDG_CACHE_HOME: join(dir, ".cache"),
    NOVADESK_ADDR: addr,
    PATH: join(dir, "bin") + delimiter + (process.env.PATH ?? ""),
  }
}

function run(args, dir) {
  const result = Bun.spawnSync({
    cmd: [novadesk, ...args],
    cwd: dir,
    env: envFor(dir),
    stdout: "pipe",
    stderr: "pipe",
    timeout: 120_000,
  })
  return {
    code: result.exitCode,
    out: new TextDecoder().decode(result.stdout).trim(),
    err: new TextDecoder().decode(result.stderr).trim(),
  }
}

function step(args, dir, label) {
  const result = run(args, dir)
  check(label, result.code === 0, `exit ${result.code}\n${result.err || result.out}`)
  return result
}

const USER_CONFIG = [
  "# user config",
  "model:",
  "  default: anthropic/claude-opus-4.6",
  "  provider: openrouter",
  "  base_url: https://openrouter.ai/api/v1",
  "  api_key: user-key-keep",
  "providers: {}",
  "",
].join("\n")

function exercise(pluginDir, label, configPathFor) {
  const dir = makeSandbox()
  const configFile = configPathFor(dir)
  try {
    mkdirSync(dirname(configFile), { recursive: true })
    writeFileSync(configFile, USER_CONFIG)

    step(["plugin", "add", pluginDir], dir, `${label}: plugin add`)
    const listed = step(["ls"], dir, `${label}: novadesk ls`)
    check(`${label}: OH-MY-HERMES row is listed`, listed.out.includes("OH-MY-HERMES"), listed.out)

    step(["omh", "novadesk/test/m1"], dir, `${label}: pick novadesk/test/m1`)
    const afterPick = readFileSync(configFile, "utf8")
    for (const needle of [
      "default: test/m1",
      "provider: omh",
      "api_key: novadesk-omh",
      `base_url: http://${addr}/v1`,
      "- test/m1",
      "- test/m2",
      "base_url: https://openrouter.ai/api/v1",
      "api_key: user-key-keep",
    ]) {
      check(`${label}: config holds ${JSON.stringify(needle)}`, afterPick.includes(needle), afterPick)
    }
    check(`${label}: providers.novadesk is not created`, !/providers:\s*\n\s+novadesk:/.test(afterPick), afterPick)

    step(["omh", "default"], dir, `${label}: take novadesk out`)
    const afterRemove = readFileSync(configFile, "utf8")
    for (const needle of ["default: anthropic/claude-opus-4.6", "provider: openrouter", "api_key: user-key-keep"]) {
      check(`${label}: restored ${JSON.stringify(needle)}`, afterRemove.includes(needle), afterRemove)
    }
    check(`${label}: providers.omh is gone`, !/\n\s+omh:\s*\n/.test(afterRemove), afterRemove)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

const windowsConfig = (dir) => join(dir, "AppData", "Local", "hermes", "config.yaml")
const posixConfig = (dir) => join(dir, ".hermes", "config.yaml")

if (isWindows) {
  exercise(root, "windows", windowsConfig)
  exercise(join(root, "posix"), "posix-copy", posixConfig)
} else {
  exercise(join(root, "posix"), "posix", posixConfig)
}

console.log(`\n${total - failed}/${total} checks passed`)
if (failed) process.exit(1)
