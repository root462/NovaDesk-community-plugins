import assert from "node:assert/strict";
import test from "node:test";
import { onProvider } from "../request-patcher.middleware.mjs";

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isGptName(model) {
  if (typeof model !== "string") return false;
  const trimmed = model.trim();
  const start = trimmed.indexOf("/") + 1;
  return trimmed.slice(start, start + 4).toLowerCase() === "gpt-";
}

function deepCloneAndFreeze(value) {
  if (Array.isArray(value)) {
    return Object.freeze(value.map((item) => deepCloneAndFreeze(item)));
  }
  if (value !== null && typeof value === "object") {
    const copy = {};
    for (const key of Object.keys(value)) {
      copy[key] = deepCloneAndFreeze(value[key]);
    }
    return Object.freeze(copy);
  }
  return value;
}

test("Disabled, malformed, or non-object inputs cannot modify a request", () => {
  for (const invalidBody of [null, undefined, "str", 123, []]) {
    assert.equal(onProvider(invalidBody, { protocol: "responses", model: "gpt-6.2-sol" }), undefined);
  }

  const body = Object.freeze({ model: "gpt-6.2-sol", input: "hello" });
  const malformedAndDisabled = [
    [],
    "enabled",
    123,
    { enabled: false },
    { enabled: false, tier: "ultrafast" },
    { enabled: false, cyberAccessEnabled: false },
    { enabled: false, cyberAccessEnabled: false, cyberAccessProgram: "daybreak_blue" },
    { enabled: "true", tier: "priority", cyberAccessEnabled: true, cyberAccessProgram: "daybreak_blue" },
    { enabled: undefined, cyberAccessEnabled: true, cyberAccessProgram: "daybreak_blue" },
    { enabled: true, tier: "invalid", cyberAccessEnabled: true, cyberAccessProgram: "daybreak_blue" },
    { enabled: true, tier: "priority", cyberAccessEnabled: "true", cyberAccessProgram: "daybreak_blue" },
    { enabled: true, tier: "priority", cyberAccessEnabled: undefined, cyberAccessProgram: "daybreak_blue" },
    { enabled: true, tier: "priority", cyberAccessEnabled: true, cyberAccessProgram: "invalid" },
    { enabled: true, tier: "priority", cyberAccessEnabled: true, cyberAccessProgram: null },
    { enabled: false, tier: "priority", cyberAccessEnabled: true, cyberAccessProgram: "daybreakBlue" },
  ];

  for (const options of malformedAndDisabled) {
    assert.equal(onProvider(body, { protocol: "responses", model: body.model, options }), undefined);
  }
});

test("Existing client tiers are preserved across protocols while missing cyber access is patched", () => {
  for (const protocol of ["chat", "responses"]) {
    for (const serviceTier of ["auto", "priority", "ultrafast", null, "", false, 0, undefined]) {
      const frozenBody = Object.freeze({ model: "gpt-6.2-sol", service_tier: serviceTier });
      assert.equal(
        onProvider(frozenBody, {
          protocol,
          model: frozenBody.model,
          options: { enabled: true, tier: "priority", cyberAccessEnabled: false, cyberAccessProgram: "daybreak_blue" },
        }),
        undefined,
      );

      const body = { model: "gpt-6.2-sol", service_tier: serviceTier };
      const result = onProvider(body, {
        protocol,
        model: body.model,
        options: { enabled: true, tier: "priority", cyberAccessEnabled: true, cyberAccessProgram: "daybreak_blue" },
      });
      assert.equal(result, body);
      assert.equal(result.service_tier, serviceTier);
      assert.deepEqual(result.access_programs, { cyber: "daybreak_blue" });
    }
  }
});

test("Existing access_programs.cyber and non-object access_programs are preserved across protocols", () => {
  for (const protocol of ["chat", "responses"]) {
    for (const cyber of ["standard", "daybreak_blue", "daybreak_red", null, "", false, 0, undefined]) {
      const frozenAccessPrograms = Object.freeze({ cyber, org: "keep" });
      const frozenBody = Object.freeze({ model: "gpt-6.2-sol", access_programs: frozenAccessPrograms });
      assert.equal(
        onProvider(frozenBody, {
          protocol,
          model: frozenBody.model,
          options: { enabled: false, tier: "priority", cyberAccessEnabled: true, cyberAccessProgram: "daybreak_red" },
        }),
        undefined,
      );

      const body = { model: "gpt-6.2-sol", access_programs: frozenAccessPrograms };
      const result = onProvider(body, {
        protocol,
        model: body.model,
        options: { enabled: true, tier: "ultrafast", cyberAccessEnabled: true, cyberAccessProgram: "daybreak_red" },
      });
      assert.equal(result, body);
      assert.equal(result.service_tier, "ultrafast");
      assert.deepEqual(result.access_programs, { cyber, org: "keep" });
    }

    for (const nonObjectAccessPrograms of [null, undefined, [], "daybreak_blue", 0, false]) {
      const frozenBody = Object.freeze({ model: "gpt-6.2-sol", access_programs: nonObjectAccessPrograms });
      assert.equal(
        onProvider(frozenBody, {
          protocol,
          model: frozenBody.model,
          options: { enabled: false, tier: "priority", cyberAccessEnabled: true, cyberAccessProgram: "daybreak_blue" },
        }),
        undefined,
      );

      const body = { model: "gpt-6.2-sol", access_programs: nonObjectAccessPrograms };
      const result = onProvider(body, {
        protocol,
        model: body.model,
        options: { enabled: true, tier: "priority", cyberAccessEnabled: true, cyberAccessProgram: "daybreak_blue" },
      });
      assert.equal(result, body);
      assert.equal(result.service_tier, "priority");
      assert.equal(result.access_programs, nonObjectAccessPrograms);
    }
  }
});

test("Existing object access_programs without cyber preserves sibling keys without mutating original object", () => {
  for (const protocol of ["chat", "responses"]) {
    for (const program of ["standard", "daybreak_blue", "daybreak_red"]) {
      const originalAccessPrograms = Object.freeze({ other: "keep", tier: 2 });
      const body = { model: "gpt-6.2-sol", access_programs: originalAccessPrograms };
      const result = onProvider(body, {
        protocol,
        model: body.model,
        options: { enabled: false, tier: "priority", cyberAccessEnabled: true, cyberAccessProgram: program },
      });
      assert.equal(result, body);
      assert.notEqual(result.access_programs, originalAccessPrograms);
      assert.deepEqual(originalAccessPrograms, { other: "keep", tier: 2 });
      assert.deepEqual(result.access_programs, { other: "keep", tier: 2, cyber: program });
      assert.equal(Object.hasOwn(result, "service_tier"), false);
    }
  }
});

test("Patching fills service_tier and access_programs.cyber independently and together across models", () => {
  const modelCases = [
    { ctxModel: "gpt-6.2-sol", providerModel: undefined },
    { ctxModel: "codex/gpt-6.2-sol", providerModel: undefined },
    { ctxModel: "work", providerModel: "codex/gpt-6.2-sol" },
  ];

  for (const protocol of ["chat", "responses"]) {
    for (const { ctxModel, providerModel } of modelCases) {
      for (const tier of ["priority", "ultrafast"]) {
        for (const program of ["standard", "daybreak_blue", "daybreak_red"]) {
          const input = Object.freeze([Object.freeze({ role: "user", content: "hello" })]);

          const tierOnlyBody = { input, model: ctxModel, stream: true, temperature: 0.4 };
          const tierOnlyResult = onProvider(tierOnlyBody, {
            protocol,
            model: ctxModel,
            provider: providerModel ? { model: providerModel } : undefined,
            options: { enabled: true, tier, cyberAccessEnabled: false, cyberAccessProgram: program },
          });
          assert.equal(tierOnlyResult.service_tier, tier);
          assert.equal(Object.hasOwn(tierOnlyResult, "access_programs"), false);
          assert.equal(tierOnlyResult.input, input);
          assert.equal(tierOnlyResult.stream, true);
          assert.equal(tierOnlyResult.temperature, 0.4);

          const cyberOnlyBody = { input, model: ctxModel, stream: true, temperature: 0.4 };
          const cyberOnlyResult = onProvider(cyberOnlyBody, {
            protocol,
            model: ctxModel,
            provider: providerModel ? { model: providerModel } : undefined,
            options: { enabled: false, tier, cyberAccessEnabled: true, cyberAccessProgram: program },
          });
          assert.equal(Object.hasOwn(cyberOnlyResult, "service_tier"), false);
          assert.deepEqual(cyberOnlyResult.access_programs, { cyber: program });
          assert.equal(cyberOnlyResult.input, input);
          assert.equal(cyberOnlyResult.stream, true);
          assert.equal(cyberOnlyResult.temperature, 0.4);

          const bothBody = { input, model: ctxModel, stream: true, temperature: 0.4 };
          const bothResult = onProvider(bothBody, {
            protocol,
            model: ctxModel,
            provider: providerModel ? { model: providerModel } : undefined,
            options: { enabled: true, tier, cyberAccessEnabled: true, cyberAccessProgram: program },
          });
          assert.equal(bothResult.service_tier, tier);
          assert.deepEqual(bothResult.access_programs, { cyber: program });
          assert.equal(bothResult.input, input);
          assert.equal(bothResult.stream, true);
          assert.equal(bothResult.temperature, 0.4);
        }
      }
    }
  }
});

test("Missing cyber access options default to OFF for upgrades and empty options", () => {
  for (const options of [undefined, null, {}, { enabled: true, tier: "priority" }]) {
    const body = { model: "gpt-6.2-sol", input: "hello" };
    const result = onProvider(body, { protocol: "responses", model: body.model, options });
    assert.equal(result.service_tier, "priority");
    assert.equal(Object.hasOwn(result, "access_programs"), false);
  }
});

test("Non-GPT models and unsupported protocols leave frozen requests unchanged", () => {
  const body = Object.freeze({ model: "claude-sonnet", input: "hello" });
  const alwaysOnOptions = {
    enabled: true,
    tier: "priority",
    cyberAccessEnabled: true,
    cyberAccessProgram: "daybreak_blue",
  };

  assert.equal(onProvider(body, undefined), undefined);
  for (const protocol of ["anthropic", "gemini", "", null, undefined]) {
    assert.equal(onProvider(body, { protocol, model: "gpt-6.2-sol", options: alwaysOnOptions }), undefined);
  }
  for (const protocol of ["chat", "responses"]) {
    assert.equal(
      onProvider(body, { protocol, model: "claude-sonnet", provider: { model: "anthropic/claude-sonnet" }, options: alwaysOnOptions }),
      undefined,
    );
  }
});

test("Property invariants hold across protocol, model, initial body, and option combinations", () => {
  const protocols = ["chat", "responses", "anthropic", undefined];
  const models = [
    { model: "gpt-6.2-sol", providerModel: undefined },
    { model: "work", providerModel: "codex/gpt-6.2-sol" },
    { model: "claude-sonnet", providerModel: "claude-sonnet" },
    { model: "GPT-5", providerModel: undefined },
  ];
  const initialBodies = [
    { model: "x", input: "hi" },
    { model: "x", service_tier: "auto" },
    { model: "x", service_tier: null },
    { model: "x", access_programs: { cyber: "standard" } },
    { model: "x", access_programs: { other: "keep" } },
    { model: "x", access_programs: null },
    { model: "x", access_programs: [] },
    { model: "x", service_tier: "auto", access_programs: { cyber: "daybreak_red" } },
  ];
  const optionCases = [
    undefined,
    null,
    {},
    { enabled: true, tier: "priority" },
    { enabled: false, tier: "priority", cyberAccessEnabled: true, cyberAccessProgram: "daybreak_blue" },
    { enabled: true, tier: "ultrafast", cyberAccessEnabled: true, cyberAccessProgram: "daybreak_red" },
    { enabled: true, tier: "priority", cyberAccessEnabled: false, cyberAccessProgram: "daybreak_blue" },
    { enabled: true, tier: "priority", cyberAccessEnabled: true, cyberAccessProgram: "invalid" },
    { enabled: true, tier: "invalid", cyberAccessEnabled: true, cyberAccessProgram: "daybreak_blue" },
    { enabled: true, tier: "priority", cyberAccessEnabled: "true", cyberAccessProgram: "daybreak_blue" },
  ];

  for (const protocol of protocols) {
    for (const { model, providerModel } of models) {
      for (const baseBody of initialBodies) {
        for (const options of optionCases) {
          const ctx = {
            protocol,
            model,
            provider: providerModel ? { model: providerModel } : undefined,
            options,
          };

          const optsObj = options == null ? {} : options;
          const validOpts = (options == null || isPlainObject(options))
            && typeof (Object.hasOwn(optsObj, "enabled") ? optsObj.enabled : true) === "boolean"
            && ["priority", "ultrafast"].includes(Object.hasOwn(optsObj, "tier") ? optsObj.tier : "priority")
            && typeof (Object.hasOwn(optsObj, "cyberAccessEnabled") ? optsObj.cyberAccessEnabled : false) === "boolean"
            && ["standard", "daybreak_blue", "daybreak_red"].includes(
              Object.hasOwn(optsObj, "cyberAccessProgram") ? optsObj.cyberAccessProgram : "standard",
            );

          const enabled = validOpts ? (Object.hasOwn(optsObj, "enabled") ? optsObj.enabled : true) : false;
          const tier = validOpts ? (Object.hasOwn(optsObj, "tier") ? optsObj.tier : "priority") : "priority";
          const cyberAccessEnabled = validOpts
            ? (Object.hasOwn(optsObj, "cyberAccessEnabled") ? optsObj.cyberAccessEnabled : false)
            : false;
          const cyberAccessProgram = validOpts
            ? (Object.hasOwn(optsObj, "cyberAccessProgram") ? optsObj.cyberAccessProgram : "standard")
            : "standard";

          const supportedContext = (protocol === "chat" || protocol === "responses")
            && (isGptName(model) || isGptName(providerModel));

          const expectTier = validOpts
            && supportedContext
            && enabled
            && !Object.hasOwn(baseBody, "service_tier");
          const hasAccessPrograms = Object.hasOwn(baseBody, "access_programs");
          const expectCyber = validOpts
            && supportedContext
            && cyberAccessEnabled
            && (!hasAccessPrograms || (isPlainObject(baseBody.access_programs) && !Object.hasOwn(baseBody.access_programs, "cyber")));

          if (!expectTier && !expectCyber) {
            const frozen = deepCloneAndFreeze(baseBody);
            assert.equal(onProvider(frozen, ctx), undefined);
            continue;
          }

          const body = {};
          for (const key of Object.keys(baseBody)) {
            body[key] = deepCloneAndFreeze(baseBody[key]);
          }
          const originalSnapshot = structuredClone(baseBody);
          const result = onProvider(body, ctx);
          assert.equal(result, body);

          if (expectTier) {
            assert.equal(result.service_tier, tier);
          } else if (Object.hasOwn(originalSnapshot, "service_tier")) {
            assert.equal(result.service_tier, originalSnapshot.service_tier);
          } else {
            assert.equal(Object.hasOwn(result, "service_tier"), false);
          }

          if (expectCyber) {
            const expectedPrograms = hasAccessPrograms
              ? { ...originalSnapshot.access_programs, cyber: cyberAccessProgram }
              : { cyber: cyberAccessProgram };
            assert.deepEqual(result.access_programs, expectedPrograms);
          } else if (Object.hasOwn(originalSnapshot, "access_programs")) {
            assert.deepEqual(result.access_programs, originalSnapshot.access_programs);
          } else {
            assert.equal(Object.hasOwn(result, "access_programs"), false);
          }

          for (const key of Object.keys(originalSnapshot)) {
            if (key !== "service_tier" && key !== "access_programs") {
              assert.deepEqual(result[key], originalSnapshot[key]);
            }
          }

          assert.equal(onProvider(deepCloneAndFreeze(result), ctx), undefined);
        }
      }
    }
  }
});
