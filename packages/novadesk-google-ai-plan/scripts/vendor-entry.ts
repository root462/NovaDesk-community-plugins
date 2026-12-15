import catalog from "pi-source/catalog/providers/google-ai-ultra.ts";
import type { ProviderContext } from "pi-source/catalog/define.ts";

const catalogContext = {} as ProviderContext;
export const models = catalog.models!(catalogContext);
for (const model of models) catalog.finalize?.(model, catalogContext);

export { answer, contextOf, failure, levelOf } from "novadesk-source";
export { streamSimple } from "pi-source/src/api/google-interactions.ts";
export { createGoogleAiUltraOAuth as createGoogleAiPlanOAuth } from "pi-source/src/auth/oauth/google-ai-ultra.ts";
export { clampThinkingLevel, getSupportedThinkingLevels } from "pi-source/src/models.ts";
export { normalizeContext } from "pi-source/src/utils/transcript.ts";
