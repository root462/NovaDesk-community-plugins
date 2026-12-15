// NovaDesk loads agent descriptors in a restricted embedded JS runtime.
const AGENT_ID = "openscience";

export const agent = {
  id: AGENT_ID,
  name: "Open Science",
  icon: "data:image/png;base64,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",
  config: "$APPDATA/com.ai4s.workbench/runtime/xdg-config/opencode/opencode.json",
  format: "json",
  model: "model",
  prefix: "novadesk/",
  merge: ["provider.novadesk.models"],
  notice: "Reopen Open Science to load the NovaDesk connection.",
};

function validGateway(gateway) {
  return gateway && typeof gateway.v1 === "string" && gateway.v1.length > 0 &&
    typeof gateway.key === "string" && gateway.key.length > 0;
}


export function connect(input) {
  const { gateway, models } = input ?? {};
  if (!validGateway(gateway)) {
    throw new Error("Open Science requires the NovaDesk gateway supplied by the agent contract");
  }

  const intent = {
    "provider.novadesk": {
      npm: "@ai-sdk/openai-compatible",
      options: { baseURL: gateway.v1, apiKey: gateway.key },
      models: Object.fromEntries((Array.isArray(models) ? models : []).map((entry) => {
        if (!entry || typeof entry.id !== "string" || entry.id.length === 0) return null;
        const model = {};
        if (typeof entry.name === "string") model.name = entry.name;
        if (Number.isFinite(entry.context) && entry.context > 0) {
          model.limit = { context: entry.context };
          if (Number.isFinite(entry.output) && entry.output > 0) model.limit.output = entry.output;
        }
        if (typeof entry.images === "number" && entry.images > 0) {
          model.modalities = { input: ["text", "image"], output: ["text"] };
        }
        return [entry.id, model];
      }).filter(Boolean)),
    },
  };
  return intent;
}
