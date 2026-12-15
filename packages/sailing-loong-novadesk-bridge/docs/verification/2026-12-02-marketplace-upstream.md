# Marketplace provider alignment, 2026-12-02

LoongPass uses the NovaDesk host at `c81a3639ff447a6f2bf2c831983d221c25ec3366` and the reviewed community source at `e5618ebb6b66e36532be41baa61283fe764e242c`. The marketplace dist index identifies the same versions. The Loomy tarball matched its SHA-512 integrity and its executable matched the source byte for byte.

| Source | Package | Image and routing behavior |
| --- | --- | --- |
| WorkBuddy | 0.2.50 | Uses the account's native model capabilities and protocol. Native Chat Completions or Messages carries the image. |
| MiniMax Code CN and Global | 0.2.11 | The selected chat model receives native Messages content. Image generation and its temporary file upload are separate operations. |
| Loomy | 0.1.13 | Current Flash IDs preserve OpenAI image parts. The legacy DeepSeek V4 Flash and 0731 routes convert inline data URLs to a text marker. Remote image URLs remain image parts. |
| TRAE | 0.2.61 | Uses each catalog entry's multimodal bit and builds image parts only for a model that accepts them. A model refused for the account's plan can leave that account's list. Enterprise billing stays within its own pool. |
| ZCode | 0.1.76 | Uses the upstream model's supportsImage property and native Anthropic Messages. LoongPass keeps the existing regional, account and device binding. Encrypted official desktop credentials require browser authorization. |
| AStudio | 0.2.6 | The account catalog supplies input modalities and which models are API-accessible. The Responses route receives the original input image. A separate model bearer authorizes these requests. |
| CodeArts CN | 0.3.30 | Uses the fixed mainland builtin catalog, the package’s model ID and image rules, and its SDK-HMAC-SHA256 signing routine. The caller supplies its own temporary AK, SK and security token. The regular model route uses the original OpenAI image parts. |
| BAILU | 0.6.3 | The open platform API key scopes catalog discovery and Chat Completions. Image capabilities come from the marketplace model entry. BAILU and YUYU IDs preserve the publisher’s native model identity. |
| Qiniu | Providers Hub 0.13.8 reference | The existing Conatus Free binding now explicitly reports image input to NovaDesk. Native forwarding preserves the content bytes and the existing model and endpoint restrictions. |

The additional marketplace entry Providers Hub passes Loomy's original messages to the same chat gateway. MonkeyCode CN and Global and Qiniu have entries in this hub. The standalone registry also lists AStudio 0.2.6, CodeArts 0.3.30 and BAILU 0.6.3. WPS Lingxi, DuMate, QuWork and Codely remain account integrations. The Codex account switcher remains separate from model inference. Qoder was retired on the application main branch before this alignment.

## Verification

The distribution build of the standalone Loomy plugin sent the exact synthetic PNG bytes to its official model gateway for GLM 5.3 Flash, Hy4 Flash and DeepSeek V4.1 Flash. All three returned HTTP 200 and NOIMAGE with an ordinary completion. Direct calls to the same gateway had reproduced that result. The live server still declared vision for each model. WorkBuddy supplied a positive control for the same image through NovaDesk and LoongPass. These observations are specific to this inline-image request and the accounts tested.

The tests distinguish a model's catalog entry, the actual upstream payload and image recognition in the returned content. Tests also cover regional grant identity, typed key prompts, host metadata, absolute financial values and separate enterprise billing. A live Conatus Free attempt returned HTTP 429. Its free-model catalog and request preservation were verified separately.

The external bridge keeps the native search-tool flag and model tag. A password prompt that already supplied the native API key completes without a second key field. The ZCode policy check runs before loading desktop fixtures. The approved five supplier packages, the local account package and all effective source hashes are verified against the lock and the reviewed patches.

[Marketplace registry](https://github.com/novadesk-community/plugins/blob/e5618ebb6b66e36532be41baa61283fe764e242c/registry.json) · [Loomy media implementation](https://github.com/novadesk-community/plugins/blob/e5618ebb6b66e36532be41baa61283fe764e242c/packages/loomy/index.mjs#L393-L420) · [Providers Hub](https://github.com/Gyl1219/novadesk-providers-hub)

The three additional model methods require a successful catalog read before saving. Existing private browser profiles can continue checking the original account and its rewards. Each request uses the selected account’s model grant. Package tests cover typed credentials, denied and unavailable catalogs, redirects, exact image bytes, provider model IDs and separate reward grants. The new CodeArts method covers the mainland regular model route. The marketplace’s separate benefit-claim and OfficeAce/MaaS workflows have independent entitlements.

Local release checks passed on Apple Silicon with Flutter 3.50.0 and Dart 3.14.0 (178 native tests, 459 Flutter tests, and platform checks). Reconstructing the 42 pinned files and 6 complete packages from the two Git commits reproduced the bundled runtime byte for byte. Anonymous official catalog checks returned 401 from AStudio, 401 from CodeArts and 403 from BAILU. These auth challenges and fixture-based protocol tests do not establish live inference on those three accounts.
