import { validateEndpoint } from "./lib/endpoint.mjs";
import {
  createLoader,
  discoverModels,
  OPENAI_COMPATIBLE,
  PRODUCT,
  PROVIDER,
  USER_AGENT,
} from "./lib/codebuddy.mjs";

export const CodeBuddyEnterprisePlugin = async () => ({
  config: async (cfg) => {
    cfg.provider ??= {};
    cfg.provider[PROVIDER] ??= {
      name: "CodeBuddy Enterprise Self-Hosted",
      npm: OPENAI_COMPATIBLE,
      models: {},
    };
  },

  auth: {
    provider: PROVIDER,
    methods: [
      {
        type: "api",
        label: "CodeBuddy API Key",
        placeholder: "Enter the enterprise API key",
        prompts: [
          {
            type: "text",
            key: "baseURL",
            message: "CodeBuddy Enterprise endpoint",
            placeholder: "https://codebuddy.example.com",
            validate: validateEndpoint,
          },
        ],
      },
    ],
    loader: (getAuth) => createLoader(getAuth),
  },

  provider: {
    id: PROVIDER,
    async models(provider, { auth } = {}) {
      if (auth?.type !== "api") return provider.models;
      return discoverModels(auth, provider.models ?? {});
    },
  },
});

export const _internal = { PROVIDER, OPENAI_COMPATIBLE, USER_AGENT, PRODUCT };
