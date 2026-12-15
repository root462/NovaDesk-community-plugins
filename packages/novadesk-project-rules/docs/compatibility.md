# Compatibility

## Supported validation baseline

- Windows amd64 with NovaDesk 0.1.4572, managed Bun 1.4.5 and WebView2 158.0.4370.33.
- macOS 26.6.2 with NovaDesk 0.1.4572, managed Bun 1.4.2 and Node.js 25.8.1; automated filesystem/API/headless Chrome evidence, with native WebView/Finder acceptance still outstanding.
- Windows fixtures historically used Node.js 22.18.0. CI now declares Windows and macOS runners on Node.js 22.18.0; local verification is not evidence of a completed remote run.
- Writes are allowed on Windows fixed local NTFS drives after capability/ACL checks, and macOS APFS/HFS+ after filesystem checks with owner/group/mode/ACL preservation. The actual file or existing creation parent is checked, including nested mounts. Network/UNC/WSL and unverified environments stay read-only or are rejected.
- Linux and remote-deployment support are not claimed.

Version 0.1.6 discovers NovaDesk in `/Applications/NovaDesk.app` or `~/Applications/NovaDesk.app` without relying on a GUI process's PATH. An explicit `novadeskPath` still takes precedence. macOS file reveal dispatches `/usr/bin/open -R` with a separate absolute path argument; Windows retains Explorer. Both require project-boundary revalidation. Save supports Cmd+S and Ctrl+S.

The macOS installation smoke uses NovaDesk's managed Bun 1.4.2 and verifies a clean Git installation with lifecycle scripts disabled, plugin import, actual create/save, bootstrap and both browser ESM modules. The machine's separate PATH Bun 1.2.18 failed local Git dependency resolution; it was not upgraded or used as the compatibility baseline. See [development](../CONTRIBUTING.md) for `BUN_BIN`.

Local-directory installation and the plugin-managed loopback service were verified in an isolated NovaDesk application-data configuration. The host starts/stops the service; a separately operated daemon is not required. A clean GitHub installation still needs checking after the actual public repository is created.

## Observed behavior and limits

Native checks observed theme inheritance and light appearance, three-column layout, maximize/restore, fixture discovery, safe save, missing-reference creation, new root-entry creation, dirty navigation cancellation and tray reopen. Port readiness stops navigation to an unconfirmed service. The WebView2 profile did not fully follow the application-data isolation; see [acceptance](acceptance.md).

Native Console/CSP capture remains unverified. Explorer dispatch is covered by injected-process and browser tests, not an actual visible Explorer acceptance session. Automated tests do not replace either outstanding native check.

Root entry discovery checks only AGENTS.md, CLAUDE.md and GEMINI.md; explicit references still expand within the project. A directory that has only unreferenced nested entries is intentionally reported as having no root rules.

NovaDesk may cache the iframe across sidebar navigation or tray hiding. After installing this update, retain editing contents before deliberately reloading/reopening the page. Version0.1.4 detects subsequent session changes and offers explicit in-page reconnect. Dirty contents require copying or explicit discard; pending/unknown writes prohibit reload and are never retried automatically. This is not persistent draft recovery or cross-restart write reconciliation.
