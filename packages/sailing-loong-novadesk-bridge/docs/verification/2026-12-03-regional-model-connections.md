# Regional account and model connections

Verified against the NovaDesk Community registry on December 3, 2026. The registry lists community adapters distributed for NovaDesk. A listing describes that adapter’s capabilities. A LoongPass account can call a model after the regional provider accepts its model authorization and the applicable quota permits the request. [NovaDesk Community registry](https://github.com/novadesk-community/plugins/blob/d76d1e1f3a69ccac210fe27439b80a91a4f6ea33/registry.json)

| Regional app | Published upstream evidence | LoongPass connection |
| --- | --- | --- |
| AStudio | The standalone AStudio plugin reads the signed-in account’s model catalog. Its examples include Spark X2.6, GLM and DeepSeek. Providers Hub also registers an AStudio connector. [AStudio](https://github.com/novadesk-community/plugins/tree/d76d1e1f3a69ccac210fe27439b80a91a4f6ea33/packages/astudio) | The browser profile manages points. **开放模型 → 添加模型凭据** opens the model bearer form. The catalog must return an API-accessible model before the credential can be saved. |
| Huawei CodeArts CN | The CodeArts / OfficeAce package lists two distinct providers. [CodeArts](https://github.com/novadesk-community/plugins/tree/d76d1e1f3a69ccac210fe27439b80a91a4f6ea33/packages/codearts) | The CodeArts CN model form accepts a temporary AK, SK and security token and reads its regional catalog. The browser points account and the separate OfficeAce offering have their own scopes. |
| MonkeyCode CN | Providers Hub lists MonkeyCode China and International. The hub uses its own model authorization and a tier-specific catalog. [Providers Hub](https://github.com/Gyl1219/novadesk-providers-hub/tree/7ffa05a836962157e30792e5ad94941b2cf1092e) | The LoongPass web login manages the wallet. **查看上游插件** opens the model connector’s documentation for use in NovaDesk. |
| WPS Lingxi | Providers Hub describes a local optional integration. Its published package and the registry omit that provider. [Package files](https://github.com/Gyl1219/novadesk-providers-hub/blob/7ffa05a836962157e30792e5ad94941b2cf1092e/package.json) | The native account integration exposes points and assisted check-in. |
| Baidu DuMate and QuWork | The checked registry contains no published model provider for these two app identities. | Their native connections expose the account and its rewards. |

## Request admission and failure reporting

The source directory retains known exhausted and expired accounts. NovaDesk’s public groups and account-specific model lists expose eligible routes. A zero-rate model can remain routable when the same account’s paid-credit window is empty. Model and scope changes are synchronized independently of balance updates that leave the routes and protocol metadata identical.

On startup the gateway can serve an observed account while other accounts finish loading. NovaDesk group reconciliation waits for the complete directory. A valid request for an unavailable cached route is refused locally before it occupies a native credential lookup. The gateway rechecks authorization and expiry when the credential lookup yields.

The request detail distinguishes a failed attempt handed to another source, a final failure, and a canceled request. It reports recognized local and upstream failure reasons and otherwise shows the HTTP status. It omits raw upstream error text that could contain request data or credentials.
