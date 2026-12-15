// Hindsight's requests as hindsight-api writes them (engine/reflect/tools_schema.py
// and providers/tools_via_schema.py, as of v1.3.2): the function names and parameters
// as shipped, the descriptions shortened.

export const DECLARATIONS = "## Functions\n\nYou act by calling these functions:\n\n"
export const SCHEMA_INSTRUCTION =
  "Respond with one JSON object holding your answer, shaped as this JSON Schema describes. " +
  "The schema is a description, not the answer: never repeat it."
export const FREE_REQUEST =
  'Decide your next step: call exactly ONE of the declared functions. Reply with one JSON object, ' +
  '{"call": {"name": <function name>, "arguments": {...}}}.'
export const CLOSING_REQUEST =
  "## Answer now\n" +
  "Stop retrieving. Call the `done` tool with your final answer, built from the tool results above.\n" +
  "This is the ANSWER, not a summary of it: carry over every relevant fact, date and number from the " +
  "tool results."

// What a reflect with every retrieval kind enabled offers a free turn
export const LOOP_TOOLS = ["search_mental_models", "search_observations", "recall"]

export const FUNCTIONS = [
  {
    name: "search_mental_models",
    description: "Search user-curated mental models (stored reflect responses).",
    parameters: {
      type: "object",
      properties: {
        reason: { type: "string", description: "Brief explanation of why you're making this search" },
        query: { type: "string", description: "Search query to find relevant mental models" },
        max_results: { type: "integer", description: "Maximum number of mental models to return" }
      },
      required: ["reason", "query"]
    }
  },
  {
    name: "search_observations",
    description: "Search consolidated observations (auto-generated knowledge).",
    parameters: {
      type: "object",
      properties: {
        reason: { type: "string", description: "Brief explanation of why you're making this search" },
        query: { type: "string", description: "Search query to find relevant observations" },
        max_tokens: { type: "integer", description: "Maximum tokens for results" }
      },
      required: ["reason", "query"]
    }
  },
  {
    name: "recall",
    description: "Search raw memories (facts and experiences).",
    parameters: {
      type: "object",
      properties: {
        reason: { type: "string", description: "Brief explanation of why you're making this search" },
        query: { type: "string", description: "Search query string" },
        max_tokens: { type: "integer", description: "Optional limit on result size" },
        max_chunk_tokens: { type: "integer", description: "Maximum tokens for raw source chunk text" }
      },
      required: ["reason", "query"]
    }
  },
  {
    name: "read_mental_models",
    description: "Read mental models in full, by id.",
    parameters: {
      type: "object",
      properties: {
        reason: { type: "string", description: "Brief explanation of why you're reading these" },
        mental_model_ids: { type: "array", items: { type: "string" } },
        max_tokens: { type: "integer", description: "How much of each page to read" }
      },
      required: ["reason", "mental_model_ids"]
    }
  },
  {
    name: "done",
    description: "Signal completion with your final answer.",
    parameters: {
      type: "object",
      properties: {
        answer: { type: "string", description: "Your response as well-formatted markdown" },
        memory_ids: { type: "array", items: { type: "string" } },
        mental_model_ids: { type: "array", items: { type: "string" } },
        observation_ids: { type: "array", items: { type: "string" } },
        answer_found: { type: "boolean", description: "true if what you retrieved states the answer" }
      },
      required: ["answer", "answer_found"]
    }
  }
]

export function systemPrompt() {
  return "You are Hindsight's reflect agent.\n\n" + DECLARATIONS + JSON.stringify(FUNCTIONS, null, 1)
}

export function argumentsSchema(name) {
  const fn = FUNCTIONS.find((f) => f.name === name)
  return { type: "object", properties: fn.parameters.properties, required: fn.parameters.required }
}

export function freeSchema(allowed) {
  return {
    type: "object",
    properties: {
      call: {
        anyOf: allowed.map((name) => ({
          type: "object",
          properties: { name: { type: "string", enum: [name] }, arguments: argumentsSchema(name) },
          required: ["name", "arguments"],
          additionalProperties: false
        }))
      }
    },
    required: ["call"],
    additionalProperties: false
  }
}

const RESULT =
  "Result of `search_observations`:\n" +
  "<observation: ~/.zcode/backup holds two hand-made copies from 2026-11-24, 740M>"

// hindsightRequest: a reflect request one retrieval in, asking for the given turn:
// "free", "closing", or the name of the function the turn forces. schema says where
// the turn's schema rides: at the end of the turn ("turn", as a provider without
// json_schema is given it), in response_format ("body"), or nowhere ("none").
export function hindsightRequest({
  turn = "free",
  allowed = LOOP_TOOLS,
  schema = "turn",
  result = RESULT,
  request
} = {}) {
  const forced = turn === "free" || turn === "closing" ? "done" : turn
  const asked =
    request === undefined
      ? turn === "free"
        ? FREE_REQUEST
        : turn === "closing"
          ? CLOSING_REQUEST
          : "Call `" + turn + "` now (Search consolidated observations). Reply with only its arguments, " +
            "as one JSON object."
      : request
  const held = turn === "free" ? freeSchema(allowed) : argumentsSchema(forced)
  const messages = [
    { role: "system", content: systemPrompt() },
    {
      role: "user",
      content:
        "What are the ~/.zcode/backup directories, and can they be deleted?\n\n" +
        "Call `search_observations` now (Search consolidated observations). Reply with only its " +
        "arguments, as one JSON object."
    },
    {
      role: "assistant",
      content:
        '{"call": {"name": "search_observations", "arguments": ' +
        '{"query": "zcode backup directories", "reason": "looking for a record of them"}}}'
    },
    {
      role: "user",
      content: schema === "turn" ? result + "\n\n" + asked + "\n\n" + SCHEMA_INSTRUCTION + "\n" + JSON.stringify(held) : result + "\n\n" + asked
    }
  ]
  return {
    model: "group/deepseek-v4.1-flash",
    messages,
    response_format:
      schema === "body"
        ? { type: "json_schema", json_schema: { name: "response", strict: true, schema: held } }
        : { type: "json_object" },
    temperature: 0.2,
    max_completion_tokens: 16000
  }
}

// hindsightContext: the ctx novadesk gives a hook for a request Hindsight sent it
export function hindsightContext(options) {
  return {
    protocol: "chat",
    model: "group/deepseek-v4.1-flash",
    stream: false,
    path: "/v1/chat/completions",
    agent: "hindsight",
    caller: { agent: "hindsight", name: "Hindsight", via: [] },
    options,
    state: {}
  }
}
