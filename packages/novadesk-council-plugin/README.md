<div align="center">
  <img src="page/icon.svg" width="64" height="64" alt="NovaDesk Council">
  <h1>NovaDesk Council Page Plugin</h1>
  <p>Native <strong>Council / 议会</strong> sidebar page and provider right-click quick launcher for <a href="https://usenovadesk.ai">NovaDesk</a>.</p>
</div>

---

## Install

```sh
novadesk plugin add novadesk-council-plugin
# or from a local checkout:
novadesk plugin add ./novadesk-plugin
```

After enabling, **Council** (`议会` / `議會`) appears under **Plugins** in NovaDesk's sidebar, and **Convene Council** (`召开多模型议会`) appears in every provider's right-click menu.

## What It Does

- **Live Debate Spectator (SSE)**: Automatically discovers debates launched from your terminal (`novadesk-council run`) or any MCP-connected agent (`council_debate`), streaming round progress, elapsed time, and interim Borda scores in real time.
- **Provider Right-Click Launch**: Right-click any provider in NovaDesk's **Providers** tab and choose **Convene Council / 召开多模型议会** to open the debate modal pre-filled with that provider (and `all_models` ready).
- **Archive, Route Traces & 2x PNG Share Cards**: Browse historical sessions, inspect blind opening positions, anonymous peer rankings, NovaDesk routing/failover traces, run follow-up rounds, and export zero-dependency 2x Retina PNG share cards (`Verdict Card` or `Full Long Card`, Dark / Light).
- **Desktop & `novadesk web` Support**: Follows NovaDesk's `novadesk.page.service` reverse proxy for remote `novadesk web` access and displays SSH port-forwarding instructions on older versions.

## How It Works & Security

- **Launcher (`page/index.html` + `page/boot.js`)**: Runs in NovaDesk's strict CSP sandbox (`connect-src 'none'`, no inline scripts), declares `"permissions": []` (reads no private NovaDesk bridge data), and navigates to the local or proxied service URL.
- **Host part (`index.mjs`)**: Adopts a running `novadesk-council ui` daemon or spawns one on `127.0.0.1:<port>` (default `3493`; `3497` is `@novadesk-community/page-amp-usage`, `3492` is `page-window-warmup`).
- **Service isolation**: Binds strictly to `127.0.0.1`, checks loopback `Host` headers (anti-DNS-rebinding), guards every API/SSE/report endpoint with a 256-bit `X-Council-Token`, and sends requests exclusively to your configured local NovaDesk gateway. No credentials are stored and no telemetry is sent.

## Requirements & Options

Requires the `novadesk-council` Go binary on `PATH` (or `/opt/homebrew/bin/novadesk-council`, `/usr/local/bin/novadesk-council`, `~/go/bin/novadesk-council`, `~/.local/bin/novadesk-council`, `~/.cache/novadesk-council`, or set explicitly via `binary`).

Configure in **Plugins › Installed › NovaDesk Council › Options** or via `novadesk plugin options`:

```json
{
  "port": 3493,
  "binary": "",
  "gatewayUrl": ""
}
```

## License

MIT © 2026 novadesk-council contributors. See [`LICENSE`](LICENSE).

---

中文：NovaDesk 原生 **议会（Council）** 侧栏页面插件。支持自动发现并经 SSE 实时直播终端/Agent 发起的多模型匿名辩论、查看 Borda 同行打分与 NovaDesk 路由故障转移记录、在供应商列表右键「召开多模型议会」快捷开会、沿用原班席位追问续辩，以及本地零外链导出 2x 高清分享长图。声明 `"permissions": []` 不读取隐私桥接数据，仅在本机 `127.0.0.1:3493` 启动带 `Host` 校验与 256-bit 令牌保护的本地服务（依赖 `novadesk-council` 可执行文件），所有模型调用均走本地 NovaDesk 网关。
