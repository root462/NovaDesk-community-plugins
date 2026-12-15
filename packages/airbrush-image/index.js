// airbrush-image — a novadesk plugin that generates images with the Airbrush
// image generation API (https://api.airbrush.ai/v1/images).
//
// Format: an OpenCode-style plugin entry. novadesk's plugin host (Bun) calls the
// exported function with (input, options) — options are this plugin's saved
// options in plugins.json — and the returned { tool: { … } } is offered to
// every agent as MCP tools:
//
//   /mcp/novadesk/tools                every plugin's tools (airbrush-image_generate_image)
//   /mcp/novadesk/tools/airbrush-image this plugin's tools alone (generate_image)
//   /mcp/novadesk/hub                  with the MCP router on, as airbrush-image__generate_image
//
// Export ONLY the plugin function: every function the entry module exports is
// called as a plugin (see the novadesk plugin docs).

import {
  DEFAULT_API_URL,
  DEFAULT_ENGINE,
  DEFAULT_GUIDANCE,
  DEFAULT_SIZE,
  DIMENSIONS,
  ENGINES,
  creditCost,
  generateImage,
} from "./airbrush.js"

// creditCosts is the credit table as one line per engine, for the tool
// description: "flux 0.5/1/4/1/1/1 (small/large/xlarge/portrait/landscape/wide_landscape)".
function creditCosts() {
  return ENGINES.map((e) => `${e} ${DIMENSIONS.map((s) => creditCost(e, s)).join("/")}`).join("; ")
}

export default async (input, options) => {
  // Read the saved options at load time (a change reloads the host); the
  // environment of the gateway is the fallback, so the key can stay out of
  // plugins.json too.
  const opts = (options && typeof options === "object" ? options : {}) || {}
  const apiKeyOf = () => String(opts.apiKey || process.env.AIRBRUSH_API_KEY || "").trim()
  const apiUrlOf = () => String(opts.apiUrl || DEFAULT_API_URL).trim() || DEFAULT_API_URL

  return {
    tool: {
      generate_image: {
        description:
          "Generate one image with Airbrush from a text prompt (one call = one image, " +
          "charged on the Airbrush plan's credits only after the image is made). " +
          "Engine and credit cost by size, sizes in the order " +
          `small/large/xlarge/portrait/landscape/wide_landscape: ${creditCosts()}. ` +
          "large is the square default; portrait is tall; landscape and wide_landscape are wide; " +
          "xlarge costs 4 credits. flux and stable-diffusion-xl-pro are the cheapest for tall and wide. " +
          "Returns the image URL, credits used and credits remaining. " +
          "The image is made synchronously; one call has 55 seconds. " +
          "Rate limit errors say how many seconds to wait before retrying.",
        args: {
          type: "object",
          properties: {
            prompt: {
              type: "string",
              description:
                "What to draw, at least 2 characters. Be specific: subject, style, lighting, composition.",
            },
            engine: {
              type: "string",
              enum: ENGINES,
              default: DEFAULT_ENGINE,
              description: `The image model. One of: ${ENGINES.join(", ")}. Defaults to ${DEFAULT_ENGINE}.`,
            },
            size: {
              type: "string",
              enum: DIMENSIONS,
              default: DEFAULT_SIZE,
              description: `The shape of the image. One of: ${DIMENSIONS.join(", ")}. Defaults to ${DEFAULT_SIZE} (square).`,
            },
            negative_prompt: {
              type: "string",
              description: "What to keep out of the image. Optional.",
            },
            seed: {
              type: "integer",
              description:
                "A whole number to repeat a look: same seed and prompt gives a similar image. Omit for random.",
            },
            guidance: {
              type: "integer",
              default: DEFAULT_GUIDANCE,
              description: `How closely the image follows the prompt, as a whole number. Defaults to ${DEFAULT_GUIDANCE}.`,
            },
          },
          required: ["prompt"],
        },
        async execute(args, ctx) {
          const apiKey = apiKeyOf()
          if (!apiKey) {
            throw new Error(
              "airbrush-image: no Airbrush API key set. Save it with " +
                "`novadesk plugin options airbrush-image '{\"apiKey\":\"YOUR_KEY\"}'` " +
                "or set AIRBRUSH_API_KEY in the gateway's environment."
            )
          }
          let data
          try {
            data = await generateImage({
              apiKey,
              apiUrl: apiUrlOf(),
              prompt: args.prompt,
              engine: args.engine || DEFAULT_ENGINE,
              size: args.size || DEFAULT_SIZE,
              negativePrompt: args.negative_prompt,
              seed: args.seed,
              guidance: args.guidance,
              signal: ctx && ctx.abort,
            })
          } catch (e) {
            if (e && (e.name === "AbortError" || e.name === "TimeoutError")) {
              throw new Error(
                "airbrush-image: Airbrush didn't answer in time (a tool call has 55 seconds). " +
                  "Try again, or pick a smaller size."
              )
            }
            throw e
          }
          const calls = data.api_calls || {}
          return (
            `${data.image_url}\n\n` +
            `engine ${args.engine || DEFAULT_ENGINE} · size ${args.size || DEFAULT_SIZE}` +
            (args.seed !== undefined ? ` · seed ${args.seed}` : "") +
            ` · credits used ${data.credits_used} · remaining ${data.credits_remaining}` +
            (calls.monthly !== undefined || calls.total !== undefined
              ? ` · api calls ${calls.monthly ?? "?"} monthly / ${calls.total ?? "?"} total`
              : "")
          )
        },
      },
    },
  }
}
