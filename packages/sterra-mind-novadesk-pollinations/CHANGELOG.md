# Changelog

One entry per version, newest first.

## 0.4.0 - 2026-12-09

Promoted from 0.4.0-beta.2 after a day of use with no problems. Published under
the `latest` dist-tag; identical code to 0.4.0-beta.2.

## 0.4.0-beta.2 - 2026-12-09

Fix: a model whose pricing object carries only `currency: "pollen"` and no token
price fields (12 of 307 chat models on 2026-12-09) was wrongly badged free, because
missing price fields were treated as zero. Missing prices now read as unknown and
keep `free: false`; only explicit zero input, output and cache-read prices badge a
model free.

## 0.4.0-beta.1 - 2026-12-09

Test release for the 0.4.0 line, published under the `beta` dist-tag. Install with
`novadesk plugin add @sterra-mind/novadesk-pollinations@beta`; `latest` still points at
0.3.1 until 0.4.0 is promoted.

- Free badge means a zero Pollen price (the vendor `paid_only` flag says which wallet
  may pay, not whether a call costs Pollen).
- The account id is the GitHub username, so signing in again is the same account.
- The repository uses a root layout, so `novadesk plugin add github:sterraMind/novadesk-pollinations` works.
- Releases use dist-tags: prereleases under `beta`, stable versions under `latest`.

## 0.3.1 and earlier

0.3.1 (2026-11-19) and 0.3.0 predate this changelog. 0.3.0 removed the daily check-in.
