# Third-party notices

This project adapts the chat bridge and frontend adapters from [XIPU AI OpenAI Proxy](https://github.com/Zerlight/XIPU-AI-openai-proxy), distributed under [CC0 1.0](LICENSE).

The provider icon uses the XIPU and 君谋 lettering from the [XIPU AI frontend header](https://tosai.xjtlu.edu.cn/jm2026/assets/assets/index-DzX3YLiY.js), cropped for a square display. The artwork belongs to its respective rights holders and is outside this project's CC0 dedication.

| Dependency | Purpose | License |
| --- | --- | --- |
| [santhosh-tekuri/jsonschema](https://github.com/santhosh-tekuri/jsonschema) | JSON Schema compilation and validation | [Apache-2.0](licenses/jsonschema.txt) |
| [golang.org/x/image](https://pkg.go.dev/golang.org/x/image) | WebP image decoding | [BSD-3-Clause](licenses/x-image.txt) |
| [golang.org/x/text](https://pkg.go.dev/golang.org/x/text) | Unicode handling for schema validation | [BSD-3-Clause](licenses/x-text.txt) |
| [Microsoft/go-winio](https://github.com/microsoft/go-winio) | Windows named pipes | [MIT](licenses/go-winio.txt) |
| [golang.org/x/sys](https://pkg.go.dev/golang.org/x/sys) | Platform APIs | [BSD-3-Clause](licenses/x-sys.txt) |
| [Microsoft Playwright](https://github.com/microsoft/playwright) | Chromium automation | [Apache-2.0](licenses/playwright.txt), [NOTICE](licenses/playwright-NOTICE.txt) |

Exact versions and integrity checks are in `go.mod`, `go.sum` and `package-lock.json`. Playwright includes its additional third-party notices in `node_modules/playwright-core/ThirdPartyNotices.txt`.
