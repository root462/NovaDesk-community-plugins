# Native LMM provider for NovaDesk

The `./novadesk` entry uses `client_id=lmm-novadesk` and an independent installation,
grant and finite budget. It does not read OpenCode, Pi, CC Switch or browser
credentials. The existing default OpenCode entry remains separate.

Build this package, then install the explicit entry in the intended NovaDesk instance:

```sh
npm run build
novadesk plugin add /absolute/path/to/opencode-lmm-auth/dist/novadesk.js
novadesk plugin login lmm-novadesk
```

Use NovaDesk's plugin options to set `issuer` when connecting to a different trusted
HTTPS Core. Core must explicitly enable the NovaDesk budget ceiling, managed refresh
recovery keyring, model gateway and database permissions before advertising it.
The browser consent page selects a finite budget and groups; a copied API key is
not a native NovaDesk authorization.

`auth.usage` reads the current grant's consumed, reserved and remaining credits.
This is a lifetime authorization budget, with no invented daily or monthly reset.
Unavailable or inconsistent evidence produces an error and no usage window.

Before each rotation, the plugin persists one random operation ID under
`$XDG_STATE_HOME/lmm-novadesk/refresh` (or `~/.local/state/lmm-novadesk/refresh`).
On POSIX, directories are mode 0700 and records are mode 0600; symlinks are refused. Records
contain no tokens. A lost response, host save failure or restart reuses that same
operation for up to 600 seconds; it never generates a second operation for the
same refresh token. Requests using an unresolved old token remain blocked.
After the recovery window expires, reconnect the account. NovaDesk owns the
account-level credential store and saves refreshed credentials to that account.

On Windows, the journal uses the current Windows SID and a protected DACL that
grants access only to that SID. It supports local fixed NTFS volumes and requires
the .NET Framework runtime. The package includes a precompiled helper using the
standard Win32 security APIs, its source, and a build receipt that records the
compiler, references, and executable digest. A missing or blocked helper is an
error; it does not fall back to POSIX mode bits or bypass a host policy.

New directories and records receive their private security descriptor when they
are created. Existing unsafe ownership, ACLs, reparse points or records are refused
without changing them. Inspect such a failure before choosing fresh state and
signing in again; never discard old markers to retry the same refresh token.
Windows uses exclusive creation, explicitly flushes file buffers and applies the
same 600-second checks when reusing an existing record. It does not issue the POSIX
directory-fsync operation. Actual host restart and sudden-power-loss durability
remain separate validation boundaries, as do browser consent and full Core acceptance.

The protocol target is NovaDesk `0.1.2512`, upstream commit
`7da5b34aa497858bef9b6823a72d499ab375e055`. This entry implements the documented
provider lifecycle; it does not copy upstream NovaDesk implementation code.
Local hook tests and actual host loading are distinct from full Core/PostgreSQL,
trusted TLS, browser consent, crash recovery and physical-client acceptance.

Run `node --experimental-strip-types --test test/novadesk.test.ts` for the focused
hook and local callback tests, and `node scripts/test-novadesk-host.mjs` after
building for an isolated real-host loading check. Neither uses production
accounts or makes paid model calls.
