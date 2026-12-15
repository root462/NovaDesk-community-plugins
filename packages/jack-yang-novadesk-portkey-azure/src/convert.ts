// pi's transcript, tools and reasoning settings in AI SDK terms, for Azure
// OpenAI's Responses API.
import {
  jsonSchema,
  type AssistantContent,
  type FilePart,
  type ModelMessage,
  type TextPart,
  type ToolSet,
} from "ai";
import {
  clampThinkingLevel,
  type Api,
  type AssistantMessage,
  type ImageContent,
  type Message,
  type Model,
  type SimpleStreamOptions,
  type TextContent,
  type Tool,
  type ToolResultMessage,
} from "@earendil-works/pi-ai";

// The AI SDK reads and reports an Azure part's options under `azure`.
export const AZURE_OPTIONS = "azure";

// A reasoning item as the Responses API returns it: its id and, with
// store: false, its encrypted content — the only way the model gets its own
// reasoning back on the next turn, as nothing is kept on Azure's side. Both
// ride pi's thinkingSignature as one JSON string, so they also survive
// novadesk's Anthropic bridge, whose thinking signature is a string.
export interface ReasoningItem {
  id: string;
  encrypted?: string;
}

const SIGNATURE_PREFIX = "azure-reasoning:";

export function encodeReasoning(item: ReasoningItem): string {
  return SIGNATURE_PREFIX + JSON.stringify(item.encrypted ? { id: item.id, enc: item.encrypted } : { id: item.id });
}

export function decodeReasoning(signature: string | undefined): ReasoningItem | undefined {
  if (!signature?.startsWith(SIGNATURE_PREFIX)) return undefined;
  try {
    const value = JSON.parse(signature.slice(SIGNATURE_PREFIX.length)) as { id?: unknown; enc?: unknown };
    if (typeof value.id !== "string" || !value.id) return undefined;
    return { id: value.id, ...(typeof value.enc === "string" && value.enc ? { encrypted: value.enc } : {}) };
  } catch {
    return undefined;
  }
}

function convertUserContent(content: string | Array<TextContent | ImageContent>): string | Array<TextPart | FilePart> {
  if (typeof content === "string") return content;
  return content.map((part) => {
    if (part.type === "text") return { type: "text" as const, text: part.text };
    return { type: "file" as const, data: part.data, mediaType: part.mimeType };
  });
}

function convertToolResultContent(message: ToolResultMessage) {
  const text = message.content
    .filter((part): part is TextContent => part.type === "text")
    .map((part) => part.text)
    .join("\n");
  const images = message.content.filter((part): part is ImageContent => part.type === "image");

  if (images.length === 0) {
    return message.isError
      ? ({ type: "error-text", value: text || "Tool execution failed" } as const)
      : ({ type: "text", value: text } as const);
  }

  return {
    type: "content" as const,
    value: [
      ...(text ? [{ type: "text" as const, text: message.isError ? `Error: ${text}` : text }] : []),
      ...images.map((image) => ({
        type: "file" as const,
        data: { type: "data" as const, data: image.data },
        mediaType: image.mimeType,
      })),
    ],
  };
}

// The model's own reasoning goes back as the reasoning item it came as
// (id + encrypted content), with its summary text. Another model's — or one
// without an encrypted item, which Azure could not take back — is context,
// and becomes plain text. Tool calls go back with their call ids.
function convertAssistant(message: AssistantMessage, own: boolean): AssistantContent {
  const content: AssistantContent = [];
  for (const block of message.content) {
    if (block.type === "text") {
      if (block.text) content.push({ type: "text", text: block.text });
    } else if (block.type === "thinking") {
      const item = own ? decodeReasoning(block.thinkingSignature) : undefined;
      if (item?.encrypted) {
        content.push({
          type: "reasoning",
          text: block.thinking,
          providerOptions: { [AZURE_OPTIONS]: { itemId: item.id, reasoningEncryptedContent: item.encrypted } },
        });
      } else if (block.thinking) {
        content.push({ type: "text", text: block.thinking });
      }
    } else if (block.type === "toolCall") {
      content.push({ type: "tool-call", toolCallId: block.id, toolName: block.name, input: block.arguments });
    }
  }
  return content;
}

export function convertMessages(messages: Message[], model: Model<Api>): ModelMessage[] {
  const converted: ModelMessage[] = [];
  for (const message of messages) {
    if (message.role === "user") {
      converted.push({ role: "user", content: convertUserContent(message.content) });
    } else if (message.role === "assistant") {
      const own = message.provider === model.provider && message.model === model.id;
      const content = convertAssistant(message, own);
      if (content.length > 0) converted.push({ role: "assistant", content });
    } else if (message.role === "toolResult") {
      converted.push({
        role: "tool",
        content: [{ type: "tool-result", toolCallId: message.toolCallId, toolName: message.toolName, output: convertToolResultContent(message) }],
      });
    }
  }
  return converted;
}

export function convertTools(tools: Tool[] | undefined): ToolSet | undefined {
  if (!tools || tools.length === 0) return undefined;
  const converted: ToolSet = {};
  for (const tool of tools) {
    converted[tool.name] = { description: tool.description, inputSchema: jsonSchema(tool.parameters) };
  }
  return converted;
}

type Effort = "none" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";
const EFFORTS = new Set<Effort>(["none", "minimal", "low", "medium", "high", "xhigh", "max"]);

// The reasoning a request asks for, as Azure's reasoning.effort.
//
// - A model that does not reason is left to its default.
// - pi's level moves to the nearest one the model has (clampThinkingLevel),
//   and the catalog's thinkingLevelMap names the effort Azure takes for it:
//   gpt-6-luna's off is "none"; gpt-6.1-sol has no off at all, so off is its
//   lowest effort, "low" (Azure refuses none and minimal for it).
// - The effort is passed to the SDK as its own option, so it is sent as
//   given rather than re-clamped against the SDK's model list, which may not
//   know a deployment's alias.
//
// The summary is "auto": the model decides whether one is worth sending,
// and usually sends none for a short think. Encrypted reasoning is asked for
// with store: false, so the next turn can be given this one's reasoning.
export function azureReasoning(model: Model<Api>, level: SimpleStreamOptions["reasoning"]): {
  effort?: Effort;
  // null: none asked for. The SDK asks a "detailed" one when it is given
  // none, which costs output tokens on a think nobody is shown.
  summary?: "auto" | null;
} {
  if (!model.reasoning) return {};
  const clamped = clampThinkingLevel(model, level ?? "off");
  const mapped = model.thinkingLevelMap?.[clamped];
  const effort = (typeof mapped === "string" ? mapped.toLowerCase() : clamped === "off" ? "none" : clamped) as Effort;
  if (!EFFORTS.has(effort)) return {};
  return { effort, summary: effort !== "none" && level ? "auto" : null };
}
