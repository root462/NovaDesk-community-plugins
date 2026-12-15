# Zhihu Search · novadesk plugin

[中文](README.md)

Bring Zhihu search into [novadesk](https://github.com/yetone/novadesk)'s web search,
so coding agents (Codex, Claude Code, and others) can look things up on Zhihu when needed.

## What is Zhihu?

Zhihu (知乎) is China's largest Q&A community — questions, answers, and long-form
articles, broadly similar to Quora but with a much larger Chinese-speaking user base.
Most of its content is in Chinese. This plugin exposes two of Zhihu's official
open-platform search APIs to novadesk: site search (within Zhihu) and web search
(across the whole web, filterable by site and publish time).

## What it provides

Two search entries, listed under **Settings → Models → Web search**:

| Entry | Searches | Max results |
| --- | --- | --- |
| Zhihu Search | Within Zhihu: questions, answers, articles | 10 |
| Zhihu Web Search | The whole web (filterable by site and publish time) | 20 |

## What you need: an Access Secret (sign in once)

Log in to the [Zhihu Open Platform](https://developer.zhihu.com/) and create an
**Access Secret** in your personal center.

After installing the plugin, add a Zhihu account on novadesk's **Providers**
page and sign in with that Access Secret once. Both search entries share
this one account — there is no need to enter the secret per entry.

- Before real-name verification: 10 requests/day; after verification: 5,000/day
  (Zhihu trial quota; a separate plan is needed once the trial ends)
- Site search and web search have separate quotas; your personal center shows
  the exact numbers
- Remaining quota is shown on the Zhihu account card on the Providers page,
  and the `novadesk quota` command shows it too. It is not shown in the search
  keys list (novadesk currently shows quota there for Tavily only)

> Changed in 0.2.0: the sign-in flow changed. Entering the secret in each of
> the two search entries (the 0.1.0 way) no longer applies — sign in once to
> the Zhihu account on the Providers page; any secret entered in a search
> entry before is ignored.

## Install

```sh
novadesk plugin add github:baiz329/novadesk-zhihu-search
```

Or add the repository address from the plugins page in novadesk.

Then add a Zhihu account on the **Providers** page and sign in with the
Access Secret once. After that, check under **Settings → Models → Web search**
that both "Zhihu Search" and "Zhihu Web Search" are enabled.

## How to use

After entering the secret, move Zhihu to the top of the search list and ask
the agent a question that needs web search. If Zhihu results show up in the
answer, it works.

Searches are tried in list order: if Zhihu rate-limits or rejects the key,
novadesk automatically falls through to the next search source instead of
getting stuck.

## How it works

Each search sends one GET request to Zhihu with
`Authorization: Bearer <Access Secret>` and a per-second timestamp header
`X-Request-Timestamp`, and hands the returned titles, summaries, and links to
the model. Zhihu's error codes are translated to HTTP statuses: rate limit
(30001) becomes 429, auth failure (20001) becomes 401.

## FAQ

- **No Zhihu results**: make sure the plugin is enabled, the built-in
  "Web search" plugin under **Settings → Plugins** is also on, and the Zhihu
  account on the Providers page is signed in.
- **401**: the secret is wrong or expired — create a new one in your Zhihu
  personal center and sign in again on the Providers page.
- **429**: today's quota is used up — wait until tomorrow, or sign in with
  another secret.
- **Plugin won't install**: make sure the repository is public and
  `package.json` is at its root.
- **How much quota is left?** Check the Zhihu account card on the Providers
  page, or run `novadesk quota`. You can also check your
  [Zhihu personal center](https://developer.zhihu.com/profile), or call
  `GET /api/v1/quota` with your Access Secret (it costs no quota).

## Notes

- Zhihu's content is overwhelmingly Chinese; results are most useful for
  questions about Chinese-language topics, products, and communities.
- The search APIs return titles, summaries, and links only — not full article text.

## Privacy

- Your Access Secret stays in novadesk on your own machine. It is only ever sent
  to Zhihu, never to anyone else.
- Search queries are sent to Zhihu (otherwise searching is impossible); novadesk
  masks them in its logs.
- This plugin collects and uploads nothing, and stores no data locally.

## License

MIT. Anyone may use, copy, modify, and distribute it freely, including for
commercial purposes, provided the original copyright notice and license text
are kept. The software is provided "as is", without warranty of any kind.
See [LICENSE](LICENSE) for the full terms.
