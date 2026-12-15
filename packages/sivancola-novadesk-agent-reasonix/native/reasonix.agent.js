// Requires the NovaDesk agent-plugin TOML/credentials compatibility patch.
export const agent = {
  id: "reasonix-desktop", name: "Reasonix 1.x", bin: "reasonix",
  dir: "~/.reasonix", config: "~/.reasonix/config.toml", format: "toml",
  credentials: "~/.reasonix/.env", model: "default_model", prefix: "novadesk-agent/",
  notice: "Restart Reasonix and start a new conversation. 重启 Reasonix 并新建会话。",
}

export function connect({gateway, model, config}) {
  if (!model?.id || !gateway?.v1 || !gateway?.key) throw new Error("Choose a NovaDesk model first.")
  const entry = {
    name: "novadesk-agent", display_name: "NovaDesk", kind: "openai",
    base_url: gateway.v1, api_key_env: "NOVADESK_REASONIX_DESKTOP_API_KEY",
    models: [model.id], default: model.id,
  }
  if (model.context > 0) entry.context_window = model.context
  if (model.output > 0) entry.max_output_tokens = model.output
  if (typeof model.images === "boolean") entry.model_overrides = { [model.id]: { vision: model.images } }
  const result = {
    "providers[name=novadesk-agent]": entry,
    "env.NOVADESK_REASONIX_DESKTOP_API_KEY": gateway.key,
  }
  const access = config?.desktop?.provider_access
  if (Array.isArray(access)) result["desktop.provider_access"] = [...new Set([...access, "novadesk-agent"])]
  return result
}
