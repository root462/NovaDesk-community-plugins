import { AgentOneAuthPlugin } from "../index.mjs"
import { importLocalToken } from "../src/local.mjs"

const localLogin = await importLocalToken({})
console.log("import:", { source: localLogin.source, key: localLogin.key, service: localLogin.service, tokenLength: localLogin.token.length, notes: localLogin.notes })

const plugin = await AgentOneAuthPlugin({}, {})
const authorizeFlow = await plugin.auth.methods[1].authorize()
console.log("authorize.instructions:", authorizeFlow.instructions)
const loginResult = await authorizeFlow.callback()
console.log("loginResult:", { ...loginResult, access: loginResult.access ? `${loginResult.access.slice(0, 4)}…(${loginResult.access.length})` : "" })

const usage = await plugin.auth.usage(async () => ({ access: localLogin.token }))
console.log("usage:", JSON.stringify(usage, null, 2))

const loadedGateway = await plugin.auth.loader(async () => ({ access: localLogin.token }))
console.log("loader:", { baseURL: loadedGateway.baseURL, apiKeyLen: loadedGateway.apiKey.length, headers: loadedGateway.headers })

const models = await plugin.provider.models({}, {})
console.log("models:", Object.keys(models))
