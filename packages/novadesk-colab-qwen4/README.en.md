# novadesk-colab-qwen4

[中文](README.md) | [English](README.en.md)

> [!WARNING]
> **Work-In-Progress (WIP)**
>
> This repository is currently a **Work-In-Progress (WIP)**. **ONLY Google OAuth PKCE account sign-in (and Colab CU balance querying) has been tested on a live server.** All other features — including **Colab G4 provisioning, `boot_qwen4.py` CUDA 13.4 / Infernix compilation & inference, Google Drive caching, SSH `--proxy-mode` tunneling, stream-aware idle auto-shutdown, multi-account concurrency, and SGLang fallback** — are **completely untested in live runs**. Do not use in production without completing live validation first.

An OpenCode v1 Provider plugin for [NovaDesk](https://github.com/yetone/novadesk) designed to expose **Google Colab G4 (RTX PRO 6000 Blackwell 96GB VRAM / 176GB RAM)** as an on-demand, multi-account isolated, idle-auto-stopping **Qwen4-35B-A3B** OpenAI-compatible inference provider (defaulting to **Infernix** + DFlash2 speculative decoding + INT8 KV Cache + Prefix Cache + Vision, with automatic **SGLang** fallback).

> **Zero external npm dependencies**: Pure Bun 1.4+ native TypeScript implementation; works directly via `novadesk plugin add` with no `npm install` or build step.

---

## Architecture Overview

```mermaid
flowchart LR
    A["AI Agent / Client\n(Claude Code / Codex / OpenAI API)"] --> B["NovaDesk Gateway\n(:3425 / Web UI)"]
    B --> C["novadesk-colab-qwen4\n(Bun Plugin Host)"]
    C -->|"OAuth PKCE / ccu-info / colab CLI\n(via NovaDesk Provider Proxy or direct)"| D["Google OAuth & Colab API\n(optional HTTP proxy)"]
    C -->|"OpenSSH -L 127.0.0.1:<port>:127.0.0.1:18080\nProxyCommand: colab --auth adc ssh --proxy-mode"| E["Google Colab G4 VM\n(RTX PRO 6000 96GB)"]
    E --> F["boot_qwen4.py\nCUDA >= 13.4 + Drive Cache\nInfernix (primary) / SGLang (fallback)"]
    F --> G["infernix-serve / sglang\n127.0.0.1:18080\n/v1/chat/completions + /health"]
    C -.->|"Direct loopback proxy\nSSE streaming + activeStreams tracking"| G
```

---

## Implemented Design Features (Untested Live Except OAuth & CU Query)

- **Headless OOB PKCE OAuth + Auto-Refresh (`auth.refresh`)** (*OAuth PKCE login & CU query verified live*):
  - Native RFC 7636 `S256` PKCE + `state` remote copy-paste login flow for headless Linux servers and NovaDesk Web UI.
  - Dynamically resolves OAuth client credentials from the installed `google-colab-cli` package (or `~/.colab-cli-oauth-config.json` / plugin options) — **zero hardcoded secrets in source**.
  - `auth.refresh` and `auth.usage` use pure native `fetch` (zero Python subprocesses), supporting NovaDesk background `keepAlive` and `invalid_grant` expiry marking.
- **Strict Multi-Account Isolation**:
  - Per-account isolated directory `~/.config/novadesk/colab-qwen4/accounts/<xdgSlug>/` isolating `HOME`, `XDG_CONFIG_HOME`, `XDG_DATA_HOME`, `0600` `adc.json` (`GOOGLE_APPLICATION_CREDENTIALS`), `sessions.json` (`--auth adc --config`), persistent local port (`ports.json`, starting at `18081`), and session name (`qwen4-<hash8>`).
- **On-Demand Singleton Cold Boot & 2C2G Memory Protection** (*untested live*):
  - Per-account singleton `bootPromise` + `slotLock`-serialized `maxActiveG4` enforcement (with `auto_evict_idle` LRU eviction).
  - Separate `colabControlSemaphore(2)` (short control ops & `colab stop`) and `colabBootExecSemaphore(2)` (long remote `boot_qwen4.py` runs) so `release-g4` is never starved.
- **Remote Bootstrapper (`boot_qwen4.py`)** (*untested live*):
  - Checks/installs **CUDA >= 13.4** (`sm_120a`), compiles `Wallawalla47/Infernix` `main` (with GCC 13.3 Issue #100 guard), caches binaries + `libcudart.so.13*` + 41.44 GiB weights (`yanauto/Qwen4-35B-A3B-Heretic-NVFP4-Dense8-Infernix`) to Google Drive, and falls back to **SGLang** (`dealignai/Qwen4-35B-A3B-UNCENSORED-NVFP4`) on failure under `engine="auto"`.
- **Stream-Aware Idle Auto-Shutdown** (*untested live*):
  - Wraps upstream `ReadableStream` to track `activeStreams` idempotently across EOF, errors, `cancel()`, and `AbortSignal`; starts `idleTimeoutSec` (default `300`s) only when `activeStreams === 0 && !warmingUp && !bootPromise`.
- **NovaDesk Usage Card & Actions (`auth.usage` + `auth.action`)** (*CU query verified live; card buttons untested live*):
  - Displays remaining CU, burn rate (`CU/h`), active assignments, and G4 runtime/warmup status, plus `release-g4` and `init-drive-cache` buttons.

---

## Prerequisites

1. **NovaDesk** `>= 0.1.5910`.
2. **Linux / macOS host** with **Python >= 3.12** (`python3.12-venv`), **OpenSSH (`ssh`, `ssh-keygen`)**, and **Git**.
3. **`google-colab-cli`** installed from GitHub `main` (includes PR #325/#334/#345).
4. **Passphrase-less Ed25519 SSH key** (Colab rejects `ssh-rsa`).
5. **Google Colab account with paid Compute Units (CU)** (e.g. Colab Pro / Pro+ / Pay-As-You-Go):
   > **Important**: Accounts on **Google One AI Pro free trial** or Free tier currently return `currentBalance: 0` and list `G4` under `ineligibleGpus`. Ensure the account has active CU balance and `G4` eligibility, and has accepted Colab TOS once at [colab.research.google.com](https://colab.research.google.com/).
6. **Optional HTTP Proxy** if Google/Colab endpoints are unreachable directly.
7. **Google Drive space** (~45–50 GB free) if enabling Drive cache.

---

## Quick Install

```bash
# 1. Install google-colab-cli from main into an isolated Python 3.12+ venv
python3 -m venv ~/.local/share/colab-cli-venv
~/.local/share/colab-cli-venv/bin/pip install --upgrade pip
~/.local/share/colab-cli-venv/bin/pip install "git+https://github.com/googlecolab/google-colab-cli.git"
mkdir -p ~/.local/bin
ln -sf ~/.local/share/colab-cli-venv/bin/colab ~/.local/bin/colab

# 2. Generate passphrase-less Ed25519 SSH key
mkdir -p ~/.ssh && chmod 700 ~/.ssh
if [ ! -f ~/.ssh/id_ed25519 ]; then
  ssh-keygen -t ed25519 -N "" -f ~/.ssh/id_ed25519 -C "novadesk-colab-qwen4"
fi
chmod 600 ~/.ssh/id_ed25519 && chmod 644 ~/.ssh/id_ed25519.pub

# 3. Add plugin to NovaDesk
novadesk plugin add https://github.com/Rikka06/novadesk-colab-qwen4.git
```

---

## Developer & Handoff Documentation

For complete NovaDesk `0.1.5910` host internals, `google-colab-cli` isolation details, `boot_qwen4.py` contracts, and the Step 5 live G4 acceptance & benchmark checklist:

- **[English Developer & Handoff Guide (docs/DEVELOPMENT.en.md)](./docs/DEVELOPMENT.en.md)**
- **[中文开发与交接文档 (docs/DEVELOPMENT.md)](./docs/DEVELOPMENT.md)**
