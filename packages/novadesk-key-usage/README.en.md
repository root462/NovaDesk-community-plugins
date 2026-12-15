# novadesk-key-usage · Key usage

[中文](README.md) | **English**

A [NovaDesk](https://usenovadesk.ai) plugin: token usage by **gateway key**, down to the models each key used. When several people share one NovaDesk gateway, it shows who used how much, what it cost, what is failing and where to save — and splits the bill by key.

![Preview](docs/preview.png)

## What the page shows

### Usage

- **Three cards**: today, the last 7 days and this month, each against the same span before it (today against yesterday by now, 7 days against the 7 before, this month against last month by the same day). Each has a **token mix bar** (input, output, cache read, cache write), calls, cost, cache hit rate and a sparkline; the month card also forecasts the month's end at the current pace.
- **Range bar** (sticky): today / 7 / 14 / 30 / 90 days / all, or yesterday, this month, last month or any two days from the calendar. Every visit opens on **today**. Every panel below follows the range; the bar shows its totals and the change against the span before.
- **Only one key / model**: "Only", next to the range, narrows the whole page (cards, trend, details, leaderboard…) to one gateway key, one model, or both; printouts and the CSV export follow it. The live view still counts every key.
- **Usage trend**: by the hour up to 3 days, by the day up to 120, by the week beyond; the dashed line is the span before. Cumulative or not, split by total, token mix, gateway key, model, upstream account or agent.
- **Token mix**, a **share donut** (by key, model, upstream account or agent) and **insights** (top key and model, fastest-growing key, busiest hour, cache hit rate, error rate…).
- **Key leaderboard**: keys ranked by tokens, calls, cost or errors. Each row has a medal, a bar against the leader, its share of all, the change against the span before, its **move in the ranking** (▲ / ▼ / new), calls, errors and error rate, cost, cache hit rate, its favourite model and a sparkline — and, for a key with a budget, how far into this month's budget it is; for a key with an expiry, the days left or "Expired". Calls **without a gateway key** (this computer's own agents, such as Cursor or Claude Code, going through the gateway with NovaDesk's local token) are left out unless "Include no-key calls" is on.
- **Details table**: gateway key → model, model → key, upstream account → model, agent → model; the picked range, today, 7 days and this month side by side, sortable.
- **Recent calls**: the range's newest 120 calls in a fixed-height box that scrolls, filterable by key; beside it, a weekday × hour heatmap.
- **Live view** ("Live", top right): refreshes every 5 seconds — today's tokens rolling up, tokens a minute over the last 5 minutes, the last hour by the minute, and new calls flashing in at the top of the list.

### Cost and health

- **Alerts at the top** (dismissable):
  - **Anomalies**: a key or model at 3× or more what it usually has by this time of day (against the mean of the 7 days before, each up to the same time; 100K tokens and a twentieth of today at least). Nothing is flagged when the 7 days before are empty.
  - **Budgets**: a key at 80% of its monthly budget, over it, or on pace to go over by the month's end.
  - **Upstream errors**: an upstream account failing a fifth or more of today's calls (10 calls at least).
- **Budgets & expiry**: "Budget & expiry" (top right) sets a monthly budget for everything, and **one for each key** (tokens, cost or both); its "Expiry" tab sets each key's last day. NovaDesk has no expiry for gateway keys, so this **only reminds, it turns nothing off**: from 7 days before, the top of the page, the leaderboard and the daily digest say so; once a key is past its day, disable or remove it in NovaDesk (Gateway › Gateway keys).
- **Errors and upstream health**: by upstream account or by model, the calls, errors, error rate (green / amber / red) and the errors over the range, beside the calls that failed lately.
- **Compare** (top right):
  - **Two spans**: the picked range against the span before, or against today, yesterday, 7 / 14 / 30 / 90 days, this month or last month: tokens, calls, cost, cache hit rate, error rate, tokens and cost per call, cost per million tokens, output share, and the keys and models that moved most.
  - **Two items**: two keys or two models side by side, with their trends overlaid.

### For fun

- **Recap**: the picked range as story pages — the total, the favourite model, the busiest day, the latest call at night, the dearest call, your "agent persona" — ending on a share card.

### Printing and export

- **Print**: seven printouts, each saved as a PNG or copied, each **for everything or for one key, one model, or both**: receipt, bill, share card, boarding pass, health report, certificate and desk calendar.
- **Bills by key**: in the Print menu, pick a month and get one bill per gateway key as PNGs, plus a summary CSV (token parts, calls, errors, cost) to split the cost.
- **CSV export**: the details table, with today, 7 days, this month and the picked range.

### Handy

- **Keyboard shortcuts**: `1`–`7` pick a range (today, 7 / 14 / 30 / 90 days, this month, all), `P` print, `L` live view on / off, `R` recap, `C` compare, `/` filter the details table, `?` list them all.
- **Remembered**: the metric, number units, budgets, how the leaderboard and the health panel sort, and live view on or off. The range and "Only" start fresh on every visit.
- **Daily digest**: every day, yesterday's usage (total and change, top keys and model, errors, keys near their budget or their expiry) posted to Feishu / Lark, Slack, WeCom, DingTalk, Discord or any endpoint that takes JSON. Set it up with the `digestWebhook` option below; "Daily digest" in the Display menu previews it and sends one now.

## How tokens are counted

Most of a coding agent's tokens are **its prompt read back from the cache**. Every call sends the whole conversation again, and the part the cache already holds is a "cache read": one call may have 84 fresh input tokens and 66K output, yet 10.7M cache reads.

- **Total tokens** (the default) = input + output + cache read + cache write: every token the model read or wrote. Each is billed (cache reads at a lower price); usage tools like ccusage total them this way.
- **In + out**: without the cache. NovaDesk's own Usage page and `novadesk usage` lead with this number (for example `5.1M tokens … cache read 33M`).

Switch between them at the top; the cards and the details always show all four parts.

## Units, currency and time zone follow NovaDesk's settings

The plugin reads NovaDesk's own settings (`novadesk settings list --json` first, else `settings.json`):

| NovaDesk setting | Effect |
|---|---|
| `chineseUnits` | 万 / 亿 when on, K / M / B when off — whatever the language |
| `currency` / `totalCurrency` | US dollars or yuan (at the rate NovaDesk keeps) |
| `timeZone` | Which midnight "today" and "this month" start from; empty means the time zone of the computer running NovaDesk |
| `lang` | The page's language |

The Display menu changes the units for the page; the plugin's options can fix them (below).

> **Mind the time zone on a server**: a server usually runs in UTC while you may be in Tokyo (UTC+9). With NovaDesk's `timeZone` unset, "today" starts at UTC midnight (9 a.m. in Tokyo) and won't match what you see locally. Run `novadesk settings set timeZone Asia/Tokyo` on the server, or set `"timeZone": "Asia/Tokyo"` in the plugin's options. The footer shows the zone in use and where it came from.

## Where the data comes from

1. First choice: `novadesk usage --csv --days N`, NovaDesk's own export of its ledger — the same counting and prices as NovaDesk, each row with the gateway key the call came with (`caller_key_id`, `caller_key_name`).
2. Without the executable, `~/.config/novadesk/usage.jsonl` directly. Gateway calls have no price there; their cost shows as "unpriced", not as zero.

The plugin only reads: it doesn't change NovaDesk's settings or ledger and reads no credentials. The one thing it sends out is the daily digest, and only once you set `digestWebhook`.

## Install

On the computer that runs NovaDesk (your own or a server), as the user that runs NovaDesk:

```sh
novadesk plugin add github:YyAdnBug/novadesk-key-usage
```

**Key usage** then shows up under Plugins in the sidebar. Update with `novadesk plugin update`. The repository ships the built `dist/`, so a server needs no Node build tools.

If the computer can't reach GitHub, or you'd like to check first, use the script in the repository: it finds novadesk, checks the user and tests the install afterwards:

```sh
git clone https://github.com/YyAdnBug/novadesk-key-usage.git /tmp/novadesk-key-usage
cd /tmp/novadesk-key-usage
CHECK_ONLY=1 bash scripts/install-on-server.sh   # check only, change nothing
bash scripts/install-on-server.sh                # install
```

In novadesk web the page reaches the plugin's service through NovaDesk (`novadesk.page.service`). The service listens on 127.0.0.1 only; no port needs opening. If the server's NovaDesk is too old to relay plugin services, open a tunnel: `ssh -L 3517:127.0.0.1:3517 <server>`.

## Options (Plugins › this plugin › Options)

```json
{ "port": 3517, "novadesk": "", "dir": "", "currency": "auto", "units": "auto", "timeZone": "auto", "allowHosts": "", "trustProxy": true, "digestWebhook": "", "digestTime": "09:00" }
```

- `port`: the local service's port, on 127.0.0.1 only.
- `novadesk`: the path to the novadesk executable; found by itself when empty.
- `dir`: NovaDesk's config directory, only for reading `usage.jsonl` and `settings.json` directly.
- `currency`: `auto` follows NovaDesk; or `usd`, `cny`.
- `units`: `auto` follows NovaDesk's Chinese-units switch; `zh` always 万 / 亿, `en` always K / M / B.
- `timeZone`: `auto` follows NovaDesk; or an IANA zone such as `Asia/Tokyo`.
- `allowHosts`: Hosts allowed besides 127.0.0.1, comma-separated (your own reverse proxy's name, say).
- `trustProxy`: accept requests NovaDesk's local proxy forwards (from 127.0.0.1 with `X-Forwarded-For`); novadesk web needs it.
- `digestWebhook`: where the daily digest goes; empty for none. A bot's webhook (https), its platform told by the address:
  - Feishu / Lark: `https://open.feishu.cn/open-apis/bot/v2/hook/…`
  - Slack: `https://hooks.slack.com/services/…`
  - WeCom: `https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=…`
  - DingTalk: `https://oapi.dingtalk.com/robot/send?access_token=…` (use a custom keyword such as "Key usage" in the bot's security settings; signing isn't supported yet)
  - Discord: `https://discord.com/api/webhooks/…`
  - Any other address gets `{"title": "…", "text": "…"}`.

  The webhook stays in the plugin's options: the page never sees it and it is never logged.
- `digestTime`: when to post each day, in NovaDesk's time zone; `09:00` by default. A failed post is retried every 15 minutes, its reason shown under "Daily digest".

## Stack and layout

The layout follows the React page plugins in [novadesk-community/plugins](https://github.com/novadesk-community/plugins): the host part in TypeScript, the page built with Vite, both into `dist/`.

- **Page**: React 19 + TypeScript + Vite, UI from [shadcn/ui](https://ui.shadcn.com) (Radix + Tailwind CSS v4, components generated by the `shadcn` CLI into `web/src/components/ui/`, one size down for a dense dashboard). Its theme follows the `--novadesk-*` colours NovaDesk's window passes in, light and dark.
- **Charts**: React + SVG components of its own (`web/src/charts/`), no chart library.
- **Printouts**: drawn on a canvas in `web/src/print/`; inside NovaDesk they are saved or copied through `novadesk.image.save` / `image.copy` (a sandboxed page can't download), opened on its own the browser does it.

```
src/            the host part (TypeScript, built by esbuild into dist/plugin.js)
  plugin.ts       NovaDesk's plugin entry: starts the local service
  server.ts       the local service: the page, the data, tokens, the sandbox's CORS, novadesk web's proxy
  source.ts       reads novadesk usage --csv or usage.jsonl
  settings.ts     reads NovaDesk's units, currency, time zone and language
  aggregate.ts    totals by time zone, window, dimension and filter; anomalies, failed calls
  range.ts        the picked range: presets, calendar days, how the chart is cut
  fun.ts          the year for the calendar and badges (/api/year), the live view (/api/live)
  digest.ts       the daily digest: its text, the platforms, posting
  shared/         shared by both: types, counting, number formats, time zones
web/            the page (React + shadcn/ui, built by Vite into dist/ui)
  src/lib/        the numbers, no React: trend, leaderboard, badges, savings, alerts, compare (all tested)
  src/print/      the seven printouts and the bills by key
page/           the launcher in NovaDesk's sandbox: reads the theme and port, then opens the local service
docs/           screenshots
tests/          vitest tests
```

## Development

```sh
npm install
npm run check                 # typecheck + tests + build
npm run build                 # build dist/
node dist/serve.js            # run on its own: http://127.0.0.1:3517/?lang=en
npx vite-node scripts/demo.ts 3518 en   # made-up calls (new ones keep coming), port 3518
```

Commit `dist/` with your changes: NovaDesk loads `dist/plugin.js` straight from the repository.

## License

[MIT](LICENSE)
