const image = {
  type: "input_image",
  image_url: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=",
  detail: "auto",
};

const blank = { type: "input_text", text: " \t\n" };
const note = { type: "input_text", text: "Image attached." };
const context = { protocol: "responses", model: "group/free", path: "/v1/responses" };

function result(output, type = "function_call_output") {
  return { type, call_id: "call_image", output, status: "completed", extension: { keep: true } };
}

function request(items) {
  return {
    model: "group/free",
    stream: true,
    store: false,
    instructions: "Keep the request intact.",
    tools: [{ type: "function", name: "screenshot", parameters: { type: "object" } }],
    input: [
      { type: "message", role: "user", content: [{ type: "input_text", text: "Inspect the screenshot." }] },
      { type: "function_call", call_id: "call_image", name: "screenshot", arguments: "{}" },
      ...items,
    ],
    metadata: { keep: "unchanged" },
  };
}

function outputCase(name, output, changed = false, type = "function_call_output") {
  return {
    name,
    context,
    input: request([result(output, type)]),
    expected: changed ? request([result([note, ...output], type)]) : undefined,
  };
}

export const cases = [
  outputCase("one image in function output", [image], true),
  outputCase("one image in custom tool output", [image], true, "custom_tool_call_output"),
  outputCase("blank text before image", [blank, image], true),
  outputCase("blank text after image", [image, blank], true),
  outputCase("empty text around image", [{ type: "input_text", text: "" }, image, blank], true),
  outputCase("remote image URL preserved", [{ ...image, image_url: "https://example.invalid/image.png", detail: "high" }], true),
  outputCase("file-id image preserved", [{ type: "input_image", file_id: "file_fixture", detail: "low" }], true),
  outputCase("two images unchanged", [image, { ...image, detail: "low" }]),
  outputCase("blank text and two images unchanged", [blank, image, image]),
  outputCase("existing text before image unchanged", [{ type: "input_text", text: "Screenshot" }, image]),
  outputCase("existing text after image unchanged", [image, { type: "input_text", text: "截图" }]),
  outputCase("existing compatibility note unchanged", [note, image]),
  outputCase("text-only output unchanged", [blank]),
  outputCase("empty output unchanged", []),
  outputCase("string output unchanged", "Screenshot saved"),
  outputCase("object output unchanged", { type: "input_image", image_url: "ignored" }),
  outputCase("null output unchanged", null),
  outputCase("numeric output unchanged", 7),
  outputCase("missing output unchanged", undefined),
  outputCase("input_file beside image unchanged", [{ type: "input_file", file_id: "file_fixture" }, image]),
  outputCase("unknown part unchanged", [{ type: "future_part" }, image]),
  outputCase("null part unchanged", [null, image]),
  outputCase("array part unchanged", [[], image]),
  outputCase("string part unchanged", ["not a part", image]),
  outputCase("missing text unchanged", [{ type: "input_text" }, image]),
  outputCase("non-string text unchanged", [{ type: "input_text", text: 0 }, image]),
  outputCase("message output field unchanged", [image], false, "message"),
  ...["anthropic", "chat", "gemini", "unknown"].map((protocol) => ({
    name: `${protocol} protocol unchanged`, context: { protocol }, input: request([result([image])]),
  })),
  { name: "missing context unchanged", input: request([result([image])]) },
  { name: "null context unchanged", context: null, input: request([result([image])]) },
  ...[null, [], "hello", 42].map((input, caseIndex) => ({
    name: `invalid body ${caseIndex} unchanged`, context, input,
  })),
  ...[undefined, null, "hello", {}].map((input, caseIndex) => ({
    name: `non-array input ${caseIndex} unchanged`, context, input: { model: "m", input },
  })),
  {
    name: "malformed items ignored while valid image patched",
    context,
    input: request([null, [], 7, "bad", {}, result([image])]),
    expected: request([null, [], 7, "bad", {}, result([note, image])]),
  },
  {
    name: "all historical matching results patched in one pass",
    context,
    input: request([result([image]), result([image], "custom_tool_call_output"), result("keep"), result([blank, image])]),
    expected: request([result([note, image]), result([note, image], "custom_tool_call_output"), result("keep"), result([note, blank, image])]),
  },
  {
    name: "ordinary user image left unchanged",
    context,
    input: { model: "m", input: [{ role: "user", content: [image] }] },
  },
];
