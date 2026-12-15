# SandBase

SandBase (api.sandbase.ai) as a novadesk provider: a live chat-model catalog and an account usage card.

[中文](./README.md)

## Sign-in

Create an API key in the SandBase Console under **Developer → API Keys** (`sk-…`) and paste it into the plugin row.

The plugin verifies the key with `GET /v1/account/balance` before novadesk stores it. The key lives in novadesk's credential store; the plugin reads it through `getAuth`.

The key can also come from `SANDBASE_API_KEY`, which takes precedence over the stored key.

## Models

The model list comes from `GET /v1/models?type=llm`, cached for five minutes, with ids kept as the gateway spells them.

Only chat models are listed. Image, video, audio and embedding models, and data APIs, are not exposed as models.

## Account card

- **Balance**: USD from `GET /v1/account/balance`. The bar is measured against balance plus today's spend, summed from `/v1/account/history`.
- **Free calls**: the daily free data-API allowance from MCP `sandbase_account`, reset at 00:00 UTC.

The free allowance applies to data APIs; model calls are billed per token against the USD balance.

## Configuration

`SANDBASE_BASE_URL` overrides the default endpoint `https://api.sandbase.ai`; it must be an https origin without a path.
