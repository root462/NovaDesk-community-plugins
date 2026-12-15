# novadesk-agent-astron-cowork

[NovaDesk](https://github.com/yetone/novadesk) agent plugin for **Astron Cowork (星辰 Cowork)**.

Routes Astron Cowork requests through NovaDesk's gateway so you can share providers, routing groups, usage tracking, and context observability.

---

## Install / 安装

### CLI

```sh
novadesk plugin add github:doctorbruce/novadesk-agent-astron-cowork
```

### NovaDesk UI

1. Open NovaDesk → **Plugins** (插件) → install `github:doctorbruce/novadesk-agent-astron-cowork` (or install directly from **Discover → Unofficial**).
2. Enable/connect **Astron Cowork** on the **Agent** page and select a model or routing group.

### Update & Remove / 更新与卸载

```sh
novadesk plugin update
novadesk plugin rm github:doctorbruce/novadesk-agent-astron-cowork
```

---

## How It Works / 工作原理

This plugin runs in NovaDesk's built-in `moejs` runtime (no Bun/Node installation required) and writes the NovaDesk gateway provider plus synced models into:

```text
~/.astron-cowork/external-providers.json
```

**Requirement**: Your Astron Cowork build must support reading the `~/.astron-cowork/external-providers.json` external provider mount. Once connected, select a model from the **NovaDesk** provider (or use it as default) inside Astron Cowork.
