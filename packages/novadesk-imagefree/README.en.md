<h1 align="center">novadesk-imagefree</h1>

<p align="center">ImageFree.net free text-to-image as a NovaDesk image model, with no account or API key.</p>

<p align="center">
  <a href="./README.en.md">English</a> | <a href="./README.md">简体中文</a>
</p>

<p align="center">
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-22C55E?style=flat-square" alt="License: MIT"></a>
  <a href="https://github.com/napstablook666/novadesk-imagefree/actions/workflows/release.yml"><img src="https://img.shields.io/github/actions/workflow/status/napstablook666/novadesk-imagefree/release.yml?branch=main&amp;style=flat-square&amp;label=release" alt="Release workflow"></a>
  <a href="https://github.com/napstablook666/novadesk-imagefree/releases"><img src="https://img.shields.io/github/v/release/napstablook666/novadesk-imagefree?style=flat-square&amp;color=F59E0B" alt="Latest release"></a>
</p>

## Highlights

| Highlight | Why it matters |
|---|---|
| Free text-to-image, no account | Generate images without applying for an API key |
| Native NovaDesk integration | Model id `imagefree/imagefree`, selectable as an image model |
| Five common aspect ratios | `1:1`, `3:4`, `4:3`, `9:16`, `16:9` |
| Handles the task flow | Submits the job, polls status, and downloads the result |
| MIT license | Use, modify, and redistribute |

## Quick Install

Install NovaDesk first, then download the latest archive from [Releases](https://github.com/napstablook666/novadesk-imagefree/releases). Unzip it, enter the `novadesk-imagefree` folder, and run `install.cmd` or use PowerShell:

```powershell
.\install.cmd
```

The script adds this folder to NovaDesk and enables `imagefree`. If it asks for a key, enter any value; ImageFree does not use one.

Manual install:

```powershell
novadesk plugin add "path\to\novadesk-imagefree"
novadesk plugin login imagefree
```

## Quick Start

Generate an image with the default aspect ratio:

```powershell
novadesk tool generate_image --model imagefree/imagefree "a Shiba Inu in the snow, realistic photo"
```

Generate a 16:9 image:

```powershell
novadesk tool generate_image --model imagefree/imagefree --size 16:9 "seaside sunset, cinematic"
```

You can also choose `ImageFree` under Settings > Models > Image > Image models, then let the agent call `generate_image`.

`imagefree/imagefree` is image-only. Do not select it as a chat model in T3 Code or other chat clients.

## Commands

| Command | Purpose |
|---|---|
| `novadesk plugin add "<folder path>"` | Install the local plugin |
| `novadesk plugin login imagefree` | Enable `imagefree`; any key value works |
| `novadesk tool generate_image --model imagefree/imagefree "<prompt>"` | Generate an image |
| `novadesk plugin rm imagefree` | Remove the plugin |

## Limitations

- Text-to-image only; no reference images, edits, or masks.
- Aspect ratios: `1:1`, `3:4`, `4:3`, `9:16`, `16:9`.
- One image per request; `n > 1` returns an error.
- At most three active tasks per outbound IP; extra requests return `FREE_TASK_IP_ACTIVE`.
- A single generation waits up to about 13 minutes.
- The upstream API has no public documentation and may change. Turnstile is currently disabled; if it is enabled, the plugin needs additional work.

## Notes

This is a local plugin, not an official NovaDesk plugin.

## License

Licensed under the [MIT License](./LICENSE).
