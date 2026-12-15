# Portkey reference (Azure OpenAI)

What this provider relies on Portkey and Azure for, where each fact comes
from, and what was seen live. Written in December 2026 after reading
Portkey's documentation, the open-source gateway (`Portkey-AI/gateway`,
commit `669825c`) and `@ai-sdk/azure` 4.0.137, and testing against a managed
Portkey gateway with an Azure OpenAI provider. The Vertex and Bedrock
siblings have the longer reference on
logging, retries and refusals; what holds for every route is not repeated.

"Documented" means Portkey's or Azure's documentation says it. "Source"
means it was read in the open-source gateway or the SDK. "Observed" means it
was seen in a live request.

## Which route, and why

Portkey offers several ways into an Azure OpenAI provider. Only one is both
a passthrough and Azure's full Responses API:

| Path after the gateway's `/v1` | What Portkey does | Result |
| --- | --- | --- |
| `/responses`, `/chat/completions` | Named routes: Portkey parses the body and picks the deployment by its alias | 200, but not a passthrough |
| `/deployments/{id}/chat/completions?api-version=…` | Generic passthrough | 200, Chat Completions only (no reasoning content) |
| `/deployments/{id}/responses?api-version=…` | Generic passthrough | 404 from Azure: Responses has no deployment path |
| `/proxy/responses?api-version={dated}` | Legacy passthrough, deprecated in the source | 200 |
| **`/v1/responses?api-version=preview`** | **Generic passthrough to Azure's v1 API** | **200, used here** |
| `/v1/responses` (no version) | The gateway adds the provider's dated version | 400 "API version not supported" |

All **Observed**, December 2026.

- The gateway answers `POST /v1/*` with its proxy handler, which drops the
  first `/v1` and appends the rest to the provider's base URL.
  **Source** — `src/index.ts`, `ProviderContext.getProxyPath`.
- For Azure OpenAI the base URL is
  `https://{resourceName}.openai.azure.com/openai`, from the saved provider.
  **Source** — `providers/azure-openai/api.ts`, `getBaseURL`.
- So `{gateway}/v1` + `/v1/responses` reaches
  `https://{resource}.openai.azure.com/openai/v1/responses`: Azure's v1
  API, where the deployment is the body's `model`. Portkey adds the Azure
  credentials saved on the provider (an API key, or an Entra ID / managed
  identity token) and nothing else.
- The v1 API takes `api-version=preview`. Without one, `getProxyEndpoint`
  adds the provider's dated version (such as `2025-04-01-preview`), which
  the v1 API refuses. **Source** and **Observed**.
- `@ai-sdk/azure` has no protocol of Azure's own for chat: every language
  model is OpenAI's (Responses, Chat, Completions) or DeepSeek's. Azure's
  own classes are speech, transcription and MAI images. **Source**.

## What this provider sends

`POST {gateway}/v1/v1/responses?api-version=preview`, built by
`@ai-sdk/azure`'s Responses model with `baseURL: {gateway}/v1` (a host that
is not Azure's, so the SDK appends `/responses` as it is).

| Header | Value |
| --- | --- |
| `x-portkey-api-key` | the account's key |
| `x-portkey-provider` | the account's Azure OpenAI provider slug |
| `x-portkey-config` | a saved config's id, only when `configId` is set |
| `x-portkey-debug` | `false`, unless the `log` switch is on |

No `api-key` and no `Authorization` is sent. The SDK puts a placeholder in
`api-key`, which is removed in `fetch`: on the passthrough route the gateway
forwards a client's headers over the ones it set from the provider
(**Source** — `constructRequestHeaders`), so an `api-key` of the client's
could replace Portkey's credential.

The body: `model` (the deployment), `input`, `max_output_tokens`, `stream`,
`store: false`, and for reasoning models `reasoning` and
`include: ["reasoning.encrypted_content"]`. No `prompt_cache_key` (see
Caching). The SDK's `user-agent` is also sent.

- With `x-portkey-debug: false`, Portkey's log shows the route
  (`azure-openai/responses`) but not the model: the body is not stored, and
  a passthrough is not parsed. **Observed**.

## The provider in Portkey

- `GET {control plane}/providers/{slug}` returns `model_config` with
  `resourceName`, a default `deploymentName` and `apiVersion`, and
  `deployments[]` (`alias`, `deploymentName`, `aiModelName`, `apiVersion`).
  **Observed**. The plugin does not need it: the v1 API takes one version
  for all deployments.
- `GET /v1/models` with `x-portkey-fetch-integrated-models: true` returns
  the deployments by alias (`@{provider}/{alias}`, and `slug`). In the
  provider tested, each alias equals its deployment name. **Observed**. The list
  includes embedding, realtime and video deployments, which are dropped.

## Reasoning

- `reasoning.effort` accepts what the model accepts: gpt-6.1-sol refuses
  `none` and `minimal` ("Supported values are: 'low', 'medium', 'high',
  'xhigh', and 'max'"), gpt-6-luna takes `none`. **Observed**. The catalog's
  `thinkingLevelMap` says which, and pi's level off maps to the lowest
  effort a model has.
- `summary: "auto"` lets the model decide; a short think usually brings
  none. `detailed` is the SDK's default and is not used. **Observed**.
- With `store: false` and `include: ["reasoning.encrypted_content"]`, every
  reasoning item comes back with its encrypted content, and the next turn
  given that item is accepted. **Observed**. The item id and its encrypted
  content ride pi's `thinkingSignature`, as one string, so they also cross
  novadesk's Anthropic bridge.

## Caching

- Azure caches prompts on its own; nothing is marked. With a ~8.4K token
  instruction, the first call read nothing and the next three read 8,403
  tokens each; across a three-turn conversation each turn read the one
  before. **Observed**.
- `prompt_cache_key` changed nothing for one account sending the same
  prefix, and is not sent. **Observed**.
- gpt-5.6 and gpt-6 models also report `cache_write_tokens` (5,128 of 5,131
  on a first call); gpt-5-mini reports none. **Observed**. Both are taken
  from `input_tokens` and priced by the catalog.

## Models

- A model with no deployment on the resource answers 404
  `DeploymentNotFound` (seen for `gpt-6.2-sol`). **Observed**. A model
  appears once it is deployed and added to the provider.
