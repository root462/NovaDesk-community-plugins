# Acceptance evidence

This public record is an anonymized summary, not a dump of application logs, user processes, project paths, configuration or screenshots. All write acceptance used disposable fixtures. Detailed local diagnostic notes and screenshots are excluded from Git and runtime packages.

## Environment and isolation

Observed on Windows amd64 with NovaDesk 0.1.4572, NovaDesk-managed Bun 1.4.5, WebView2 158.0.4370.33 and Node.js 22.18.0. Earlier integration also exercised managed Bun 1.4.2; it is not the final runtime baseline.

Native application data, plugin state and fixture Library entries used an isolated HOME/XDG configuration. The host did not honor the attempted WebView2 profile override; therefore complete browser-profile isolation is **not** claimed. The existing user instance and real projects were not used for writes. Authorized session discovery was separately read-only; no history authorization was enabled by tests.

## Native observations

| Scenario | Evidence status |
| --- | --- |
| Service page loads in the native plugin frame with three columns and a single editor | Observed |
| Dark/light theme and maximize/restore | Observed |
| Library fixture projects appear, with a rule-less project sorted lower | Observed |
| Ctrl+S saves a fixture and independent disk readback matches | Observed |
| Missing internal reference creates an empty document and required directories | Observed with disk confirmation |
| New root entry in an empty project | Observed with disk confirmation |
| Cancel unsaved navigation retains editor contents without changing disk | Observed |
| Closing to tray and reopening restores the isolated instance | Observed; not a fresh bootstrap reload |
| Occupied service port stops at a readiness error instead of contacting an unknown service | Observed after the readiness fix |
| Native Console/CSP capture | **Not verified**; no supported capture route was available |
| Actual Explorer window visibility and selected file | **Not verified**; launcher tests inject fake processes |

Native Windows testing exposed opaque-origin module loading, epoch-header visibility and repeated readiness-write reload defects; fixes were retested. That historical native acceptance did not assess macOS. No remote, Linux, UNC/WSL or special-filesystem write compatibility is claimed.

## macOS 0.1.6 evidence

On macOS 26.6.2, Node.js 25.8.1 and NovaDesk-managed Bun 1.4.2, disposable fixtures verify APFS create/save, content conflicts, permission-change rejection, exact short-content replacement, real extended ACL and owner/group/mode retention, and an extended attribute. Headless Chrome verifies Cmd+S and the existing navigation, reconnect and dirty-buffer protections. Finder process arguments, failure and timeout are verified using an injected launcher, not a visible Finder window. Real NovaDesk 0.1.4572 CLI discovery and authorized project-source queries succeeded without reading conversation bodies or changing authorization.

The clean Git Bun smoke verifies dependency installation without scripts and actual native create/save, bootstrap and both browser ESM modules. The user's global Bun and NovaDesk configuration were not replaced. Native macOS plugin-frame rendering, Console/CSP capture and visible Finder selection remain unverified; the Windows evidence above does not establish them.

## Automated refinements

The 0.1.2 navigation work gained directory/default-opening, inline association, source-line, refresh-race and dirty-buffer browser regressions. Version0.1.3 superseded nested-entry fallback with root-only probes, narrowed bare code-span filenames and added mocked Explorer helper/API/browser tests. Performance evidence uses anonymous fixtures; see [performance](performance.md).

Version0.1.4 corrects expired-token 401 CORS after shared-host replacement and adds explicit session reconnect. The historical run passed 121 tests. Six opaque-frame scenarios cover repeated project switching and backend replacement, clean reload, dirty cancel/discard, unknown-write lock, stale creation confirmation, unreadable body recovery and confirmed creation with failed graph refresh. Both code/security reviews passed. Current publication-preparation verification is recorded in [test map](test-map.md).

The test host replacement is confined to temporary loopback services. The real app is not forcibly restarted. Browser and Bun smoke results are not native Console/CSP or Explorer-window acceptance. Original OpenSpec task7.2 remains open; publication preparation does not silently close it.
