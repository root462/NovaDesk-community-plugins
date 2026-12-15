// One request: the Azure OpenAI SDK's Responses stream, as pi's assistant
// message events.
import { createAzure } from "@ai-sdk/azure";
import { streamText, type FinishReason, type LanguageModelUsage } from "ai";
import {
  calculateCost,
  createAssistantMessageEventStream,
  getCurrentSystemPrompt,
  getCurrentTools,
  ToolCallArgumentsStream,
  type Api,
  type AssistantMessage,
  type AssistantMessageEventStream,
  type Model,
  type ProviderHeaders,
  type SimpleStreamOptions,
  type StopReason,
  type ThinkingContent,
  type ToolCall,
  type TranscriptContext,
} from "@earendil-works/pi-ai";
import { BASE_URL_ENV, BASE_URL_HEADER, resolveTemplateHeaders, withoutCouriers } from "./account.ts";
import { DEFAULT_SWITCHES, type PortkeyConfig } from "./config.ts";
import { AZURE_OPTIONS, azureReasoning, convertMessages, convertTools, encodeReasoning } from "./convert.ts";
import { finishErrorMessage, formatError, requestRefusal } from "./errors.ts";

type Switches = Pick<PortkeyConfig, "log" | "retry">;

interface StreamBlockState {
  contentIndex: number;
  ended: boolean;
}

interface ToolBlockState extends StreamBlockState {
  /** Incremental parser for streaming tool arguments; removed when the call ends. */
  arguments?: ToolCallArgumentsStream;
}

// Where a request goes: Azure's v1 API, through Portkey's passthrough route.
//
// The gateway answers `{gateway}/v1/*` by dropping the first `/v1` and
// sending the rest, as it is, to the saved provider's resource,
// https://{resource}.openai.azure.com/openai, with the provider's own Azure
// credentials. So the path after the gateway's /v1 is Azure's own, v1 and
// all: {gateway}/v1 + /v1/responses → …/openai/v1/responses. The deployment
// is the body's `model`, as Azure's v1 API takes it.
//
// This is not Portkey's /v1/responses route, which parses the body and picks
// the deployment by alias itself: that is reached at {gateway}/responses.
// @ai-sdk/azure appends /responses to a base URL that is no Azure host.
export function azureBaseUrl(gateway: string): string {
  return `${gateway.replace(/\/+$/, "")}/v1`;
}

// Azure's v1 API takes api-version=preview (or none, on Azure itself). Sent
// without one through the gateway, the gateway adds the provider's dated
// version, which the v1 API refuses ("API version not supported").
const V1_API_VERSION = "preview";

// The SDK is to authenticate nothing: Azure's credentials are Portkey's,
// saved on the provider. It is given a placeholder key, which it puts in
// api-key; that header is taken off in fetch, as an api-key of its own
// would reach Azure over the one Portkey sets. Nothing but Portkey's headers
// leave this machine.
const PLACEHOLDER = "portkey-gateway";
const DROPPED_HEADERS = new Set(["api-key", "authorization"]);

// What reaches the gateway with every request. Only x-portkey-api-key
// carries the key.
function providerHeaders(portkeyApiKey: string, configured: Record<string, string>): Record<string, string> {
  return { ...configured, "x-portkey-api-key": portkeyApiKey };
}

// x-portkey-debug decides whether Portkey stores a request's content. False
// only drops the request and response bodies; tokens, cost and latency are
// kept. A header of the same name in the config wins over the switch.
function switchHeaders(switches: Pick<PortkeyConfig, "log">, configured: Record<string, string>): Record<string, string> {
  const has = (name: string) => Object.keys(configured).some((key) => key.toLowerCase() === name);
  return !switches.log && !has("x-portkey-debug") ? { "x-portkey-debug": "false" } : {};
}

// A failure worth sending again as it was: rate limited (429), timed out
// (408) or the upstream failing (5xx).
function retryable(status: number): boolean {
  return status === 429 || status === 408 || status >= 500;
}

// How long to wait before the next try: what the reply asks for when it
// says, else 1s doubled each time (1s, 2s, 4s…). null when the wait it asks
// for is a minute or more, or would take the waiting past a minute in all.
const RETRY_WAIT_CAP_MS = 60_000;
function retryWait(response: Response, attempt: number, waited: number): number | null {
  const ms = response.headers.get("retry-after-ms");
  const after = response.headers.get("retry-after");
  let asked: number | undefined;
  if (ms && !Number.isNaN(Number(ms))) asked = Number(ms);
  else if (after) {
    const seconds = Number(after);
    asked = Number.isNaN(seconds) ? Date.parse(after) - Date.now() : seconds * 1000;
    if (Number.isNaN(asked)) asked = undefined;
  }
  const wait = asked !== undefined ? Math.max(0, asked) : 1000 * 2 ** attempt;
  if (wait >= RETRY_WAIT_CAP_MS || waited + wait > RETRY_WAIT_CAP_MS) return null;
  return wait;
}

// Sends a request, and sends it again on the same account while it fails in
// a way that may pass, up to `retries` more times. The same account keeps
// its prompt cache. The last reply is returned, success or not, so novadesk
// still sees the final status and its Retry-After when every try failed. An
// abort stops the waiting at once.
async function sendWithRetries(
  send: () => Promise<Response>,
  retries: number,
  signal: AbortSignal | undefined,
): Promise<Response> {
  let waited = 0;
  for (let attempt = 0; ; attempt++) {
    const response = await send();
    if (response.ok || attempt >= retries || !retryable(response.status)) return response;
    const wait = retryWait(response, attempt, waited);
    if (wait === null) return response;
    await response.body?.cancel().catch(() => {});
    waited += wait;
    await new Promise<void>((resolve, reject) => {
      if (signal?.aborted) return reject(signal.reason);
      const timer = setTimeout(() => { signal?.removeEventListener("abort", stop); resolve(); }, wait);
      const stop = () => { clearTimeout(timer); reject(signal!.reason); };
      signal?.addEventListener("abort", stop, { once: true });
    });
  }
}

function firstHeader(headers: ProviderHeaders | Record<string, string> | undefined, name: string): string | undefined {
  if (!headers) return undefined;
  const lower = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === lower && typeof value === "string" && value) return value;
  }
  return undefined;
}

function mapFinishReason(reason: FinishReason): StopReason {
  switch (reason) {
    case "tool-calls":
      return "toolUse";
    case "length":
      return "length";
    case "stop":
      return "stop";
    // A content filter's block and reasons that name no ending are errors:
    // a filtered or broken response must never look like a complete one.
    default:
      return "error";
  }
}

function updateUsage(output: AssistantMessage, usage: LanguageModelUsage, model: Model<Api>): void {
  // Azure caches prompts on its own. The part read back is cached_tokens;
  // newer models (gpt-5.6, gpt-6) also report what they wrote, as
  // cache_write_tokens, priced as such in the catalog. input_tokens holds
  // both, so neither is counted twice.
  const cacheRead = usage.inputTokenDetails.cacheReadTokens ?? 0;
  const cacheWrite = usage.inputTokenDetails.cacheWriteTokens ?? 0;
  const input = usage.inputTokenDetails.noCacheTokens ?? Math.max(0, (usage.inputTokens ?? 0) - cacheRead - cacheWrite);

  output.usage.input = input;
  // Output includes the reasoning tokens, as pi counts them.
  output.usage.output = usage.outputTokens ?? 0;
  output.usage.reasoning = usage.outputTokenDetails.reasoningTokens ?? 0;
  output.usage.cacheRead = cacheRead;
  output.usage.cacheWrite = cacheWrite;
  output.usage.totalTokens = input + output.usage.output + cacheRead + cacheWrite;
  calculateCost(model, output.usage);
}

// A reasoning part's item, as the SDK reports it under `azure`: the item id
// on every event, the encrypted content once the item is done.
function reasoningItemOf(metadata: unknown): { id?: string; encrypted?: string } {
  const entry = (metadata as Record<string, unknown> | undefined)?.[AZURE_OPTIONS] as { itemId?: unknown; reasoningEncryptedContent?: unknown } | undefined;
  return {
    ...(typeof entry?.itemId === "string" && entry.itemId ? { id: entry.itemId } : {}),
    ...(typeof entry?.reasoningEncryptedContent === "string" && entry.reasoningEncryptedContent ? { encrypted: entry.reasoningEncryptedContent } : {}),
  };
}

function parseToolInput(input: unknown): ToolCall["arguments"] {
  const parsed: unknown = typeof input === "string" ? JSON.parse(input || "{}") : input ?? {};
  if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
    return parsed as ToolCall["arguments"];
  }
  throw new Error("Portkey returned tool arguments that are not a JSON object");
}

function streamPortkeyAzure(
  model: Model<Api>,
  context: TranscriptContext,
  options: SimpleStreamOptions | undefined,
  configuredHeaders: Record<string, string>,
  switches: Switches,
): AssistantMessageEventStream {
  const stream = createAssistantMessageEventStream();

  void (async () => {
    const output: AssistantMessage = {
      role: "assistant",
      content: [],
      api: model.api,
      provider: model.provider,
      model: model.id,
      usage: {
        input: 0,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 0,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
      stopReason: "stop",
      timestamp: Date.now(),
    };
    const textBlocks = new Map<string, StreamBlockState>();
    // One pi thinking block per Azure reasoning item. The SDK streams a
    // reasoning item as one or more parts (one per summary paragraph, ids
    // `{item}:{n}`); they are one block, signed with the item at its end.
    const reasoningBlocks = new Map<string, StreamBlockState>();
    const toolBlocks = new Map<string, ToolBlockState>();
    const reasoningKey = (partId: string, metadata: unknown) => reasoningItemOf(metadata).id ?? partId.replace(/:\d+$/, "");

    const sign = (block: ThinkingContent, metadata: unknown) => {
      const item = reasoningItemOf(metadata);
      if (item.id && item.encrypted) block.thinkingSignature = encodeReasoning({ id: item.id, encrypted: item.encrypted });
    };

    const ensureTextBlock = (id: string): StreamBlockState => {
      const existing = textBlocks.get(id);
      if (existing) return existing;
      const state = { contentIndex: output.content.length, ended: false };
      output.content.push({ type: "text", text: "" });
      textBlocks.set(id, state);
      stream.push({ type: "text_start", contentIndex: state.contentIndex, partial: output });
      return state;
    };

    // Summary parts of one item are paragraphs of one block.
    const partsSeen = new Set<string>();
    const ensureReasoningBlock = (key: string, partId?: string): StreamBlockState => {
      const existing = reasoningBlocks.get(key);
      if (existing) {
        if (partId && !partsSeen.has(partId)) {
          partsSeen.add(partId);
          const block = output.content[existing.contentIndex];
          if (block.type === "thinking" && block.thinking) {
            block.thinking += "\n\n";
            stream.push({ type: "thinking_delta", contentIndex: existing.contentIndex, delta: "\n\n", partial: output });
          }
        }
        return existing;
      }
      if (partId) partsSeen.add(partId);
      const block: ThinkingContent = { type: "thinking", thinking: "" };
      const state = { contentIndex: output.content.length, ended: false };
      output.content.push(block);
      reasoningBlocks.set(key, state);
      stream.push({ type: "thinking_start", contentIndex: state.contentIndex, partial: output });
      return state;
    };

    const ensureToolBlock = (id: string, name: string): ToolBlockState => {
      const existing = toolBlocks.get(id);
      if (existing) return existing;
      const block: ToolCall = { type: "toolCall", id, name, arguments: {} };
      const state = { contentIndex: output.content.length, arguments: new ToolCallArgumentsStream(), ended: false };
      output.content.push(block);
      toolBlocks.set(id, state);
      stream.push({ type: "toolcall_start", contentIndex: state.contentIndex, partial: output });
      return state;
    };

    const timeout = options?.timeoutMs ? AbortSignal.timeout(options.timeoutMs) : undefined;
    let traceId: string | undefined;
    let refusal: string | undefined;
    try {
      const portkeyApiKey = options?.apiKey;
      if (!portkeyApiKey) throw new Error("portkey-azure: no account is signed in (Providers → Portkey Azure → sign in)");

      // Per-account routing. pi resolves the provider headers' `$VAR`
      // templates from the account's credential env and passes the result
      // here as options.headers. The courier among them names the account's
      // gateway, and is never sent on.
      const env = options?.env;
      const gateway = firstHeader(options?.headers, BASE_URL_HEADER) ?? env?.[BASE_URL_ENV];
      if (!gateway) {
        throw new Error("portkey-azure: this account carries no gateway — sign it out and sign in again (Providers → Portkey Azure)");
      }
      const requestHeaders = withoutCouriers(Object.fromEntries(
        Object.entries(options?.headers ?? {}).filter((entry): entry is [string, string] => typeof entry[1] === "string"),
      ));
      const configured = withoutCouriers(resolveTemplateHeaders(configuredHeaders, env));

      const send = options?.fetch ?? globalThis.fetch;
      const signal = timeout
        ? AbortSignal.any([...(options?.signal ? [options.signal] : []), timeout])
        : options?.signal;
      const fetchThroughPortkey = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
        const url = new URL(String(input instanceof Request ? input.url : input));
        if (!url.searchParams.has("api-version")) url.searchParams.set("api-version", V1_API_VERSION);
        const sent = new Headers(init?.headers);
        for (const name of DROPPED_HEADERS) sent.delete(name);
        init = { ...init, headers: sent };
        if (options?.onPayload && typeof init.body === "string") {
          const payload: unknown = JSON.parse(init.body);
          const replacement = await options.onPayload(payload, model);
          init = { ...init, body: JSON.stringify(replacement ?? payload) };
        }
        // The body is a string, so it can be sent again as it is.
        const retries = typeof init.body === "string" || init.body == null ? switches.retry : 0;
        const response = await sendWithRetries(() => send(url, init), retries, signal);
        traceId = response.headers.get("x-portkey-trace-id") ?? undefined;
        // A refusal is the gateway's own or Azure's: read its body once here,
        // since the SDK only keeps the text of an error it recognises.
        if (!response.ok && response.status !== 429) {
          refusal = requestRefusal(response.status, await response.clone().text());
        }
        await options?.onResponse?.({ status: response.status, headers: Object.fromEntries(response.headers) }, model);
        return response;
      };
      const azure = createAzure({
        baseURL: azureBaseUrl(gateway),
        apiKey: PLACEHOLDER,
        headers: providerHeaders(portkeyApiKey, { ...configured, ...switchHeaders(switches, configured) }),
        fetch: fetchThroughPortkey,
      });
      // The deployment is the model's id; the SDK is told it is a reasoning
      // model when the catalog says so, whatever its own list knows.
      const languageModel = azure.responses(model.id);

      const systemPrompt = getCurrentSystemPrompt(context.messages);
      const reasoning = azureReasoning(model, options?.reasoning);
      const result = streamText({
        model: languageModel,
        instructions: systemPrompt || undefined,
        messages: convertMessages(context.messages, model),
        tools: convertTools(getCurrentTools(context.messages)),
        maxOutputTokens: options?.maxTokens ?? model.maxTokens,
        providerOptions: {
          [AZURE_OPTIONS]: {
            // Nothing is kept on Azure's side: the conversation is sent
            // whole each turn, and reasoning comes back encrypted for it.
            store: false,
            ...(model.reasoning ? {
              forceReasoning: true,
              include: ["reasoning.encrypted_content"],
              ...(reasoning.effort ? { reasoningEffort: reasoning.effort } : {}),
              ...(reasoning.summary !== undefined ? { reasoningSummary: reasoning.summary } : {}),
            } : {}),
          },
        },
        // Reasoning models take no temperature; the SDK drops it for them.
        temperature: model.reasoning ? undefined : options?.temperature,
        toolChoice: options?.toolChoice,
        headers: requestHeaders,
        includeRawChunks: !!options?.onProviderStreamEvent,
        abortSignal: signal,
        maxRetries: 0,
        // The host renders finalized errors; suppress the SDK's stack dump.
        onError: () => {},
      });

      stream.push({ type: "start", partial: output });

      let finished = false;
      let finishReason: FinishReason | undefined;
      let rawFinishReason: string | undefined;
      for await (const part of result.stream) {
        if (part.type === "raw" && options?.onProviderStreamEvent) {
          try { await options.onProviderStreamEvent(part.rawValue, model); } catch {}
        }
        switch (part.type) {
          case "text-start":
            ensureTextBlock(part.id);
            break;
          case "text-delta": {
            const state = ensureTextBlock(part.id);
            const block = output.content[state.contentIndex];
            if (block.type !== "text" || !part.text) break;
            block.text += part.text;
            stream.push({ type: "text_delta", contentIndex: state.contentIndex, delta: part.text, partial: output });
            break;
          }
          case "text-end": {
            const state = ensureTextBlock(part.id);
            if (state.ended) break;
            state.ended = true;
            const block = output.content[state.contentIndex];
            if (block.type === "text") stream.push({ type: "text_end", contentIndex: state.contentIndex, content: block.text, partial: output });
            break;
          }
          case "reasoning-start":
            ensureReasoningBlock(reasoningKey(part.id, part.providerMetadata), part.id);
            break;
          case "reasoning-delta": {
            const state = ensureReasoningBlock(reasoningKey(part.id, part.providerMetadata));
            const block = output.content[state.contentIndex];
            if (block.type !== "thinking" || !part.text) break;
            block.thinking += part.text;
            stream.push({ type: "thinking_delta", contentIndex: state.contentIndex, delta: part.text, partial: output });
            break;
          }
          case "reasoning-end": {
            // A summary part's end. The item's own end is the part that
            // carries its encrypted content: only then is the block done.
            const state = ensureReasoningBlock(reasoningKey(part.id, part.providerMetadata));
            const block = output.content[state.contentIndex];
            if (block.type !== "thinking") break;
            sign(block, part.providerMetadata);
            if (!reasoningItemOf(part.providerMetadata).encrypted || state.ended) break;
            state.ended = true;
            stream.push({ type: "thinking_end", contentIndex: state.contentIndex, content: block.thinking, partial: output });
            break;
          }
          case "tool-input-start":
            if (part.providerExecuted) break;
            ensureToolBlock(part.id, part.toolName);
            break;
          case "tool-input-delta": {
            const state = toolBlocks.get(part.id);
            if (!state?.arguments) break;
            const block = output.content[state.contentIndex];
            if (block.type !== "toolCall") break;
            block.arguments = state.arguments.append(part.delta);
            stream.push({ type: "toolcall_delta", contentIndex: state.contentIndex, delta: part.delta, partial: output });
            break;
          }
          case "tool-call": {
            // Calls the model ran itself (web search and the like) are not
            // pi's to run, and have no place in its transcript.
            if (part.providerExecuted) break;
            const state = ensureToolBlock(part.toolCallId, part.toolName);
            if (state.ended) break;
            state.ended = true;
            const block = output.content[state.contentIndex];
            if (block.type !== "toolCall") break;
            block.arguments = parseToolInput(part.input);
            delete state.arguments;
            stream.push({ type: "toolcall_end", contentIndex: state.contentIndex, toolCall: block, partial: output });
            break;
          }
          case "finish":
            finished = true;
            finishReason = part.finishReason;
            rawFinishReason = part.rawFinishReason;
            output.stopReason = mapFinishReason(part.finishReason);
            updateUsage(output, part.totalUsage, model);
            break;
          case "abort":
            throw new Error(part.reason || "Request was aborted");
          case "error":
            throw part.error;
          default:
            break;
        }
      }

      if (options?.signal?.aborted) throw new Error("Request was aborted");
      if (timeout?.aborted) throw timeout.reason;
      if (!finished || finishReason === "interrupted") throw new Error("Portkey stream ended before completion");
      if ([...textBlocks.values(), ...reasoningBlocks.values(), ...toolBlocks.values()].some((block) => !block.ended)) {
        throw new Error("Portkey stream ended with an incomplete content block");
      }
      // The model's refusal arrives as text; a content filter's block as a
      // content-filter finish with no text of its own.
      const said = output.content.map((block) => (block.type === "text" ? block.text : "")).join("").trim();
      if (output.stopReason === "error") throw new Error(finishErrorMessage(finishReason, rawFinishReason, said || undefined));

      stream.push({ type: "done", reason: output.stopReason as "stop" | "length" | "toolUse", message: output });
      stream.end();
    } catch (error) {
      output.stopReason = options?.signal?.aborted ? "aborted" : "error";
      if (timeout?.aborted && !options?.signal?.aborted) {
        output.errorMessage = `portkey-azure: the request timed out after ${options!.timeoutMs} ms`;
      } else if (output.stopReason === "error") {
        output.errorMessage = [
          refusal ?? formatError(error),
          traceId ? `Portkey trace id: ${traceId}` : undefined,
        ].filter(Boolean).join(" ");
      } else {
        output.errorMessage = formatError(error);
      }
      stream.push({ type: "error", reason: output.stopReason, error: output });
      stream.end();
    }
  })();

  return stream;
}

export function createPortkeyStream(configuredHeaders: Record<string, string>, switches: Switches = DEFAULT_SWITCHES) {
  return (
    model: Model<Api>,
    context: TranscriptContext,
    options?: SimpleStreamOptions,
  ): AssistantMessageEventStream => streamPortkeyAzure(model, context, options, configuredHeaders, switches);
}
