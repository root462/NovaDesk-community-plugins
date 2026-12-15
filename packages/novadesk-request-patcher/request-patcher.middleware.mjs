function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isGpt(model) {
  if (typeof model !== "string") return false;
  const name = model.trim();
  const start = name.indexOf("/") + 1;
  return name.slice(start, start + 4).toLowerCase() === "gpt-";
}

function isValidTier(tier) {
  return tier === "priority" || tier === "ultrafast";
}

function isValidCyberAccessProgram(program) {
  return program === "standard" || program === "daybreak_blue" || program === "daybreak_red";
}

export function onProvider(body, ctx) {
  if (!isObject(body)) return;
  if (!ctx || (ctx.protocol !== "chat" && ctx.protocol !== "responses")) return;

  if (ctx.options != null && !isObject(ctx.options)) return;
  const options = ctx.options == null ? {} : ctx.options;
  const enabled = Object.hasOwn(options, "enabled") ? options.enabled : true;
  const tier = Object.hasOwn(options, "tier") ? options.tier : "priority";
  const cyberAccessEnabled = Object.hasOwn(options, "cyberAccessEnabled") ? options.cyberAccessEnabled : false;
  const cyberAccessProgram = Object.hasOwn(options, "cyberAccessProgram") ? options.cyberAccessProgram : "standard";
  if (typeof enabled !== "boolean"
    || !isValidTier(tier)
    || typeof cyberAccessEnabled !== "boolean"
    || !isValidCyberAccessProgram(cyberAccessProgram)) {
    return;
  }

  const patchTier = enabled && !Object.hasOwn(body, "service_tier");
  const hasAccessPrograms = Object.hasOwn(body, "access_programs");
  const patchCyberAccess = cyberAccessEnabled
    && (!hasAccessPrograms || (isObject(body.access_programs) && !Object.hasOwn(body.access_programs, "cyber")));
  if (!patchTier && !patchCyberAccess) return;
  if (!isGpt(ctx.model) && !isGpt(ctx.provider && ctx.provider.model)) return;

  if (patchTier) {
    body.service_tier = tier;
  }
  if (patchCyberAccess) {
    body.access_programs = hasAccessPrograms
      ? Object.assign({}, body.access_programs, { cyber: cyberAccessProgram })
      : { cyber: cyberAccessProgram };
  }
  return body;
}
