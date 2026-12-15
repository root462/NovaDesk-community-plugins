# Native NovaDesk runtime

`upstream.lock.json` is the source/version owner. It pins the NovaDesk host, the upstream provider packages and Bun archives together. `PluginInstallation`
verifies the packaged files and installs an immutable tree; `launcher.mjs` owns
the exclusive OS lease for native plugin-auth. Credentials are never written by
the Dart UI, the model bridge, or a second supplier adapter.

Before starting Bun, `pluginHostEnvironment` supplies the OS manual HTTP/HTTPS proxy when
the process has no explicit proxy environment. macOS reads `scutil --proxy`;
Windows reads the current user's Internet Settings. Loopback and existing/system
bypass entries remain direct. This follows NovaDesk's `internal/netproxy` startup
contract and `internal/plugin/host.go` environment mapping (MIT, version owned by
`upstream.lock.json`). Proxy variables are passed only as `NOVADESK_*_PROXY`, so the
pinned host owns direct/LAN routing as well as forwarding. A proxy change takes effect after
restarting LoongPass. PAC evaluation and SOCKS-only system settings require an
HTTP proxy endpoint; this bridge does not implement either mechanism.

The pinned WorkBuddy plugin keeps what a run learned for the next in a
state file: the salt of its conversation ids and, as digests, the system
prompts and models WorkBuddy answered in a moved shape; and, per site, the
models WorkBuddy said are offline and when it said so, which stay out of that
site's model lists for a week or until one is answered again. It names that
state file `OPENCODE_WORKBUDDY_STATE`. LoongPass points it into the private
runtime directory, beside `plugin-auth.json`, so an OpenCode or novadesk run of
the same plugin neither reads nor writes it. The file holds no credential.

A native model hook can report plan-restricted IDs and display names alongside its callable list. The TRAE adapter derives both from the same authenticated catalog and plan read. The host sends the restrictions to the desktop account snapshot separately, so only eligible models enter native routing or client discovery.

The external `bridge/` is a native NovaDesk plugin. Each local account grant exposes
its original native model metadata and API model ID. NovaDesk's internal request
context is captured before its host removes private headers, then carried through
the local `/plugin/fetch` envelope. Neither boundary converts supplier requests
or adds client-specific prompts. External NovaDesk owns routing/groups/recovery;
LoongPass owns grant admission, persistence, scheduling and App activation. Models
that give neither text nor an image (video, speech and transcription; MiniMax
0.2.18 lists `MiniMax-Speech` and `MiniMax-Transcribe`) stay out of model-grant
discovery/admission while native NovaDesk polling lacks model/SDK context. Native
POST bodies remain opaque.

Public discovery contains one flat native Auto group and only the concrete groups
the user explicitly publishes. The provider's account-scoped native metadata is
kept unlisted for protocol conversion and native account allowlists. Auto
participation and publication are separate persisted choices. The model owner
orders each group's members by model priority and exact account-credit expiry;
the connection owner schedules changes at expiry/reset boundaries even without a
new usage response. Native session affinity, recovery and failover remain NovaDesk's.

## Updating

Review upstream changes first, choose explicit commits, update the lock, then run:

```sh
python3 tool/plugin_sources.py --sync --novadesk /path/to/novadesk --plugins /path/to/plugins
python3 tool/check.py
```

The script reads fixed Git objects and replays the reviewed patches. It never
advances an upstream branch. Verification reverses the patches and checks the
exact original hashes, in addition to checking every effective file/package. Each file declared by a package must also
have a source hash; mere presence on disk is insufficient.
An upstream update must pass native factory, auth, usage, check-in, stream, tool,
bridge and migration contracts before real-client acceptance and packaging.
Do not automatically update packages at application startup. Source alignment is done by the
daily upstream sync in the LoongPass workspace, which follows the steps above unattended and
merges only after its test gates pass (see `upstream/SYNC.md` there).

## Local source changes

The patch list in the lock is ordered. These changes live in their owning native
component; they are not duplicated as client or Dart protocol workarounds.

| Patch | Purpose and removal condition |
| --- | --- |
| `account-profile.patch` | Read the selected MiniMax, WorkBuddy, TRAE or ZCode profile and return contact fields only for the matching UID. BigModel sign-in also retains the masked phone from its customer profile when its customer ID matches the OAuth link. Retire when the pinned host and providers supply that hook. |
| `workbuddy-local-ledger.patch` | Scope native WorkBuddy ledger and routing reads to the private host directory. The external gateway records LoongPass grants under a different provider. Retire when upstream supports this explicit isolation. |
| `workers-ai-allowance.patch` | Restrict requests to the confirmed Workers Free account and verified Llama IDs. Report the UTC daily allowance from analytics. Keep numeric text deltas and text-only tool turns valid. Retire when upstream provides equivalent plan checks, usage and wire compatibility. |
| `inkstone-chat.patch` | Use existing API keys, live per-key chat discovery and native SystemOne. Handle structured image metadata and clear refused or empty snapshots. LoongPass checks the signed provider list and exact request ID before dispatch. No browser session, key management or reward hook. |
| `personal-plan-hours.patch` | Carry the local application's spending deadline through each ZCode model request. Refuse new POSTs to the published BigModel and Z.ai Anthropic Coding Plan endpoints after the cutoff, including delayed sends. Review the endpoint match when updating the pinned provider. |
| `browser-authorization-timeout.patch` | The desktop passes its browser sign-in deadline to MiniMax, TRAE, WorkBuddy and ZCode. The host forwards MiniMax's effective device code expiry so a user can request a fresh code if verification takes longer. Retire when the pinned host and providers support the same wait policy and expiry information. |
| `plugin-identity.patch` | Persist verified Loomy UID and region/profile-qualified ZCode identity and region-scoped Start Plan slots shared by the same regional UID across profiles/devices. Remove when upstream preserves those identities under same-name accounts. |
| `plan-wallet-scope.patch` | Preserve plan names on ZCode gift windows and carry the provider's verified wallet scope for WorkBuddy personal balances, Loomy and ZCode Coding Plan windows. Shared or unverified balances cannot establish a cross-login total. Retire when upstream exposes these facts. |
| `usage-precision.patch` | Preserve exact MiniMax/TRAE quantities and Loomy explicit balances. TRAE enterprise currency/credit quantities and ambiguous seat ownership remain native usage facts; Loomy spent/percentage calculation is now entirely upstream. Remove when native outputs pass the absolute-value corpus. |
| `credit-ledger.patch` | Retain dated native credit batches, date precision and Loomy read-only debit history. Use reconciled MiniMax balances and closed Loomy funding cycles for settlement. Remove when upstream publishes equivalent batch and ledger evidence. |
| `host-usage.patch` | Keep unknown quantity fields distinct from zero. Remove when upstream normalizes those fields without fabricating numbers. |
| `host-auth-snapshot.patch` | Read credential snapshots through native recovery/known-state semantics. Remove when upstream exposes an equivalent read-only snapshot RPC. |
| `host-account-catalog.patch` | Support local-only discovery of provider capabilities and listing one verified account per scheduled job, including exclusion of quarantined slots before model or renewal hooks. Remove when upstream supports targeted account listings. |
| `host-api-identity.patch` | Supply scoped API account identity separately from untouched native prompt inputs. Remove when native API registration supports the equivalent contract. |
| `checkin-status.patch` | Optional read-only status hook, native campaign scope and expected-scope binding. Remove when upstream supplies equivalent receipt evidence and mutation boundaries. |
| `zcode-binding.patch` | Optional target reauthorization and reward-context hooks; preserve device and reject stale/wrong identities before save. Remove when native contracts support these operations. |
| `loomy-models.patch` | Preserve complete live native model shapes, reasoning tiers/defaults and request levels. Remove when upstream retains these catalog/wire facts. |
| `zcode-response.patch` | Await native JSON model naming before restoring tool names. Remove when upstream composes both transforms for gift JSON and SSE replies. |
| `workbuddy-usage.patch` | Give admitted routing refusals the exact requested account identity. Remove when upstream composes case-insensitive trace matching with free-window accounting. |
| `workbuddy-desktop-identity.patch` | Bind desktop reads and recovery to the saved UID/domain, while allowing same-account rotation. Remove when upstream enforces the same account boundary. |
| `model-quota-expiry.patch` | Preserve the expiring daily wallet amount and model-specific remaining quota. Remove when the provider returns both for all supported windows. |
| `host-claim-receipt.patch` | Preserve the provider’s confirmed credit expiry and whether a closed campaign dispatched a claim. Remove when the upstream host carries those receipt fields. |
| `trae-enterprise-billing.patch` | Keep TRAE CN enterprise seat traffic on the enterprise billing gateway. Remove when a seat refusal reliably stays within that entitlement. |
| `workbuddy-renewal.patch` | Schedule renewal of browser-owned grants through the native host before an idle refresh grant is revoked. Remove when the provider and host expose the same renewal deadline. |
| `zcode-desktop-owner.patch` | Admit a desktop paid key only when its official regional account ID matches the selected user. Older unbound grants require confirmation through official sign-in. Remove when upstream proves the same account ownership across cached profiles. |
| `zcode-installed-device.patch` | Reuse the installed desktop device on first browser authorization. Remove when upstream reads that device on this path. |
| `zcode-device-ownership.patch` | Match sign-ins under the native credential lock, bind browser and desktop grants to official devices, and reject conflicting active ownership. A sign-in lands on the account the plugin says is the same one (`auth.same`, which WorkBuddy declares by uid and enterprise), however that account is named, and an account added twice before goes with it; the account a sign-in was started for (`again`) is kept first. Revisit when upstream enforces equivalent binding rules. |
| `zcode-gift-units.patch` | Preserve the official gift unit, measured remaining amount and deadline. Remove when upstream keeps those fields and distinguishes a missing usage reading from zero. |
| `zcode-account-limit.patch` | Preserve the established limit of two simultaneous accounts using the native package setting. Revisit when the official service publishes a supported account concurrency policy. |

Optional host hooks affect account management only. The native inference recovery
policy is preserved. Unknown reward writes remain durable: status reads cannot
infer receipt from balance alone. Only a matching official, bound campaign scope
can reconcile an uncertain generic claim. ZCode has one activity journal per
official region/UID across personal/team profiles and devices. Its richer
activity/captcha transaction remains a LoongPass feature.

The TRAE package now supplies settled per-turn billing directly. The build-only ZCode browser-authorization patch keeps encrypted desktop accounts on the official browser path. It is excluded from the installed runtime.

## Official desktop credential formats

ZCode enc:v2 desktop credentials are outside the adopted plugin's import
capabilities. The upstream plugin detects this format and directs the user to official browser authorization;
existing usable grants are preserved. LoongPass does not import internal official
cipher services, add OS key-store ownership, or raise the dormant native switch
version gate. See the 2026-11-12 upstream verification record.

## Migration and verification boundaries

Migration freezes and reads back the old private documents, prepares any required
native grants, retires old credential writers, then imports through the native
host. Retry preserves an already rotated native grant. Unknown legacy refresh
state is quarantined, and original backups stay available for rollback review.

Synthetic credentials and responses are used in repository tests. Tests do not
prove real quota receipt, a successful official-client account switch, or a
particular live model/client combination; those are recorded separately in the
verification documents. Keep real prompts/responses and all credentials outside
the repository.
