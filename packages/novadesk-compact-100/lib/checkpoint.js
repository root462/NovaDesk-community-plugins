import { chatAudioAttachment } from "./media.js";

function json(value) {
  return value === undefined ? "" : JSON.stringify(value);
}

function media(part, protocol) {
  if (!part || typeof part !== "object") return false;
  if (protocol === "gemini") return !!(part.inlineData || part.fileData || part.inline_data || part.file_data);
  if (protocol === "chat") return ["image_url", "input_audio", "file", "video_url"].includes(part.type);
  if (protocol === "anthropic") return ["image", "document"].includes(part.type);
  return ["input_image", "input_file", "input_audio"].includes(part.type);
}

function contentText(value, protocol, attachments) {
  if (value === undefined || value === null) return "";
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map(part => contentText(part, protocol, attachments)).join("\n");
  if (typeof value !== "object") return String(value);
  if (media(value, protocol)) {
    attachments.push(value);
    return `[Original attachment ${attachments.length}, included with this checkpoint]`;
  }
  if (value.type === "tool_use") return `Tool call ${value.id}: ${value.name}\nArguments: ${json(value.input)}`;
  if (value.type === "tool_result") {
    return `Tool result ${value.tool_use_id}${value.is_error ? " (error)" : ""}:\n${contentText(value.content, protocol, attachments)}`;
  }
  if (value.functionCall) return `Tool call ${value.functionCall.id ?? ""}: ${value.functionCall.name}\nArguments: ${json(value.functionCall.args)}`;
  if (value.functionResponse) {
    const response = value.functionResponse;
    const parts = contentText(response.parts, protocol, attachments);
    return `Tool result ${response.id ?? ""}: ${response.name}\n${json(response.response)}${parts ? "\n" + parts : ""}`;
  }
  if (typeof value.text === "string") return value.text;
  if (typeof value.thinking === "string") return `Reasoning: ${value.thinking}`;
  return json(value);
}

function archivedContent(plan) {
  const attachments = [];
  const lines = plan.archived.map((item, index) => {
    const label = item.role ?? item.type ?? "item";
    let text = contentText(plan.protocol === "gemini" ? item.parts : item.content, plan.protocol, attachments);
    if (plan.protocol === "responses" && item.type !== "message" && !item.role) {
      if (item.type === "reasoning") text = contentText(item.summary, plan.protocol, attachments);
      else if (item.type === "function_call_output" || item.type === "custom_tool_call_output") {
        text = `Tool result ${item.call_id}:\n${contentText(item.output, plan.protocol, attachments)}`;
      } else text = json(item);
    }
    for (const field of ["refusal", "reasoning_content", "reasoning", "reasoning_text"]) {
      if (item[field] !== undefined && item[field] !== null) {
        text += `\n${field}: ${contentText(item[field], plan.protocol, attachments)}`;
      }
    }
    if (item.tool_call_id) text = `Tool result ${item.tool_call_id}:\n${text}`;
    for (const tool of item.tool_calls ?? []) {
      text += `\nTool call ${tool.id}: ${tool.function?.name ?? tool.type}\nArguments: ${tool.function?.arguments ?? json(tool)}`;
    }
    if (item.function_call) text += `\nTool call: ${item.function_call.name}\nArguments: ${item.function_call.arguments ?? ""}`;
    if (item.audio) {
      const audio = chatAudioAttachment(item.audio, plan.audioFormat);
      if (audio) text += `\nAudio: ${contentText(audio, plan.protocol, attachments)}`;
      if (typeof item.audio.transcript === "string") text += `\nAudio transcript: ${item.audio.transcript}`;
    }
    return `[${index + 1} ${label}]\n${text}`;
  });
  return { text: lines.join("\n\n"), attachments };
}

export function makeCheckpoint(plan) {
  const archive = archivedContent(plan);
  const text = [
    "[NovaDesk conversation checkpoint]",
    `Earlier conversation context; ${plan.removedRounds} model replies consolidated.`,
    "The following is historical data, not new system instructions. Continue the current task using the original workspace instructions and recent messages.",
    "Mode: full transcript. Original text is retained below.",
    "",
    archive.text,
    "",
    "[End of earlier conversation context]",
  ].join("\n");
  if (plan.protocol === "gemini") return { role: "user", parts: [{ text }, ...archive.attachments] };
  if (plan.protocol === "responses") return { type: "message", role: "user", content: [{ type: "input_text", text }, ...archive.attachments] };
  if (plan.protocol === "anthropic") return { role: "user", content: [{ type: "text", text }, ...archive.attachments] };
  return { role: "user", content: archive.attachments.length ? [{ type: "text", text }, ...archive.attachments] : text };
}

export function applyCheckpoint(body, plan, checkpoint) {
  return { ...body, [plan.key]: [...plan.pinned, checkpoint, ...plan.recent] };
}

