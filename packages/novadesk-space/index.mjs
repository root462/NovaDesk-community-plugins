import { SpaceRuntime } from "./src/runtime.mjs";
import { loadSpaceSettings, spaceSettingsPath } from "./src/settings.mjs";
import { createUiService } from "./src/ui-service.mjs";

let runtimePromise;
let servicePromise;

async function getRuntime() {
  if (!runtimePromise) {
    runtimePromise = (async () => {
      const settingsPath = spaceSettingsPath();
      const settings = await loadSpaceSettings(settingsPath);
      const command = process.env.NOVADESK_SPACE_CODEX || "codex";
      return SpaceRuntime.connect({
        settings,
        settingsPath,
        command,
        clientOptions: { command },
      });
    })();
  }
  try {
    return await runtimePromise;
  } catch (error) {
    runtimePromise = undefined;
    throw error;
  }
}

function toolsForRuntime(runtime) {
  const tool = Object.fromEntries(runtime.exposedCatalog.map((entry) => [entry.key, {
    description: entry.description,
    args: entry.inputSchema,
    execute: (args) => runtime.execute(entry.key, args),
  }]));
  tool.status = {
    description: "Show the Codex/ChatGPT Space connection, selected default Space and effective tool policy. No document content is read.",
    args: { type: "object", properties: {}, additionalProperties: false },
    execute: () => runtime.getStatus(),
  };
  return { tool };
}

export default {
  id: "novadesk-space",
  server: async (_input, options) => {
    const runtime = await getRuntime();
    if (!servicePromise) {
      const port = Number(options?.port ?? 3489);
      const service = createUiService({ backend: runtime, port });
      servicePromise = service.start().then(() => service);
    }
    try {
      await servicePromise;
    } catch (error) {
      servicePromise = undefined;
      throw error;
    }
    return toolsForRuntime(runtime);
  },
};

async function shutdown() {
  const service = servicePromise ? await servicePromise.catch(() => undefined) : undefined;
  if (service) await service.close();
  const runtime = runtimePromise ? await runtimePromise.catch(() => undefined) : undefined;
  if (runtime) await runtime.close();
}

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, () => {
    void shutdown().finally(() => process.exit(0));
  });
}
process.once("exit", () => {
  if (runtimePromise) void runtimePromise.then((runtime) => runtime.close()).catch(() => {});
});
