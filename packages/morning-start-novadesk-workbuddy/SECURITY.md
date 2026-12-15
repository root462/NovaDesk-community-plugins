# Security

This plugin signs in to WorkBuddy with your own account, so it does handle
credentials: an access token, a refresh token, an API key, or the sign-in file
WorkBuddy desktop keeps. What it does with them is the whole of the security
surface, and it is small on purpose:

- Tokens live in novadesk's own `plugin-auth.json` (mode 600), in the same place
  novadesk's built-in providers keep theirs. Nothing is copied anywhere else.
- The desktop sign-in file is **read** on each request and never written back.
- Every request goes to the account's own WorkBuddy endpoint
  (`copilot.tencent.com`, `www.workbuddy.ai`, or the enterprise host WorkBuddy
  names for the account), and to nothing else.
- No token, conversation or account name is logged, and none is sent outside
  the request it signs.

## Reporting a problem

Do not open a public issue with a token in it. Use GitHub's private reporting
on this repository (**Security → Report a vulnerability**), or open an issue
that says only what broke and asks for a private channel; the maintainers will
move it. If you already pasted a token somewhere public, sign that account out
in WorkBuddy and sign in again: the plugin renews a sign-in from the new one.

## What is not this plugin's problem

A vulnerability in novadesk itself, in WorkBuddy's API, or in the community
package this one is maintained from (`@novadesk-community/opencode-workbuddy-auth`)
belongs to those projects respectively; `docs/UPSTREAM.md` says exactly which
files here come from upstream, and they are reported upstream.