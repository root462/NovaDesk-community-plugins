# novadesk-lobsterai-auth

[![npm](https://img.shields.io/npm/v/novadesk-lobsterai-auth)](https://www.npmjs.com/package/novadesk-lobsterai-auth)
[![CI](https://github.com/BowlongRise/novadesk-lobsterai-auth/actions/workflows/test.yml/badge.svg)](https://github.com/BowlongRise/novadesk-lobsterai-auth/actions/workflows/test.yml)
[![license](https://img.shields.io/npm/l/novadesk-lobsterai-auth)](LICENSE)

An **unofficial** NovaDesk / OpenCode provider plugin for **NetEase Youdao LobsterAI**
(有道龙虾).

LobsterAI's account restriction notice expressly warns against routing account credits
through third-party plugins. Using this plugin can result in account restrictions.

[中文](README.md) · [Changelog](CHANGELOG.md) · [Contributing](CONTRIBUTING.md) · [Issues](https://github.com/BowlongRise/novadesk-lobsterai-auth/issues)

Provider id: `lobsterai`. After sign-in, models appear as `lobsterai/<model>`.

## Features

- Browser sign-in through LobsterAI's own login page and a one-shot loopback callback.
- Manual callback URL paste sign-in (`method: "code"`) for Docker, remote servers, or isolated browsers where `127.0.0.1` cannot reach NovaDesk directly.
- Manual access/refresh token sign-in as a fallback.
- Live account model catalog from `GET /api/models/available`.
- LobsterAI `lobsterai_options` thinking levels, including the Kimi K3 contract.
- JWT-aware token renewal through `auth.refresh`.
- Credit usage that adds the plan pool and the campaign credits (daily check-in, gifts) together.
- Daily check-in through novadesk's `auth.checkin`, on demand or once a day.
- Multiple accounts through NovaDesk's account scope.
- Enterprise context headers when the sign-in response names an enterprise.

## Requirements

- NovaDesk, desktop app or `novadesk web`. The daily check-in uses `auth.checkin` and
  needs NovaDesk 0.1.1083 or later.
- A LobsterAI account; the free plan is enough. The LobsterAI desktop app is not
  required.
- Node.js 20.3+ only when working on the source or running the tests.

## Install

Make sure the account works on [LobsterAI](https://lobsterai.youdao.com/) first, then:

```bash
novadesk plugin add novadesk-lobsterai-auth
```

Or install straight from GitHub, without npm:

```bash
novadesk plugin add github:BowlongRise/novadesk-lobsterai-auth
```

```bash
novadesk plugin login lobsterai
novadesk provider test lobsterai
novadesk quota
```

## Endpoints

```text
https://lobsterai-server.youdao.com/api/proxy/v1/chat/completions
```

Requests carry the account's Bearer token, LobsterAI client headers and
`x-lobster-session-id`.

## Notes

- Not affiliated with NetEase Youdao.
- LobsterAI's model API is not a documented public API and may change.
- Tokens are stored by NovaDesk in `plugin-auth.json`; the plugin never reads the
  LobsterAI desktop app's database, cookies or credential files.
- LobsterAI's `yd-fast` / `yd-ultra` entries are server-side virtual presets
  that must be resolved per session, so this plugin lists real models only.
- The plugin talks only to LobsterAI's own servers (`lobsterai-server.youdao.com`,
  `api-overmind.youdao.com`, `lobsterai.youdao.com`). It carries no telemetry and
  sends nothing anywhere else.

## Daily check-in

The plugin implements novadesk's `auth.checkin` hook against LobsterAI's own
activity endpoints:

- Manually: `novadesk accounts checkin` (or the check-in button on the account
  card) runs one now.
- Automatically: turn daily check-in on in Settings › Usage › Plugins and novadesk
  calls it once a day per account.

It reads `GET /api/client-activities/slot` for the current activity,
`GET …/context` for today's state, and posts `…/actions/check_in` when the day
is still unclaimed. The outcome maps to `claimed` (with this run's credits and
streak), `done` (already claimed, no repeat request), `inactive` (no activity,
ended, or not a daily check-in) or `failed` with `signIn: "expired"`.

`until` is the next midnight in the activity's own timezone (`Asia/Shanghai` for
LobsterAI), so novadesk asks again then instead of guessing from the local clock.
LobsterAI's one-off "startup credit" activity is not part of the check-in hook.

## Credits

LobsterAI splits credits in two, and the plugin reads both:

- `GET /api/user/quota` — the plan's own pool (300 `freeCreditsTotal` on the free plan).
- `GET /api/user/profile-summary` — `creditItems` lists each source (new-user gift, daily
  login reward, …) with its expiry, and `totalCreditsRemaining` is the sum.

The account card shows one row per source and takes the balance from
`totalCreditsRemaining`: a 300 gift plus 100 a day of check-in is 500 after two days.
Reading `/api/user/quota` alone misses the campaign part.

## Relation to Providers Hub

`novadesk-providers-hub` in the NovaDesk plugin market also covers the LobsterAI
channel (provider id `hub-lobsterai`) with the same sign-in flow and model
endpoint. It differs from this package in that:

- it is an eleven-channel hub; this package is LobsterAI only, so upgrades and
  debugging are independent;
- this package sends LobsterAI's `lobsterai_options` thinking levels and follows
  Kimi K3's fixed request contract, which the hub does not;
- this package adds the plan pool and the campaign credits together, which the
  hub's LobsterAI entry has no usage hook for;
- this package runs the daily check-in (`auth.checkin`), which the hub's
  LobsterAI entry does not;
- this package sends `X-LobsterAI-Account-Mode` / `X-LobsterAI-Enterprise-Id`
  when the sign-in response names an enterprise.

Both sign in to the same channel with the same account, and share one credit pool.

## FAQ

**Can't find the plugin in NovaDesk's search?** npm's search index lags behind new
packages; install it by name: `novadesk plugin add novadesk-lobsterai-auth`.

**Signed in but no models?** The plan may expose none right now, or
`/api/models/available` failed; the plugin falls back to its built-in snapshot and
refreshes on the next sign-in.

**The credit balance is lower than in LobsterAI?** Versions before 0.2.1 read only
`/api/user/quota` and missed the check-in and campaign credits. Update to the latest
release, see [CHANGELOG.md](CHANGELOG.md).

**Check-in didn't claim anything?** An activity that has not started or has ended
returns `inactive` and is not retried that day; an expired sign-in returns `failed`.

## Development

```bash
git clone https://github.com/BowlongRise/novadesk-lobsterai-auth.git
novadesk plugin add ./novadesk-lobsterai-auth
npm test
npm run check
```

See [CONTRIBUTING.md](https://github.com/BowlongRise/novadesk-lobsterai-auth/blob/main/CONTRIBUTING.md)
for the release process.

## License

MIT.
