# Usage states for novadesk

A page for [novadesk](https://usenovadesk.ai) that puts every account's allowance in one
table and **colours each row by its state**: green is at work, red has a window it
can't spend used up, white is switched off — and it shows a **Zhipu / Z.ai team
plan's own quota**, which novadesk's Usage page shows as the personal plan's.

## Why

A GLM Coding Plan bought by a team is served by a key of the team's project. That key
answers the personal quota query too — with its member's own plan's token windows —
and novadesk asks the team query (`type=2`) only when the personal one comes back
empty. So for a team's key the Usage page shows the person's windows, not the team's
credits: one team key reads as used up for the week while its team has nearly all
of its credits left, and another reads as half left while its team has almost none.

This page asks the team query itself for every provider that names its team.

## What it shows

- **A row an account**: the provider (and the account, when it has several), its
  plan, and a column per window length — 5 hours, 7 days, a month — with the share
  **left** over a bar, and when it starts again.
- **Drawn as novadesk's own Usage table is**: its rules, its provider marks, its
  type, and its accent — the colours are the window's own, as novadesk computed
  them, whichever accent was chosen in Appearance.
- **A row's ground is its state**, the alarm first:
  - green — on, with something left; its dot breathes, a light seen on;
  - red — a window that stops the account is at 0%, and its reset hasn't come;
    whatever the switch says;
  - white, the name greyed — switched off. A switched-off key whose Zhipu plan
    can be read still shows its windows;
  - white, with the reason — the reading failed (a sign-in to do again, a key refused).
  Windows that don't stop the account — the month's MCP calls, credits, a wallet's
  balance — never turn a row red.
- **A team plan** carries a `Team plan` badge, the team's five-hour and weekly
  credits (what's left of what), and the plan `GLM Coding Team`. Resting on the
  badge tells what novadesk's own page shows for the same key.
- **A provider with several accounts** is one row, as its worst account, with the
  mean of each column; click it to unfold the accounts.
- The heading counts accounts by state; the page reads again every minute while it
  is open, and **Refresh** asks Zhipu again at once.

## Install

Needs novadesk **0.1.1996** or newer (the first with a page's local service).

```sh
novadesk plugin add github:Ak47EveryDay/novadesk-usage-states
```

or in novadesk: Plugins → add a plugin → the repository above. The page is then under
**Plugins** in the sidebar. To run it from a folder instead, as OpenCode does:

```sh
novadesk plugin add ./novadesk-usage-states
```

### Naming a team

Nothing to fill in on this page. In novadesk, open the Zhipu or Z.ai provider whose
key belongs to a team and give the team's **organization and project** IDs (the
fields novadesk shows for such a key; they are kept as `zhipuTeam` in
`providers.json`). This page reads them from there.

### Options

| Option | Default | What it does |
| --- | --- | --- |
| `port` | `3462` | The port the page's service listens on, on 127.0.0.1. Change it if another program holds it: `novadesk plugin options novadesk-usage-states '{"port": 3463}'` |

## How it works

novadesk runs a plugin's page in a frame that can reach no network and read no file,
and its bridge gives a page no allowance readings. So the page can't ask Zhipu
itself: the plugin has a **host part** (its `main`), which novadesk's plugin host —
the one process it already runs for plugins — starts for the page, on
`127.0.0.1` alone. It is a single Node http server in the plugin's folder, not a
separate program to install or run: novadesk starts it with the plugin and stops it
with novadesk, and `novadesk plugin rm` takes it away.
Nothing in it holds a novadesk update back: novadesk ends the host before it runs
its new version, and the next one starts the service again. Should the port
still be taken as the host starts — by the host novadesk is retiring — the
plugin is loaded all the same and takes the port once that one lets go of it.

The host part:

1. reads `providers.json` in novadesk's config folder — which providers name a team,
   which are switched off —, the mark novadesk's own Usage page gives each of them
   (its `quotas.json`, the last readings) and the readings novadesk's gateway last made
   (`/v1/novadesk/quotas?kept=1`, kept readings: no vendor is asked through novadesk);
2. asks Zhipu's usage API for the keys that name their team — `GET /api/monitor/usage/quota/limit?type=2`
   on the key's own site (`open.bigmodel.cn` or `api.z.ai`) with the team's
   organization and project in two headers, once a minute at most per key;
3. gives the page the figures.

The look is novadesk's own. `ui/style.css` carries the rules that draw its Usage
table as they stand, and `ui/icons` its provider marks, both taken from novadesk
0.1.6167 (MIT; the notices in `LICENSE` say which parts). Before the frame goes
to the service, it reads the window's theme off the bridge, and the address it
goes to carries the colours the window computed; the page draws with those.

**No key reaches the page.** The key and the team's IDs stay in the host part; the
page is told parsed windows and names only, in an allow-list. The service answers
only this computer, checks `Host` (so a page from another site rebinding a name to
127.0.0.1 is refused), and wants a key of its own on every route, made at each
start and given only to the page. Nothing is written anywhere.

The only requests that leave this computer are the two to Zhipu's usage API.

## What it doesn't do

- **It doesn't change how novadesk routes.** novadesk's own routing goes by its own
  reading of a team key — the personal plan's windows — so a team key novadesk reads
  as used up is still held by novadesk, whatever this page shows. To have novadesk
  itself read a team's quota is a change in novadesk's provider code, not a plugin's.
- A provider with **several keys** is left as novadesk shows it: its cards are told
  apart by a name of the key this page can't remake.
- A switched-off provider of **another vendor** has no reading: novadesk reads nothing
  of a provider that is off, and only Zhipu's and Z.ai's usage API is asked here.
  Its row says that it is off.
- The Usage page itself isn't restyled: novadesk's own pages are closed to a plugin's
  styles, which is why this is a page of its own.

## Developing

```sh
npm test          # node --test, with Node 20 or newer; bun test runs the same
npm start         # the page's service by itself: http://127.0.0.1:3462/?lang=zh&theme=dark
```

`lib/zhipu.mjs` asks and reads Zhipu's usage API as novadesk's own provider code does
(`internal/provider/planquota.go` and `zcode_team.go`); `lib/state.mjs` gathers the
rows; `lib/server.mjs` is the service; `page/` is what novadesk serves (it only sends
the frame to the service, with the window's language and theme); `ui/` is the page.

To try a change in novadesk without touching your own, turn the plugin off and on in
Plugins (each `novadesk` command in a terminal loads a folder as it is now).

---

## 中文说明

把所有账号的额度画成一张表，每行按状态着色：**绿色**在用，**红色**有用尽的窗口（以告警优先，不管开关），**白色**已关闭或读不到。并且显示**智谱 / Z.ai 团队套餐的真实额度**。

原因：团队套餐的 Key 也会应答个人额度接口，novadesk 只在个人接口没答时才去问团队接口，所以团队 Key 在 novadesk 的用量页上显示的是个人的 token 窗口，不是团队的积分。

- **装**：`novadesk plugin add github:Ak47EveryDay/novadesk-usage-states`（需要 novadesk 0.1.1996 以上），页面在侧栏「插件」下。
- **指定团队**：在本页不用填任何东西。在 novadesk 里打开对应的智谱 / Z.ai 供应商，填上团队的**组织 ID 和项目 ID**（即 `providers.json` 里的 `zhipuTeam`），本页会读取。
- **安全**：Key 和团队 ID 只留在 novadesk 插件宿主的进程里，不交给页面；发出的请求只有到智谱额度接口的查询，不写任何文件。
- **不影响 novadesk 更新**：novadesk 更新前会先收掉插件宿主，新版起来后再把本插件的服务拉起来；服务只在 127.0.0.1 的一个端口上监听，不占网关的任何请求。
- **样子**：和 novadesk 自己的用量表一致（照搬它的样式规则和供应商图标），进度条用窗口的强调色；如果你在 novadesk 里换过强调色，这里跟着变。
- **数字是剩余**：和智谱控制台一样写「剩 X%」，条的长短也是剩余（novadesk 自己的用量页默认写已用）。
- **做不到的**：本页只负责显示，不改变 novadesk 自己的路由——novadesk 仍按个人套餐的读数判断团队 Key 能不能用。

## Licence

MIT. Parts of it are from [novadesk](https://github.com/yetone/novadesk), under its
MIT licence; `LICENSE` says which.
