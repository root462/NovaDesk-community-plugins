import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { runProcess } from "../src/colab.mjs";
import { normalizeOptions } from "../src/config.mjs";
import { wslCommand } from "../src/wsl.mjs";

const project = dirname(dirname(fileURLToPath(import.meta.url)));
const root = await mkdtemp(join(tmpdir(), "novadesk-colab-tests-host Windows "));
const env = {
  PATH: process.env.PATH ?? "/usr/local/bin:/usr/bin:/bin",
  HOME: root,
  USERPROFILE: root,
  APPDATA: join(root, "AppData", "Roaming"),
  LOCALAPPDATA: join(root, "AppData", "Local"),
  TEMP: join(root, "tmp"),
  TMP: join(root, "tmp"),
  ...(process.platform === "win32" ? {
    SystemRoot: process.env.SystemRoot ?? "C:\\Windows",
    WINDIR: process.env.SystemRoot ?? "C:\\Windows",
    PATHEXT: ".COM;.EXE",
  } : {}),
  XDG_CONFIG_HOME: join(root, ".config"),
  XDG_CACHE_HOME: join(root, ".cache"),
  XDG_DATA_HOME: join(root, ".local/share"),
};
await mkdir(env.TEMP, { recursive: true });
const novadesk = process.env.NOVADESK_TEST_EXECUTABLE ?? (process.platform === "win32" ? "novadesk.com" : "novadesk");
let gateway;
let wslRoot;
let linux;

async function smokeOptions() {
  if (!process.env.NOVADESK_TEST_WSL) {
    return {
      colabExecutable: join(project, "test/fixtures/fake-colab.mjs"),
      allowExecution: false,
      accounts: ["mock-a", "mock-b"].map((id) => ({ id, home: join(root, "profiles", id) })),
    };
  }
  assert.equal(process.platform, "win32", "WSL smoke requires Windows");
  const config = normalizeOptions({
    wsl: { distribution: process.env.NOVADESK_TEST_WSL, executable: "/bin/false", profilesRoot: "/tmp/mock" },
  });
  linux = async (args, stdin = "") => {
    const command = wslCommand(config, ["/usr/bin/env", "-i", "PATH=/usr/bin:/bin", ...args]);
    return runProcess(command.executable, command.args, { env: command.env, stdin, timeoutMs: 15_000 });
  };
  wslRoot = (await linux(["/usr/bin/python3", "-c",
    'import tempfile; print(tempfile.mkdtemp(prefix="novadesk-colab-wsl-host-"))',
  ])).stdout.trim();
  assert.match(wslRoot, /^\/tmp\/novadesk-colab-wsl-host-[a-zA-Z0-9_-]+$/);
  const executable = `${wslRoot}/fake colab`;
  await linux(["/usr/bin/python3", "-c",
    'import pathlib,sys; p=pathlib.Path(sys.argv[1]); p.write_text(sys.stdin.read()); p.chmod(0o700)',
    executable,
  ], `#!/usr/bin/python3
import os, sys
assert os.environ["HOME"].startswith("${wslRoot}/")
assert os.getcwd() == os.environ["HOME"]
assert sys.argv[1:3] == ["--auth", "adc"]
assert sys.argv[3:5] == ["--config", os.environ["HOME"] + "/.config/colab-cli/sessions.json"]
assert sys.argv[5:] == ["usage"]
print("Current balance: 25.00 compute units\\nUsage rate: 0.00/hr\\nActive assignments: 0")
`);
  return {
    wsl: { distribution: config.wsl.distribution, executable, profilesRoot: `${wslRoot}/profiles with spaces` },
    colabAuth: "adc", routing: "highest-cu", allowExecution: false,
    accounts: [{ id: "mock-a" }, { id: "mock-b" }], probeTimeoutMs: 15_000,
  };
}

async function startGateway() {
  const reservation = createServer();
  await new Promise((resolve, reject) => {
    reservation.once("error", reject);
    reservation.listen(0, "127.0.0.1", resolve);
  });
  const address = `127.0.0.1:${reservation.address().port}`;
  await new Promise((resolve, reject) => reservation.close((error) => error ? reject(error) : resolve()));
  env.NOVADESK_ADDR = address;
  const executable = process.platform === "win32" ? novadesk.replace(/\.com$/i, ".exe") : novadesk;
  gateway = spawn(executable, ["serve"], {
    env: { ...env, NOVADESK_NO_ACCOUNTS: "1" },
    cwd: root,
    stdio: "ignore",
    windowsHide: true,
  });
  let failure;
  gateway.on("error", (error) => { failure = error.code; });
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (failure || gateway.exitCode !== null) throw new Error(`Isolated gateway stopped: ${failure ?? gateway.exitCode}`);
    const health = spawnSync(novadesk, ["healthcheck", "--addr", address], {
      env: { ...env, NOVADESK_NO_ACCOUNTS: "1" }, cwd: root, stdio: "ignore", timeout: 3000, windowsHide: true,
    });
    if (health.status === 0) return;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error("Isolated gateway did not become healthy on its dedicated loopback port");
}

function command(args, input = "", subscriptions = false) {
  const result = spawnSync(novadesk, args, {
    env: { ...env, ...(subscriptions ? {} : { NOVADESK_NO_ACCOUNTS: "1" }) },
    cwd: root,
    input,
    encoding: "utf8",
    timeout: 45_000,
    maxBuffer: 1_048_576,
    windowsHide: true,
  });
  if (result.error || result.status !== 0) {
    throw new Error(`Isolated NovaDesk smoke command failed: ${args.slice(0, 2).join(" ")}; status=${result.status}; ${result.error?.code ?? ""}\n${result.stderr ?? ""}\n${result.stdout ?? ""}`);
  }
  return result.stdout;
}

try {
  console.log(command(["--version"]).trim());
  console.log(command(["data"]).trim());
  const options = await smokeOptions();
  command(["plugin", "add", project]);
  command(["plugin", "options", project, JSON.stringify(options)]);
  for (const id of ["mock-a", "mock-b"]) command(["plugin", "login", "colab-cli"], `${id}\n`);
  const inventory = JSON.parse(command(["plugin", "list", "--json"]));
  const provider = inventory.providers.find((candidate) => candidate.id === "colab-cli");
  assert.equal(provider.accounts.length, 2);
  assert.equal(provider.usage, true);
  assert.deepEqual(provider.models, []);
  assert.equal(inventory.loaded[0].tools.length, 2);
  const quotas = JSON.parse(command(["quota", "colab-cli", "--json"], "", true));
  assert.equal(quotas.length, 2);
  for (const quota of quotas) {
    assert.equal(quota.windows[0].balance, 25);
    assert.equal(quota.windows[0].unit, "CU");
  }
  console.log(`PASS: ${inventory.loaded[0].tools.map((tool) => typeof tool === "string" ? tool : tool.name).join(", ")}; two quota rows at 25 CU each`);
  await startGateway();
  const response = JSON.parse(command(["tool", "novadesk-colab-cli-plugin_status", "--refresh", "true", "--json"]));
  assert.equal(response.isError, false);
  const status = JSON.parse(response.content.find((item) => item.type === "text").text);
  assert.equal(status.routing, options.routing ?? "sticky");
  assert.equal(status.totalKnownComputeUnits, 50);
  assert.equal(status.availableComputeUnits, 50);
  assert.equal(status.unknownAccounts, 0);
  assert.deepEqual(status.accounts.map((account) => [account.id, account.balance, account.status]), [
    ["mock-a", 25, "healthy"], ["mock-b", 25, "healthy"],
  ]);
  const cachedResponse = JSON.parse(command(["tool", "novadesk-colab-cli-plugin_status", "--json"]));
  assert.equal(cachedResponse.isError, false);
  const cached = JSON.parse(cachedResponse.content.find((item) => item.type === "text").text);
  assert.deepEqual(cached.accounts.map((account) => account.checkedAt), status.accounts.map((account) => account.checkedAt));
  console.log("PASS: gateway refreshed status = 50 CU, two healthy profiles; cached status preserves probe timestamps");
  console.log("PASS: isolated NovaDesk local install, two profile registrations, tools, per-account CU reporting and gateway status invocation; fake CLI only");
  if (wslRoot) console.log("PASS: installed Windows NovaDesk -> wsl.exe -> Linux fake CLI; isolated Linux profiles and highest-cu status");
} finally {
  if (gateway && gateway.exitCode === null) {
    await new Promise((resolve) => {
      gateway.once("exit", resolve);
      gateway.kill();
    });
  }
  try {
    if (wslRoot && /^\/tmp\/novadesk-colab-wsl-host-[a-zA-Z0-9_-]+$/.test(wslRoot)) {
      await linux(["/usr/bin/python3", "-c",
        'import shutil,sys; p=sys.argv[1]; assert p.startswith("/tmp/novadesk-colab-wsl-host-"); shutil.rmtree(p)',
        wslRoot,
      ]);
    }
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}
