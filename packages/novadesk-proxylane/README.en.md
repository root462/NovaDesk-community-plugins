<p align="center">
  <img src="docs/banner.svg" alt="ProxyLane for novadesk: one static IP per AI account" width="100%" />
</p>

<p align="center">
  <a href="https://youtu.be/h-KoL2aid_c"><img src="https://img.shields.io/badge/demo-30--sec%20video-ff0000" alt="demo" /></a>
  <a href="https://proxylane.dev/go/novadesk"><img src="https://img.shields.io/badge/website-proxylane.dev-111418" alt="website" /></a>
  <a href="https://www.npmjs.com/package/novadesk-proxylane"><img src="https://img.shields.io/npm/v/novadesk-proxylane?color=00b3a1" alt="npm" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-8a94a3" alt="license" /></a>
</p>

<p align="center"><a href="README.md">中文</a> · <b>English</b></p>

---

# ProxyLane for novadesk

**One static IP per AI account, without leaving [novadesk](https://usenovadesk.ai).**

Claude, Codex and ChatGPT accounts that leave from your own computer, or share one IP, are the ones that get flagged. This plugin shows where each account really leaves from, and gives each its own clean static IP.

<p align="center">
  <a href="https://youtu.be/h-KoL2aid_c"><img src="docs/demo-poster.png" alt="The plugin page: accounts, where each leaves from, and a static IP for each. Click to watch the 30-second demo" width="100%" /></a>
</p>

## Install

```sh
novadesk plugin add novadesk-proxylane
```

Then open **Plugins › ProxyLane** in novadesk.

## What it does

| | |
|---|---|
| 🔍 **Check** | Press **Check all accounts** to see every account's real exit IP and country. No proxy and shared IP are flagged. |
| 🔗 **Connect** | Sign in to ProxyLane once in your browser. No API keys. |
| 🎯 **Give** | One click picks a free static IP for every account that needs one. Copy it into the account's proxy in novadesk. |
| 🏷️ **Labels** | Your static IPs with their labels and who uses each. An IP you give an account is named after it; your own labels stay. |
| ↗️ **More IPs** | Short of IPs? The page opens proxylane.dev in your browser; new IPs show up on the page once ready. Nothing is bought or paid inside novadesk. Code `NOVADESK20` takes 20% off your first order there. |

Have proxies from somewhere else? Paste a list under **Have proxies from somewhere else?** and the plugin checks each one and matches them to accounts, one IP each.

## Privacy

- Account emails, keys and prompts never leave your computer.
- When you press **Check all accounts**, the plugin asks `proxylane.dev/tools/api/my-ip` once directly (this computer's address) and once through each account's proxy (its exit address). Nothing is checked until you press it.
- Signed in, the plugin uses ProxyLane's MCP tools to read your static IPs and set their labels. The sign-in token stays in novadesk's config folder, readable by you only.
- The page is served on `127.0.0.1:3519` (option `port`) and answers this computer only.

## Clean static IPs

Home ISP IPs that stay the same for the whole term, one per account: [proxylane.dev/go/novadesk](https://proxylane.dev/go/novadesk).

## Develop

```sh
bun test
novadesk plugin add ./
```

`PROXYLANE_ORIGIN=http://127.0.0.1:8096` points the plugin at a local ProxyLane.

MIT licence.
