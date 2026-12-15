# Upstream

This package's code is ours. It started as a copy of the community package
[`@novadesk-community/opencode-workbuddy-auth`](https://github.com/novadesk-community/plugins/tree/main/packages/workbuddy)
and is now maintained here, on its own version line. Upstream stays the
reference: later fixes come from there, and this file says where we stand
against it.

The machine-readable form is [`upstream.json`](../upstream.json) (the base
commit, the upstream commits not yet ported, and when the list was last
checked). [`scripts/upstream.mjs`](../scripts/upstream.mjs) asks GitHub what
upstream has since the base and says which of those commits are not in the
list yet:

```sh
node scripts/upstream.mjs            # what upstream has that we don't
node scripts/upstream.mjs --json     # the same, machine-readable
```

It needs no token (GitHub answers 60 requests an hour without one); set
`GITHUB_TOKEN` for more.

## Where we started

| | |
|---|---|
| Upstream repository | `https://github.com/novadesk-community/plugins` |
| Path in it | `packages/workbuddy` |
| npm package there | `@novadesk-community/opencode-workbuddy-auth` |
| Base commit | `b9792be6201d73022b6aa93d8a5c230f4ac936a4` (2026-12-07) |
| Version there | 0.2.58 |
| Licence | MIT — the upstream package's authors, credited in [LICENSE](../LICENSE) |

Everything in `src/index.mjs`, `opencode.mjs`, `opencode2.mjs`,
`docs/REFUSED.md` and `tests/` was copied from that commit. The packaging
(`package.json`, `registry.json`, the README's structure, `LICENSE`, the
workflows, `upstream.json`, `scripts/upstream.mjs`) is ours, and so is the one
patch to the plugin's code: the expiry units, below.

This package's own version line starts at **0.3.0**: upstream's 0.2.x numbers
are upstream's, and this package has its own patch on top of 0.2.58, so the two
must not be read as the same thing.

## What we changed in the code itself

One patch, in `src/index.mjs`, with its own tests in `tests/expires.test.mjs`:

- **A refresh end in the wrong unit no longer signs the account out.** A stored
  `refreshExpiresAt` of `5183999000` — 60 days × 1000, which a file or an
  older importer can write where an epoch belongs — read as 1970-03-01, so
  `refreshable()` said the refresh token had ended, `fresh()` stopped
  renewing, and the 401 retry path said so too. `epochMs()` reads such a
  value with its unit or refuses it, `refreshEndOf()` lets the token's own
  claims settle what the file got wrong, and the import path uses both.

## Upstream commits not yet ported

Seven, from 0.2.59 to 0.2.65. `upstream.json` has the same list with the
files each commit touched.

| Commit | Date | Version | What it does |
|---|---|---|---|
| `87fed156` | 2026-12-09 | 0.2.65 | A revoked sign-in is said as one and not tried again (#2156): an empty 550 is asked about at the billing API, and a refresh token WorkBuddy turned away is kept, so the chat is not sent with a refused sign-in. |
| `8aed3259` | 2026-12-08 | 0.2.64 | A failed renewal whose token is kept is said in `app.log` (#2156). |
| `43a8d423` | 2026-12-07 | 0.2.63 | A renewal this host couldn't save is not traded for the token it spent (#332, #2156). |
| `6ccb2671` | 2026-12-07 | 0.2.62 | A renewal in a request is made under novadesk's renewal lock (#332, #2156): two hosts of one novadesk must not spend one refresh token twice, which revokes the account. |
| `f9e945a5` | 2026-12-07 | 0.2.61 | A model WorkBuddy says is offline (code 11166) leaves the list and the group fails over (#2158). |
| `07cfa665` | 2026-12-07 | 0.2.60 | WorkBuddy AI's `glm-5.3-flash` takes images (#2108). |
| `e24ac9d9` | 2026-12-07 | 0.2.59 | A check-in that got no answer leaves as a throw, whatever code Bun gave it (#2134). |

Four of the seven touch the renewal path, which is also where our expiry patch
sits: port them in that order, newest first, and let each one's own tests
come with it.

## How a port is done

Not a merge. Upstream's `index.mjs` is not this repository's file, and this
repository's file is not upstream's:

1. Read the upstream commit and the tests it added. The upstream commit
   message says what was measured and how — that is the evidence, and it
   belongs to whoever ports it.
2. Apply the change to `src/index.mjs` here, in this repository's own words
   and with this repository's own naming.
3. Bring the upstream test over as it is (its `../src/index.mjs` path is
   already this repository's layout), or write the test here if the change
   reads differently here.
4. Run the suite: `HOME=$(mktemp -d) bun test`. It must be green.
5. Take the upstream commit's entry into `upstream.json`'s `pending` list out
   (it has been ported), and say in this file what was ported and what was
   left out.
6. Bump this package's version. It does not have to match upstream's.

A commit that upstream reverts, or that this package already answers
differently, is not ported: it is noted here and left in the list.

## What is checked in CI

`bun test` under a throwaway `HOME` (the suite refuses a real one), then two
guards: the tarball ships exactly the seven files it should, and
`registry.json` is one novadesk reads whole. Nothing here checks upstream, on
purpose: upstream moving is not this package failing.
