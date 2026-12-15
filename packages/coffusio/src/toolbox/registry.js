'use strict';
const string = { type: 'string' }, number = { type: 'integer' }, object = { type: 'object' };
const strList = { oneOf: [{ type: 'string' }, { type: 'array', items: string }] };
const spec = (name, title, description, properties, required = []) => ({ name, title, description, inputSchema: { type: 'object', properties, required, additionalProperties: false } });
const http = { url: string, timeoutMs: number, headers: object, verifyTls: { type: 'boolean' }, maxBytes: number };
const TOOLS = [
  spec('resolve_host', '查地址', 'Resolve one user-authorized hostname. The exact host must be listed with --allow-host; private/reserved results are blocked unless --allow-private is explicitly enabled.', { host: string }, ['host']),
  spec('scan_ports', '扫端口', 'Bounded TCP connect checks only for an exact --allow-host target; private/reserved addresses require --allow-private.', { host: string, ports: strList, concurrency: number, timeoutMs: number }, ['host']),
  spec('inspect_http', '看网站', 'Inspect an authorized --allow-host URL; redirects are recorded, not followed. State-changing methods require --allow-active; private/reserved destinations require --allow-private.', { ...http, method: string, body: string }, ['url']),
  spec('crawl_site', '找页面', 'Bounded same-origin crawling on an authorized --allow-host URL. Requests are rate-limited by caller-supplied caps; redirects are not followed.', { ...http, maxPages: number }, ['url']),
  spec('find_paths', '找目录', 'Bounded path discovery on an authorized --allow-host URL against a random missing-path baseline.', { ...http, paths: strList, concurrency: number }, ['url']),
  spec('fuzz_http', '测输入', 'Use only with explicit authorization and an exact --allow-host target. Replace FUZZ with provided values; keep the payload list small and non-destructive. State-changing methods require --allow-active.', { ...http, method: string, body: string, payloads: strList, concurrency: number }, ['url', 'payloads']),
  spec('check_web', '查问题', 'Use only with explicit authorization and an exact --allow-host target. Records headers and tests one parameter; heuristic reflection/error output is not proof of exploitability.', { ...http, parameter: string }, ['url']),
  spec('analyze_binary', '拆文件', 'PE/ELF parser with sections, imports, symbols, hashes, strings, entropy and mitigation flags. Other files receive RAW analysis.', { file: string, minLength: number, stringLimit: number }, ['file']),
  spec('search_bytes', '找字节', 'Search a sample for hexadecimal signatures; ?? means one wildcard byte.', { file: string, pattern: string }, ['file', 'pattern']),
  spec('patch_bytes', '做补丁', 'Verify expected bytes/hash and create a new patched copy with a manifest; the source stays unchanged.', { file: string, expectedSha256: string, patches: { type: 'array', items: { type: 'object', properties: { offset: number, expected: string, replace: string }, required: ['offset', 'expected', 'replace'], additionalProperties: false } } }, ['file', 'patches']),
  spec('diff_files', '比文件', 'Compare byte ranges of two explicitly named files in the workspace.', { file: string, other: string }, ['file', 'other']),
  spec('decode_text', '解文本', 'Base64, hex, URL, JWT inspection and MD5/SHA hashing; JWT inspection does not verify signatures.', { text: string, mode: string }, ['text']),
  spec('match_hash', '找原文', 'Compare a small, caller-supplied test candidate list with a digest; not for stolen credential databases.', { hash: string, algorithm: string, words: strList }, ['hash', 'words']),
  spec('ida_connect', '接上 IDA', 'Disabled unless the server starts with --enable-ida; then limited to a local MCP service on loopback port 13337.', { url: string }),
  spec('ida_call', '调用 IDA', 'Disabled unless the server starts with --enable-ida; then call only a reviewed tool returned by ida_connect on loopback port 13337.', { url: string, name: string, arguments: object }, ['name']),
  spec('run_workflow', '自动跑', 'Run a bounded web/API, binary-analysis or custom sequence of existing tools. Custom steps cannot execute shell commands; network scope and IDA opt-ins still apply.', { mode: { type: 'string', enum: ['web', 'api', 'reverse', 'custom'] }, url: string, file: string, maxPages: number, parameter: string, paths: strList, ports: strList, timeoutMs: number, useIda: { type: 'boolean' }, idaUrl: string, steps: { type: 'array', items: { type: 'object', properties: { tool: string, arguments: { type: 'object' }, label: string, optional: { type: 'boolean' } }, required: ['tool', 'arguments'], additionalProperties: false } } }, ['mode']),
  spec('relay_status', '查看模型中转配置', 'Show redacted configuration for the optional OpenAI-compatible relay. Does not contact the endpoint or expose credentials.', {}),
  spec('relay_list_models', '列出中转模型', 'Query the explicitly configured relay endpoint for model IDs. Requires user-configured opt-in and exact allowlisted host.', {}),
  spec('relay_complete', '调用模型中转', 'Sends the supplied prompt to the explicitly configured relay; this is an external, potentially billable request. Only use when the user specifically asks. Prompts and responses are not written to local reports.', { prompt: string, system: string, model: string, maxTokens: number }, ['prompt']),
];
function validate(value, schema, at = 'arguments') {
  if (schema.oneOf) { if (!schema.oneOf.some(s => { try { validate(value, s, at); return true; } catch { return false; } })) throw new Error(`${at}: invalid type`); return; }
  const type = schema.type;
  if (type === 'object' && (!value || typeof value !== 'object' || Array.isArray(value))) throw new Error(`${at}: expected object`);
  if (type === 'string' && typeof value !== 'string') throw new Error(`${at}: expected string`);
  if (type === 'integer' && !Number.isSafeInteger(value)) throw new Error(`${at}: expected integer`);
  if (type === 'boolean' && typeof value !== 'boolean') throw new Error(`${at}: expected boolean`);
  if (type === 'array' && !Array.isArray(value)) throw new Error(`${at}: expected array`);
  if (schema.enum && !schema.enum.includes(value)) throw new Error(`${at}: unexpected value`);
  if (type === 'array') value.forEach((v, i) => validate(v, schema.items || {}, `${at}[${i}]`));
  if (type === 'object') {
    for (const name of schema.required || []) if (!Object.hasOwn(value, name)) throw new Error(`${at}.${name}: required`);
    for (const [name, v] of Object.entries(value)) { const child = schema.properties?.[name]; if (!child && schema.additionalProperties === false) throw new Error(`${at}.${name}: unknown field`); if (child) validate(v, child, `${at}.${name}`); }
  }
}
module.exports = { TOOLS, validate };
