# Codex DreamSkin for NovaDesk

Customize the Windows Codex app from NovaDesk: edit backgrounds and colors, manage local themes, and browse the DreamSkin community marketplace.

[简体中文](README.md) · [Latest release](https://github.com/htt050715/codex-dreamskin-novadesk/releases/latest) · [Changelog](CHANGELOG.md)

## Install

Requires Windows x64, NovaDesk, and the registered Windows Store OpenAI.Codex package.

~~~sh
novadesk plugin add github:htt050715/codex-dreamskin-novadesk
~~~

For offline installation, download the asset ending in `-windows-x64.zip` from the [latest release](https://github.com/htt050715/codex-dreamskin-novadesk/releases/latest), extract it into a permanent folder, and run:

~~~sh
novadesk plugin add "full path to the extracted plugin folder"
~~~

The offline package includes Node.js and its license. GitHub installs and source archives automatically prepare pinned Node.js 22.23.1 from nodejs.org when first needed. It stays inside the plugin folder, requires no administrator access, and does not modify PATH. No npm dependencies need installing. Preparation checks the pinned SHA-256, Authenticode signature, publisher, and version. Use the offline package if downloading fails. The marketplace still requires a network connection.

## Use

- **Appearance**: upload a background, adjust colors, opacity, blur and composition, save, then enable the skin. The editor preview shows your edits; activation depends on the launcher's actual verification.
- **Marketplace**: search, sort, preview and download themes, then apply them from local themes.
- **Local themes**: switch themes, import DreamSkin ZIP files, and save the current appearance as a theme.
- **About and diagnostics**: inspect plugin and environment information, prepare the runtime, and obtain troubleshooting details. Review and redact personal information before sharing diagnostics.

The editor reconnects after a host restart and retains unsaved appearance edits. The skin engine runs independently, so a brief editor disconnection does not remove an applied skin.

## Update

Save your edits and close the old editor. For GitHub installations, update this plugin through NovaDesk's plugin management. If your NovaDesk version has no update entry, repeat the plugin-specific GitHub installation command above and follow the host's prompts.

For local installations, extract a new release into a new folder and switch this plugin to that folder. Keep the previous folder for rollback. Do not copy connection files, logs or runtime state into the new installation. Themes and preferences live separately in your user data directory. Avoid blanket updates to unrelated plugins.

From 1.2.3, editor credentials live in `%LOCALAPPDATA%\NovaDeskDreamSkin` and survive installation replacement. When the service returns, pages without drafts reload automatically; pages with unsaved edits show a reload button. For the first upgrade from 1.2.2 or earlier, save edits and reopen the plugin page. If disconnected for over a minute, quit and restart NovaDesk. Codex and its applied skin do not need restarting.

## Launching and restoring themes

The status card separately reports the Codex process, debug endpoint, watcher and rendered theme. A responsive endpoint alone never means the skin is applied.

After signing into Windows, launch through the generated **Codex - DreamSkin** Start menu shortcut or [NovaDesk_Launcher_Enhance](https://github.com/htt050715/NovaDesk_Launcher_Enhance). These entrances open the loopback debug endpoint and apply the current theme. The normal Codex entrance does not add that argument; an existing session requires explicit restart confirmation.

While NovaDesk runs, opted-in existing debug sessions can recover a stopped watcher. Recovery never opens or restarts Codex and respects an upstream pause. Failures and retry state remain visible. The shortcut works without NovaDesk running. Open the plugin after moving or updating it to refresh its installation registration.


## Compatibility and permissions

Windows x64 is the supported integration target. Skin activation depends on the installed Codex Store version and its local Chrome DevTools Protocol (CDP) interface. WindowsApps permissions, an unavailable debugging port, or unsupported CDP behavior can prevent activation; support for every Codex version is not guaranteed. The plugin reports the failure reason.

The plugin asks before restarting Codex. Save your work first: restarting can interrupt active tasks.

PowerShell child processes use RemoteSigned without changing user or machine execution policy. Browser-downloaded ZIPs can retain a download-origin marker. After verifying the package's source, run this from the plugin root to unblock only this plugin's PowerShell scripts:

~~~powershell
Get-ChildItem -LiteralPath .\scripts,.\vendor\dreamskin\scripts -Recurse -File -Filter '*.ps1' | Unblock-File
~~~

To prepare the runtime manually from the plugin root:

~~~powershell
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File .\scripts\ensure-node.ps1
~~~

Organization-enforced MachinePolicy/UserPolicy may still block scripts. Ask your device administrator to use an approved solution; do not loosen global policy.

## Data and network

Themes and preferences are stored in `%LOCALAPPDATA%\CodexDreamSkin`. The editor uses a local service and connection credentials. Do not share `page/connection.js`, logs, state directories, or unreviewed diagnostics.

Marketplace requests go to DreamSkin's `api.dreamskin.cc`; runtime downloads go to `nodejs.org`. Remote services can see requests and standard network metadata. Theme downloads check the declared size and SHA-256, then use the bundled upstream theme archive, image and Safe CSS validation. Use trusted themes and images. This project does not provide cloud theme backup.

## Develop and package

Use Node.js 22; no dependency installation is required.

~~~sh
npm start
npm run check
npm test
~~~

Standalone mode prints the local editor URL. See [contributing](CONTRIBUTING.md) and [security reporting](SECURITY.md). After committing release contents, maintainers run `node scripts/package-release.mjs` on Windows x64. It packages HEAD as a source ZIP and an offline runtime ZIP, with SHA256SUMS, in the sibling `codex-dreamskin-release-artifacts` folder.

## Attribution and license

This [MIT-licensed](LICENSE) community integration includes [Fei-Away/Codex-Dream-Skin](https://github.com/Fei-Away/Codex-Dream-Skin) at commit [944182e3e20d06f52b448e6563977b39edc7c258](https://github.com/Fei-Away/Codex-Dream-Skin/commit/944182e3e20d06f52b448e6563977b39edc7c258), retaining its [license](vendor/dreamskin/LICENSE). Node.js uses the LICENSE included in the offline package. Marketplace themes retain their own licenses. This project is not affiliated with OpenAI.
