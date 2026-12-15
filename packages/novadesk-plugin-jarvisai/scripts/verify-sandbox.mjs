// 隔离验证发布包，不登录或访问 JarvisAI。 / Validate the packed plugin without signing in.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const pluginRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const sandbox = mkdtempSync(join(tmpdir(), 'novadesk-jarvisai-sandbox-'));
const env = {
  ...process.env,
  HOME: join(sandbox, 'home'),
  XDG_CONFIG_HOME: join(sandbox, 'config'),
  XDG_DATA_HOME: join(sandbox, 'data'),
  XDG_CACHE_HOME: join(sandbox, 'cache'),
  NOVADESK_NO_ACCOUNTS: '1',
};
const run = (command, args, extra = {}) => execFileSync(command, args, {
  env, cwd: pluginRoot, encoding: 'utf8', stdio: 'pipe', timeout: 90000, ...extra,
});

try {
  for (const folder of [env.HOME, env.XDG_CONFIG_HOME, env.XDG_DATA_HOME, env.XDG_CACHE_HOME]) mkdirSync(folder, { recursive: true });
  // 可复用已下载的 Bun 二进制缓存，不复制账号配置。 / Reuse binaries only, never account configuration.
  if (process.env.NOVADESK_TEST_RUNTIME_CACHE) {
    const destination = join(env.XDG_CONFIG_HOME, 'novadesk', 'runtimes', 'bun');
    mkdirSync(dirname(destination), { recursive: true });
    cpSync(process.env.NOVADESK_TEST_RUNTIME_CACHE, destination, { recursive: true });
  }
  // 检查真实 tarball，而不只是源目录。 / Check the actual tarball, not only the source.
  const packed = JSON.parse(run('npm', ['pack', '--json', '--ignore-scripts', '--pack-destination', sandbox]));
  const expected = ['index.mjs', 'lib/client.mjs', 'lib/state.mjs', 'icon.png', 'README.md', 'LICENSE'];
  for (const path of expected) assert.ok(packed[0].files.some(file => file.path === path), 'missing packed file: ' + path);
  assert.ok(packed[0].files.every(file => !/state\.json|\.env|^test\//.test(file.path)), 'unexpected private/test file');
  run('tar', ['-xzf', join(sandbox, packed[0].filename), '-C', sandbox]);
  const packedRoot = join(sandbox, 'package');
  const { default: plugin } = await import(pathToFileURL(join(packedRoot, 'index.mjs')));
  const hooks = await plugin();
  const config = {};
  await hooks.config(config);
  assert.equal(hooks.auth.provider, 'jarvisai-to');
  assert.equal(Object.keys(config.provider['jarvisai-to'].models).length, 3);
  assert.equal(typeof hooks.auth.checkin, 'function');
  assert.equal(typeof hooks.auth.refresh, 'function');
  assert.equal(typeof hooks.auth.usage, 'function');
  run('novadesk', ['plugin', 'add', packedRoot]);
  const raw = run('novadesk', ['plugin', 'list', '--json']);
  // NovaDesk can prefix JSON with a human-readable installation list.
  const start = raw.indexOf('{');
  assert.ok(start >= 0, 'missing NovaDesk JSON');
  const result = JSON.parse(raw.slice(start));
  const loaded = result.loaded?.find(item => item.spec === packedRoot);
  assert.ok(loaded, 'sandbox NovaDesk did not load the plugin');
  assert.ok(loaded.provides?.includes('jarvisai-to'), 'provider was not declared');
  for (const suffix of ['index.mjs', 'lib/client.mjs', 'lib/state.mjs']) {
    assert.ok(loaded.files?.some(file => file.endsWith('/' + suffix)), 'missing loaded file: ' + suffix);
  }
  run('novadesk', ['plugin', 'options', packedRoot, '{"auto-checkin":true}']);
  const options = run('novadesk', ['plugin', 'options', packedRoot]);
  assert.match(options, /auto-checkin/);
  assert.match(options, /jarvisai-to\s+on\b/);
  console.log('PASS: npm tarball imports, 3 Responses models, usage/refresh/check-in hooks, NovaDesk loading and option storage.');
  console.log('No production config, sign-in or JarvisAI request was used. / 未使用生产配置、真实登录或 JarvisAI 请求。');
} finally {
  rmSync(sandbox, { recursive: true, force: true });
}
