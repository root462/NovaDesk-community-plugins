function withImageNote(output) {
  if (!Array.isArray(output)) return;

  let imageCount = 0;
  for (let partIndex = 0; partIndex < output.length; partIndex += 1) {
    const part = output[partIndex];
    if (!part || typeof part !== "object" || Array.isArray(part)) return;

    if (part.type === "input_image") {
      imageCount += 1;
    } else if (part.type === "input_text") {
      if (typeof part.text !== "string" || part.text.trim() !== "") return;
    } else {
      return;
    }
  }

  if (imageCount !== 1) return;
  return [{ type: "input_text", text: "Image attached." }].concat(output);
}

export function onRequest(body, ctx) {
  if (!ctx || ctx.protocol !== "responses") return;
  if (!body || typeof body !== "object" || Array.isArray(body)) return;
  if (!Array.isArray(body.input)) return;

  let nextInput;
  for (let itemIndex = 0; itemIndex < body.input.length; itemIndex += 1) {
    const item = body.input[itemIndex];
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    if (item.type !== "function_call_output" && item.type !== "custom_tool_call_output") continue;

    const nextOutput = withImageNote(item.output);
    if (!nextOutput) continue;

    if (!nextInput) nextInput = body.input.slice();
    nextInput[itemIndex] = Object.assign({}, item, { output: nextOutput });
  }

  if (nextInput) return Object.assign({}, body, { input: nextInput });
}
