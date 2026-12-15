# Third-Party Notices & Attribution

`antigravity-acp-auth` is an independent OpenCode / novadesk / Astra provider plugin licensed under the MIT License.
It interoperates with external tools that are **not** bundled in this repository:

1. **liftgate (`antigravity-gateway`)**
   - Upstream repository: https://github.com/acking-you/antigravity-gateway
   - License: `MIT OR Apache-2.0` (Copyright (c) 2026 acking-you)
   - Role: Local Rust HTTP gateway translating `/v1/responses` and `/v1/models` to the official `agy acp` process.
   - Users build or install `liftgate` separately from upstream (unmodified).

2. **Google Antigravity CLI (`agy`)**
   - Official CLI distributed by Google (`https://antigravity.google/cli/`).
   - Role: Runs `agy acp` locally using standard user credentials.

3. **OAuth & Cloud Code Quota Conventions**
   - Token refresh and dual-endpoint (`daily-cloudcode-pa.googleapis.com` + `cloudcode-pa.googleapis.com`) quota summary aggregation follow established OpenCode/novadesk Antigravity plugin conventions.
