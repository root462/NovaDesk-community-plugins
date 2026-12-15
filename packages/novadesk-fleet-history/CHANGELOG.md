# Changelog

All notable changes to this plugin. Versions follow [Semantic Versioning](https://semver.org/); see [CONTRIBUTING.md](CONTRIBUTING.md#versions-and-releases) for what bumps which number.

## [0.9.0] - 2026-12-13

- Token counts are shortened by novadesk's own rule, in either of its "Number units": K / M / B, or 万 / 亿 (萬 / 億 in Traditional Chinese). The plugin follows novadesk's setting; the "Token" menu on the stats card has the same switch to pick the other one here, and the choice is kept in page.json. Picking the one novadesk uses makes the plugin follow novadesk again. As in novadesk, 万 / 亿 is only offered when the page is in Chinese.
- K / M / B counts round as in novadesk: 133M and 681K instead of 133.0M and 681.0K.
- Fix: on a phone-width page the "Token" menu no longer runs off the right edge.

## [0.8.0] - 2026-12-04

- As in novadesk itself, the "Token" label on the stats card is now a menu: "Without cache" (input and output, the default) or "With cache" (also counts cache reads and writes). It's on the overview, requests and sessions pages, and the choice carries through every link and is kept in page.json in the plugin's data dir, so the plugin opens with the last one picked.
- The switch covers every token number in the plugin: the card total, the hourly/daily chart, the heatmap, the computer, agent and session tables, and the sessions' median and p90. The heatmap and computer table used to count cache while the rest didn't; now all of them leave it out by default.

## [0.7.0] - 2026-12-04

- Paste the GitHub token on the setup screen (a password field; a saved token isn't shown, leave it empty to keep it) instead of writing credentials.json by hand. The token reaches the plugin through its options once; the plugin moves it into credentials.json in its data dir as it starts, and the setup screen then saves the options again without it. A `githubToken` typed into novadesk's own Options JSON works too and is cleared the next time the plugin's page opens.
- With a repo set and no token ever given on the setup screen, the plugin's page stops on its first screen and points to ⚙ Settings (in novadesk for Windows the dashboard can't link back to Settings, so new users had no way in). If the token is already in a file, "It's set up in a file; don't ask again" dismisses it.
- A missing token no longer shows the raw "repo is set but no GitHub token…" error on the dashboard and the reporter page; they say how to fix it: open ⚙ Settings and paste a token.

## [0.6.2] - 2026-12-04

- Fix: after a container restart (e.g. a plugin update on a Docker server) syncing could stop for up to 30 minutes ("skipped: locked"). The sync lock named the old plugin host's pid, and that number had come back as a thread of the new novadesk, so the lock looked held. On Linux the lock now checks /proc: a pid that is another process's thread, or a process started after the lock was taken, doesn't hold it, and the lock is taken over at once.

## [0.6.1] - 2026-12-04

- The upload map shows where the data really goes: each computer → the Git archive repo → this computer's archive (with when it last pulled the repo). Before, every computer was wired straight to the viewing computer.
- A computer that pushed within the window (upload interval + 5 min) has a flowing wire with novadesk's flying novadesk (from novadesk's routing view, wings beating) going over it; an older one keeps its last line, still; one that never pushed is faint. A novadesk perches on the repo and idles (tail flicks, pecks, ruffles a wing).

## [0.6.0] - 2026-12-04

- An upload map at the top of the overview, after novadesk's own routing view: each uploading computer's card wired to this archive, then to a summary ("2 of 5 uploading · last upload 3 min ago"). A computer that uploaded within the upload interval + 5 minutes (15 by default) has a flowing wire with a dot riding it, and novadesk's bird carries the archive's line; the rest lie still and faint. Top 8 computers, the rest counted. No script (SVG, CSS and SMIL); it updates on a reload or Sync, and stands still under reduced motion or with novadesk's loading bird off.

## [0.5.2] - 2026-12-04

- The first screen while the page opens shows novadesk's bird hopping over skeleton bars instead of the text "Opening Fleet Usage History…" (screen readers still hear it). Messages such as "the page service isn't running" replace the bird when there is something to read.

## [0.5.1] - 2026-12-04

- Shorter lists. Machines, colleagues, agents, models, providers and model speed show their top 8; "Show all N" unfolds the rest in place (no reload). Requests and sessions show 20 per page with page numbers (1 … 3 4 5 … last) and a 20 / 50 / 100 per-page menu.
- No more white flash when switching pages in novadesk for Mac: the page now states its color scheme and background in its first bytes, so the moment before the new page's styles arrive shows the page's own color (WebKit painted it white).

## [0.5.0] - 2026-12-04

- Switching no longer throws you back to the top. Tabs, range, machine / agent / model menus, sort, pages, search and Sync all come back at the same scroll position. While the next page loads, the content turns into skeleton cards and novadesk's bird hops on them, like novadesk's own loading screens; it follows novadesk's settings (no loading bird / reduce motion, and the system's reduced motion). This adds one small inline script to the page, pinned by hash in the page's security policy; without it everything still works as plain links.
- Search and custom dates now submit on novadesk for Windows too (its sandbox dropped the form).
- Dropdowns: only one menu (machine, agent, model, range) is open at a time; opening another closes the previous one. The machine/agent/model menus now open from the button's left edge instead of growing leftward, so they're no longer cut off at the left side of the page.
- Usage heatmap: switching Token / Requests / Cost no longer reloads the page, so it stays where you scrolled instead of jumping back to the top. The choice now lasts until the page reloads (another filter link resets it to Token).
- No action needed.

## [0.4.7] - 2026-12-03

- Usage heatmap: the weekday labels stay pinned on the left while the weeks scroll sideways, and the stray vertical scrollbar (the grid was 2 px taller than its box) is gone.
- No action needed.

## [0.4.6] - 2026-12-03

- Reporters no longer jump straight to the page. Opening the plugin on a reporter-only machine shows a short home screen with this machine's repo and name, View details (the upload page) and ⚙ Settings. Aggregator and both open the dashboard as before. On novadesk for Windows this is the way into the setup screen; the dashboard's Settings help page says so for reporters.
- No action needed.

## [0.4.5] - 2026-12-03

- Save on the setup screen works in novadesk for Windows. novadesk shows that screen in a sandbox that doesn't allow forms, and Chromium (which novadesk for Windows uses) silently drops a form's submission there, so pressing Save did nothing. Save is now an ordinary button; Enter in a field still saves. Saving itself was never the problem: novadesk for Windows stores options from this screen fine.
- No action needed.

## [0.4.4] - 2026-12-03

- Settings on Windows, take two. novadesk for Windows doesn't save options from the plugin's own screen, and ↻ in its window reloads the model list, not the page, so 0.4.3's way in didn't work. The ⚙ Settings page now says to edit the options in novadesk (Extensions → Plugins → Installed → Fleet Usage History → Options), shows this machine's options as JSON and what each one does. The launcher's 2-second ⚙ Settings button is gone.
- Saving on the setup screen gives up after 10 seconds with that same advice, instead of waiting forever.
- No action needed.

## [0.4.3] - 2026-12-03

- Settings works in novadesk on Windows. The dashboard's ⚙ Settings button used to show a "refused to connect" page there, because the window's launcher (on `wails.localhost`) can't be opened from the dashboard. Now the button opens a short page that explains the way in, and the launcher shows a ⚙ Settings button for 2 seconds before the dashboard opens. macOS is unchanged.
- No action needed.

## [0.4.2] - 2026-12-03

- The page comes back by itself when the port is still held by the old plugin host during an upgrade; before, the page stayed down until novadesk restarted while syncing carried on. The log notes the retry.
- No action needed.

## [0.4.1] - 2026-12-03

- Published on npm, so novadesk installs a fixed version and `novadesk plugin update` moves to the newest release.
- The version is read from package.json only.
- No action needed.

## [0.4.0] - 2026-12-02

- Tap, long-press or hover a chart bar or heatmap day to see its details.
- Heatmap rows are evenly spaced on a phone.
- Faster pages: indexes for the machine, model and agent lists; pages are cached until the archive changes and the other tabs are rendered in the background.
- The first start after upgrading builds the indexes and takes a few seconds longer. No action needed.

## [0.3.0] - 2026-12-02

Shipped in several pull requests that kept the 0.3.0 label (#2 to #6):

- Setup screen on the page: pick the role and switch it any time.
- Settings link works in the desktop app; buttons on the reporter page.
- Today, 24 h and custom ranges; the page language follows novadesk or a setting.
- Overview, Requests and Sessions tabs; phone layout.
- Daily usage heatmap for the last 53 weeks; the range starts at Today; simpler machine and agent menus.

## [0.2.0] - 2026-12-02

- Forwarded calls are matched by each reporter's published host name.

## [0.1.0] - 2026-12-02

- First release: reporters push their per-call usage to a private GitHub repo, one aggregator shows every machine.
