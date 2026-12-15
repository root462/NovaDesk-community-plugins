# LoongPass for NovaDesk

[LoongPass](https://loongpass.com) is a desktop application for AI-platform accounts
and credits. This plugin connects a running local LoongPass application to NovaDesk.
Every prompt and reply for this provider passes through that local application.

LoongPass 1.0.8-beta.88 bundles `@sailing-loong/novadesk-bridge@0.2.4`. The
desktop app and plugin have independent version numbers. This bridge uses native
public groups for Auto and explicit model publication; older published packages
retain their release's behavior. See the [publication verification](https://github.com/SailingLoong/LoongPass/blob/v1.0.3/docs/verification/2026-11-17-model-publication.md)
and [earlier compatibility record](https://github.com/SailingLoong/LoongPass/blob/v1.0.3/docs/verification/2026-11-16-stable-1.0.1.md) for scope.

## What LoongPass provides

- Multiple accounts across supported platforms, official authorization and saved
  identities, with credentials retained by the local application.
- Start assisted check-in in LoongPass for the accounts you select. LoongPass
  records the provider's receipt and keeps uncertain claims for verification.
- Balances, reward history and remaining-credit expiry from official interfaces.
  In **LoongPass Auto**, **模型优先** follows the NovaDesk display order, then prefers
  accounts with sooner-expiring credit for that model. **积分到期优先** starts
  with the soonest-expiring credit a candidate can spend. The NovaDesk order
  breaks ties and applies when all eligible candidates have unknown expiry.
  The preview shows the first available candidate for a new session. NovaDesk handles
  request capabilities, session affinity and recovery. Arrange groups on NovaDesk’s
  Routing page. A connected LoongPass checks for changes every minute.
- Account switching in supported official desktop applications, with credential
  application and verification of the running client's identity reported separately.
- A model service for NovaDesk, with one publication switch per official model.
  Auto uses eligible published groups and excludes decision models. To use
  InkStone's `intern-decision-4b`, publish it in LoongPass, copy the group ID
  from **使用模型** and send it to NovaDesk at `/v1/systemone` or `/v1/decisions`.
  Removing the last eligible Auto group removes Auto from NovaDesk.

Account switching, authorization, check-in and model support vary by platform and
OS. The application's [README](../README.md) and
[verification records](https://github.com/SailingLoong/LoongPass/tree/main/docs/verification)
state what is implemented and what has actually been verified. Installing this
plugin alone does not install the application or enable every listed feature.

## Install and connect

1. Install a current [LoongPass release](https://github.com/SailingLoong/LoongPass/releases)
   and [NovaDesk](https://usenovadesk.ai). LoongPass supports macOS and Windows; consult
   the release's verification notes for each platform's actual coverage.
2. In NovaDesk, install the LoongPass plugin from **Plugins → Discover** when listed,
   or enter `github:SailingLoong/LoongPass` in the manual installation field.
   The command-line equivalent is:

   ```sh
   novadesk plugin add github:SailingLoong/LoongPass
   ```

   The published npm package installs the same plugin identity:

   ```sh
   novadesk plugin add @sailing-loong/novadesk-bridge@0.2.3
   ```

   This selects the initial version. NovaDesk's current update commands can replace
   an explicit npm version; it is not a catalog-enforced review pin.
3. Save accounts in LoongPass. In **模型连接**, enable the accounts to expose, open
   the connection settings, enable the local service, then click **连接 NovaDesk**.
   LoongPass uses NovaDesk's native commands to install its bundled compatible bridge,
   register per-account local grants and synchronize model groups. The current
   connection implementation selects and verifies the bundled bridge before
   retiring recognized npm/GitHub copies and checking the saved grants again.
4. Search or show all models in LoongPass and enable the models you want to
   publish. Select **loongpass/auto** (`group/loongpass-auto`) in NovaDesk and keep
   LoongPass running. The gateway also accepts the
   legacy `loongpass/auto` request alias. Confirm authorization and model availability
   in LoongPass.

After upgrading, an existing WorkBuddy conversation may still display
`custom-local:loongpass/auto`. After NovaDesk finishes synchronizing its catalog,
restart WorkBuddy and select the **loongpass/auto** routing group in that
conversation's model picker.

The bridge uses the loopback service, normally `http://127.0.0.1:3426`. It has no
runtime npm dependencies and requires no compilation or installation scripts.

### Existing desktop releases

The automatic source reconciliation above is a source change accompanying this
plugin distribution, not a claim that an older installed desktop release has it.
With an older release, click **连接 NovaDesk** first, then select its local bridge
and remove the independently installed copy through NovaDesk's native commands:

```sh
novadesk plugin list
novadesk plugin use "<LoongPass local bridge path shown by list>" loongpass
novadesk plugin rm "<npm or github spec of the independently installed copy>"
novadesk plugin list
```

Keep the local bridge entry installed by LoongPass. `plugin rm` unregisters the
extra package without logging out its accounts. Confirm that only the intended
LoongPass bridge serves the provider and that the expected accounts remain.
NovaDesk's local-path registrations do not deduplicate by the npm package name.

## Authorization and differences from direct provider plugins

This plugin authenticates to **LoongPass's local service**, with a separate grant
for each enabled account. It does not log in to WorkBuddy, MiniMax, Qoder, TRAE,
ZCode or Loomy itself. LoongPass owns the official vendor authorization, native
credential refresh, reward transactions and client activation. Original vendor
credentials remain in LoongPass's application-private directory; NovaDesk saves only
local invocation grants. Revoking, deleting or reauthorizing an account invalidates
its former grant. Requests cannot follow a redirect to leak that local grant.

Direct community provider plugins authorize the vendor account in NovaDesk. Choose
this companion when you want LoongPass's multi-account/reward/expiry workflow and
its official-application switching alongside model access. Both routes use the
**same vendor account and credit pools**: installing LoongPass provides no extra
credits or independent allowance. Avoid configuring the same account twice if you
do not want two routes to draw from that pool. The provider ID here is `loongpass`.

## Distribution and maintenance

The package name is `@sailing-loong/novadesk-bridge`; its source and package metadata are
owned by `runtime/bridge/` in the LoongPass repository. The root `package.json` is
a generated path-adjusted mirror for GitHub/npm distribution. After editing the
source metadata, run `python3 tool/novadesk_package.py --write`; CI checks consistency
and loads the actual packed files. Community marketplace inclusion and its badge
are subject to the maintainers' review, independently of GitHub availability.
