# NovaDesk native compatibility patch

The root package installs on unmodified NovaDesk using its bundled Bun bridge.
`native/` is the pure Agent plugin for a NovaDesk build with this patch. Both
target Reasonix 1.x, use `reasonix-desktop`, and must not be enabled together.

## Source and minimum support

Base: [yetone/novadesk e17b6cefc7b25c19d1e522f9e8a9626bf68912d9](https://github.com/yetone/novadesk/tree/e17b6cefc7b25c19d1e522f9e8a9626bf68912d9).

No released NovaDesk version is claimed to include this patch. The required
capabilities are `format: "toml"`, named array entries such as
`providers[name=novadesk-agent]`, a separate `agent.credentials` dotenv file
addressed through `env.KEY`, and restoration of both files on disconnect or
plugin removal. The patch is provided here for review; it has not been
submitted to or accepted by NovaDesk upstream.

Apply to a clean checkout of that exact source, then build following NovaDesk's
own platform instructions (its source requires Go 1.26.8):

```sh
git apply --check /path/to/novadesk-agent-reasonix/compat/novadesk-agent-toml.patch
git apply /path/to/novadesk-agent-reasonix/compat/novadesk-agent-toml.patch
go test -tags nogui ./internal/agent ./internal/agentplug ./internal/edit
go build -tags nogui -o novadesk .
```

Then install the native plugin with that binary:

```sh
/path/to/patched/novadesk plugin add /path/to/novadesk-agent-reasonix/native
```

Disconnect before switching from the root package to the native package, or
before downgrading to an unpatched NovaDesk. The old runtime cannot restore the
new TOML stash format. The native plugin uses the same default macOS/Linux
Reasonix home as the root package; adjust both config and credentials paths
in its descriptor for Windows or a portable home.

## Validation

The patch includes focused regressions for connect/switch/restore, typed
values above JavaScript's safe integer range, comment preservation,
restoration after the plugin module disappears, and rollback after a failed
sidecar write. It also verifies that default selection restores an existing
model for JSON, YAML and dotenv plugins.

The repository CI applies the patch to the pinned source, runs its owning
package tests, builds NovaDesk, and installs this native plugin in a temporary
home. `NOVADESK_NATIVE=1 NOVADESK_BIN=/path/to/patched/novadesk npm run test:novadesk`
runs that acceptance locally. With `REASONIX_BIN` set, it also exercises an
unchanged Reasonix binary against a local model fixture. No real credentials
or paid requests are needed.

## 中文

普通整包在未修改的 NovaDesk 中使用随包桥接；`native/` 是由带补丁 NovaDesk
直接管理配置的纯 Agent 插件。最低支持条件是包含本补丁能力，目前没有已发布
版本的承诺。补丁基于上述固定提交，尚未提交或被 NovaDesk 上游接纳。

补丁支持 TOML、按名称管理一个供应商数组表项、独立 dotenv 凭据以及卸载
恢复。其他供应商与注释保留，配置与凭据共用写入失败回滚边界。切换方案或
降级前先断开。不要同时编辑插件管理的默认模型、供应商或凭据字段。
