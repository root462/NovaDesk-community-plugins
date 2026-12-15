# Layer Guard for NovaDesk

Check where a new file belongs before a coding agent writes it. The npm package includes the Python rule engine, two MCP tools and an optional write hook. It runs locally on macOS and Linux with `python3` 3.13+ and Node.js 20+. It has no install scripts, npm dependencies or network calls.

## Install

Run `python3 --version` and `node --version` in the environment that starts NovaDesk and the client. On macOS the system `python3` may be older than the one in your terminal. Put the directory containing Python 3.13+ first on their `PATH` before starting them.

1. Keep your existing `~/.agents/layer-guard/rules.toml` or create it with the example below. Project rules in `.agents/layer-guard/rules.toml` can refine it. The hook denies writes if it cannot load the rules.
2. Install the tools and check that `list_categories` and `check_file_creation` appear. In Library → MCP, enable the plugin for the intended agent.

```sh
novadesk plugin add npm:@ztxtech/novadesk-layer-guard
novadesk plugin
```

3. For native writes, import the bundled hook for your agent. This example uses Claude Code and NovaDesk's default settings directory. Skip this step if that agent already runs `layer-guard-hook`.

```sh
novadesk library plugin import "$HOME/.config/novadesk/plugins/node_modules/@ztxtech/novadesk-layer-guard" agents=claude
novadesk library sync
```

Review the hook in your client and start a new session. NovaDesk provides the MCP tools. The client runs `PreToolUse` for Write, Edit, MultiEdit, NotebookEdit and apply_patch events it supports. Shell writes and clients without an active hook fall outside this check.

## Example rules

```toml
version = 1
[defaults]
deny_globs = [".git/**", "**/node_modules/**"]
[categories.test]
allowed = ["tests/**"]
preferred = "tests"
[categories.source]
allowed = ["src/**"]
preferred = "src"
```

## Verify

Use a disposable project. Pass its absolute directory as `root` to both tools. `list_categories` shows the active rules. Try a native write to `src/test_cart.py`, then call `check_file_creation` with `category: "test"` and `path: "src/test_cart.py"`. Both should fail. Check `tests/test_cart.py` with the same category and retry the native write there. Only the last write should create a file.

The MCP call reads local policy and path metadata and stores a ten-minute receipt in `~/.local/state/layer-guard/receipts`. The hook verifies the same path, project and current policy. Run both as the same local user with the same rules. Give these tools only to trusted agents with access to that filesystem.

NovaDesk copies the hook on import. After upgrading the npm package, run `novadesk library plugin update novadesk-layer-guard` and restart the client. To remove both parts, run `novadesk library plugin rm novadesk-layer-guard` before `novadesk plugin rm @ztxtech/novadesk-layer-guard`.

## Build from source

Run `node --test tests/novadesk.test.mjs` from the repository root. Run `node /absolute/path/to/layer-guard/scripts/pack-novadesk.mjs` from a scratch directory to assemble the release tarball there. The script includes the six Python modules the plugin needs. Use that tarball for installation and publication.

## 中文

插件自带 Python 规则引擎。请先准备上面的全局规则，安装插件后在 NovaDesk 的「资料库 → MCP」中为目标客户端启用两个工具。需要拦截原生写入时，再按第三步导入 Hook，确认客户端已启用并开启新会话。已有同类 Hook 的客户端只需接入 MCP。

在临时项目中试写 `src/test_cart.py`，用 `test` 类别申报这个路径也应被拒绝。改用 `tests/test_cart.py` 重新申报，拿到回执后再写入。回执有效期为 10 分钟。插件只在本机读规则、检查路径和保存回执，Shell 命令写文件不经过这个 Hook。
