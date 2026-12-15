import { icon } from "./oneclaw.icon.js";

export const agent = {
  id: "oneclaw",
  name: "OneClaw",
  icon,
  dir: "~/.oneclaw",
  config: "~/.oneclaw/config/novadesk-agent.json",
  model: "model",
  ua: ["OneClaw-Desktop", "OneClaw-Agent"],
};

export function connect({ gateway }) {
  if (gateway.key !== "novadesk-oneclaw" ||
      !/^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?\/v1\/?$/i.test(gateway.v1))
    throw new Error("OneClaw's Agent connection requires the local NovaDesk gateway");
  return { version: 1, baseUrl: gateway.v1, apiKey: gateway.key };
}
