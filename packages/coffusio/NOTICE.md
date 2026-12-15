# Notices

Coffusio is an independent, provider-neutral NovaDesk middleware implementation.
Its middleware, pack compiler, and protocol handlers are original to this project.

The route catalog adapts the **80 route IDs, family names, and intent vocabulary**
from ColdCoffee's published `desktop/src/lib/packs/routes/leaves/INDEX.md`,
`ROUTER.md`, and `NORMALIZER.md`. Those names and terms are retained for
compatibility, but the operational prompts have been rewritten for NovaDesk; the
original leaf instructions, per-provider seat prompts, activation page, and
service/API instructions are not bundled verbatim. Security-sensitive routes
are narrowed to owned or authorized systems, local fixtures, supported
modding/development, defensive analysis, or remediation.

The optional MCP toolbox under `src/toolbox/` adapts the portable tool modules
from ColdCoffee's `desktop/src/lib/toolbox/` (binary/common/engine/IDA/MCP/network/
registry) under the included MIT license. Coffusio adds explicit workspace and
network-host scoping, private-address opt-in, default-disabled IDA forwarding,
and updated workflow documentation. It is independent of the middleware and
must be connected separately. It also adds a workflow state machine
(plan/start/list, status/list/cancel/pause/resume), MCP resources and prompts,
and provider-neutral seat overlays keyed by `modelSeats`; the original
per-provider seat prompts are not bundled verbatim.

The optional relay client in `src/toolbox/relay.js` is original to Coffusio. It
is not ColdCoffee's hosted relay service, requires the operator to bring an
OpenAI-compatible endpoint, and enforces its own HTTPS, host-allowlist,
credential-free-URL, and response-size limits. The original desktop UI,
provider account management, and relay billing are not included.

ColdCoffee is distributed under the MIT License. Its license terms are included
at `THIRD_PARTY_LICENSES/ColdCoffee-MIT-LICENSE.txt`. This notice preserves the
upstream attribution and does not imply affiliation or endorsement by the
ColdCoffee authors.