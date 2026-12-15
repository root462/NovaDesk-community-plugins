import { MODELS_DEV_BASE_URL } from "../../src/models.mjs";

export const MODELS_DEV_MODELS = {
  "openai/gpt-6.2-sol": {
    id: "openai/gpt-6.2-sol",
    name: "GPT-6.2 Sol",
    description: "An efficient reasoning model for everyday work, multistep agentic workflows, and coding",
    family: "gpt-sol",
    reasoning: true,
    tool_call: true,
    temperature: false,
    release_date: "2026-11-17",
    modalities: { input: ["text", "image", "pdf"], output: ["text"] },
    limit: { context: 1_050_000, input: 922_000, output: 128_000 },
  },
  "openai/gpt-6.2-astra": {
    id: "openai/gpt-6.2-astra",
    name: "GPT-6.2 Astra",
    description: "A frontier reasoning model for coding, computer use, and professional work",
    family: "gpt-astra",
    reasoning: true,
    tool_call: true,
    temperature: false,
    release_date: "2026-11-17",
    modalities: { input: ["text", "image", "pdf"], output: ["text"] },
    limit: { context: 1_050_000, input: 922_000, output: 128_000 },
  },
  "openai/gpt-6.1-sol": {
    id: "openai/gpt-6.1-sol",
    name: "GPT-6.1 Sol",
    description: "Near-Astra performance for complex work at a lower cost",
    family: "gpt-sol",
    reasoning: true,
    tool_call: true,
    temperature: false,
    modalities: { input: ["text", "image", "pdf"], output: ["text"] },
    limit: { context: 1_050_000, input: 922_000, output: 128_000 },
  },
  "openai/gpt-6-astra": {
    id: "openai/gpt-6-astra",
    name: "GPT-6 Astra",
    description: "Reasoning model for complex coding and professional work",
    family: "gpt-sol",
    reasoning: true,
    tool_call: true,
    temperature: false,
    modalities: { input: ["text", "image", "pdf"], output: ["text"] },
    limit: { context: 1_050_000, input: 922_000, output: 128_000 },
  },
  "openai/gpt-5.6-sol": {
    id: "openai/gpt-5.6-sol",
    name: "GPT-5.6 Sol",
    description: "Frontier GPT-5.6 model for complex professional work, coding, and agentic workflows",
    family: "gpt-sol",
    reasoning: true,
    tool_call: true,
    temperature: true,
    release_date: "2026-07-09",
    modalities: { input: ["text", "image"], output: ["text"] },
    limit: { context: 1_050_000, input: 922_000, output: 128_000 },
  },
  "zhipuai/glm-5.3": {
    id: "zhipuai/glm-5.3",
    name: "GLM-5.3",
    description: "Flagship GLM model for long-horizon coding, agents, and complex project delivery",
    family: "glm",
    reasoning: true,
    tool_call: true,
    temperature: true,
    release_date: "2026-08-14",
    modalities: { input: ["text"], output: ["text"] },
    limit: { context: 1_000_000, output: 131_072 },
  },
  "anthropic/claude-opus-4-8": {
    id: "anthropic/claude-opus-4-8",
    name: "Claude Opus 4.8",
    description: "Top Claude Opus tier for the hardest reasoning, coding, and long-horizon agents",
    family: "claude-opus",
    reasoning: true,
    tool_call: true,
    temperature: false,
    release_date: "2026-05-28",
    modalities: { input: ["text", "image", "pdf"], output: ["text"] },
    limit: { context: 1_000_000, output: 128_000 },
  },
  "anthropic/claude-opus-5": {
    id: "anthropic/claude-opus-5",
    name: "Claude Opus 5",
    description: "Strongest Claude Opus model for coding, agents, and professional work",
    family: "claude-opus",
    reasoning: true,
    tool_call: true,
    temperature: false,
    release_date: "2026-07-24",
    modalities: { input: ["text", "image", "pdf"], output: ["text"] },
    limit: { context: 1_000_000, output: 128_000 },
  },
  "deepseek/deepseek-v4-flash": {
    id: "deepseek/deepseek-v4-flash",
    name: "DeepSeek V4 Flash",
    description: "Fast DeepSeek V4 lane for economical reasoning, coding, and long-context work",
    family: "deepseek-flash",
    reasoning: true,
    tool_call: true,
    temperature: true,
    release_date: "2026-04-24",
    modalities: { input: ["text"], output: ["text"] },
    limit: { context: 1_000_000, output: 384_000 },
  },
  "google/gemini-4-carbon": {
    id: "google/gemini-4-carbon",
    name: "Gemini 4 Carbon",
    description: "Balanced Gemini model for long-context analysis and tool use",
    family: "gemini",
    reasoning: true,
    tool_call: true,
    temperature: false,
    modalities: { input: ["text", "image", "audio", "video", "pdf"], output: ["text"] },
    limit: { context: 1_048_576, output: 65_536 },
  },
  "relay/gpt-6.2-sol": {
    id: "relay/gpt-6.2-sol",
    name: "Relay GPT-6.2 Sol",
    family: "gpt-sol",
    reasoning: true,
    tool_call: true,
    temperature: false,
    modalities: { input: ["text"], output: ["text"] },
    limit: { context: 8_192, output: 4_096 },
  },
};

const GPT_EFFORT = [{ type: "effort", values: ["low", "medium", "high", "xhigh", "max"] }];

export const MODELS_DEV_PROVIDERS = {
  openai: {
    id: "openai",
    models: {
      "gpt-6.2-sol": { reasoning_options: GPT_EFFORT },
      "gpt-6.2-astra": { reasoning_options: GPT_EFFORT },
      "gpt-6.1-sol": { reasoning_options: GPT_EFFORT },
      "gpt-6-astra": { reasoning_options: GPT_EFFORT },
      "gpt-5.6-sol": { reasoning_options: [{ type: "effort", values: ["none", "low", "medium", "high", "xhigh", "max"] }] },
    },
  },
  zhipuai: {
    id: "zhipuai",
    models: { "glm-5.3": { reasoning_options: [{ type: "effort", values: ["low", "high", "max"] }] } },
  },
  anthropic: {
    id: "anthropic",
    models: {
      "claude-opus-4-8": { reasoning_options: [{ type: "toggle" }, ...GPT_EFFORT] },
      "claude-opus-5": { reasoning_options: [{ type: "toggle" }, ...GPT_EFFORT] },
    },
  },
  deepseek: {
    id: "deepseek",
    models: {
      "deepseek-v4-flash": { reasoning_options: [{ type: "toggle" }, { type: "effort", values: ["low", "high", "max"] }] },
    },
  },
  google: {
    id: "google",
    models: {
      "gemini-4-carbon": { reasoning_options: [{ type: "effort", values: ["low", "medium", "high"] }] },
    },
  },
  relay: {
    id: "relay",
    models: { "gpt-6.2-sol": { reasoning_options: [{ type: "effort", values: ["low", "high"] }] } },
  },
};

export const MODELS_DEV_CATALOG = {
  models: MODELS_DEV_MODELS,
  providers: MODELS_DEV_PROVIDERS,
};

export function modelsDevResponse(input) {
  const url = new URL(String(input));
  if (url.href === `${MODELS_DEV_BASE_URL}/catalog.json`) return Response.json(MODELS_DEV_CATALOG);
  return undefined;
}
