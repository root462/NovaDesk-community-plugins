// @entry Print YAML for explicit local pins. Never writes files or prints keys.
const [alias, pin, ...models] = process.argv.slice(2)
if (!/^[a-z][a-z0-9_-]*$/i.test(alias || '') ||
    !/^codex\/[a-z0-9_-]+$/i.test(pin || '') || !models.length ||
    models.some(m => !/^[a-z0-9][a-z0-9_.-]*$/i.test(m))) {
  throw new Error('Usage: node examples/accounts.mjs <alias> codex/<pin-id> <model> ...')
}
for (const model of new Set(models)) {
  console.log(`  ${alias}-${model}:
    model: codex/${model}
    protocol: openai-responses
    baseUrl: http://127.0.0.1:3425
    apiKeyEnv: NOVADESK_${alias.replaceAll('-', '_').toUpperCase()}_KEY
    headers:
      User-Agent: nano-agent
      X-NovaDesk-Account: ${pin}`)
}
