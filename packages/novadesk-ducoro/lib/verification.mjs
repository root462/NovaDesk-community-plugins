import { desiredResources as planDesiredResources } from "./resource-plan.mjs";
import { validateLibrary } from "./library-schema.mjs";
import { resolveLocalDucoroHome } from "./local-home.mjs";
import { combineInstructions, instructionBlock, instructionsMatch, renderSubagent } from "./total.mjs";
import { readableMcpHash, totalTargets } from "./resource-fingerprint.mjs";
import { mcpCommand, planResourceScopes } from "./resource-scopes.mjs";
import * as Plans from "./plan-rules.mjs";
import { mapLimit } from "./performance.mjs";
import { planAccountConnector, samePolicy } from "./account-plan.mjs";
import { sha256 as hash } from "./utils.mjs";
import { lstat, readFile, realpath } from "node:fs/promises";
import { join, sep } from "node:path";
import {
  findSkillSource,
  readSkillBundle,
  skillName,
  skillVerificationFingerprints,
} from "./skill-bundle.mjs";
import { validateOptions } from "./options.mjs";
import { contentChanges } from "./content-preview.mjs";
import { gatewayModelState, list, policyRows } from "./inventory-shapes.mjs";
import { modelEligible, modelTarget } from "./model-sync.mjs";
import { DEFAULTS } from "./defaults.mjs";

const STATUS_MESSAGES = {
  verified: "已读取配置并核验一致",
  failed: "读取结果与期望不一致",
  unknown: "结果待核实，请重新读取；不要直接重复写入",
  skipped: "本项未启用或未选择",
};

export async function verifyConfiguration({
  options,
  state,
  run,
  paths,
  report = {},
  signal,
  onProgress = () => {},
}) {
  const trial = options.planTrial;
  const safeResolve = (o) => (validateOptions(o).length ? o : Plans.resolve(o));
  const formalOptions = trial ? safeResolve({ ...options, planTrial: null }) : null;
  options = safeResolve(options);
  const rows = [];
  const start = Date.now();
  const deadline = start + 25000;

  let source = null;
  let library = null;
  let instructionBase = null;
  let exported;
  let home = null;
  let roster = null;

  const add = (feature, target, status, evidence = {}) => {
    rows.push({
      feature,
      target,
      status,
      stages: {
        saved: "confirmed",
        written: status === "verified" ? "confirmed" : "unknown",
        verified: status,
        runtimeLoaded: "unknown",
      },
      ...evidence,
      ...(status === "unknown"
        ? {
            missingEvidence: evidence.missingEvidence ?? "缺少完整的已保存正文读回证据。",
            nextStep:
              evidence.nextStep ?? "请在 Ducoro 中检查此资源后重新核验，并在下一轮会话确认加载。",
          }
        : {}),
      message: STATUS_MESSAGES[status],
    });
    onProgress({ rows, running: true });
  };

  const read = async (args) => {
    try {
      const remaining = deadline - Date.now();
      if (remaining <= 0 || signal?.aborted) return null;
      const r = await run(args, { timeoutMs: Math.min(5000, remaining), signal });
      return r.ok ? r.json : null;
    } catch (error) {
      if (signal?.aborted || error?.name === "AbortError") return null;
      return null;
    }
  };

  const listCache = new Map();
  const readCachedList = (args) => {
    const key = JSON.stringify(args);
    if (!listCache.has(key)) listCache.set(key, read(args));
    return listCache.get(key);
  };

  await Promise.all([
    (async () => {
      try {
        source = JSON.parse(await readFile(paths.bridge, { encoding: "utf8", signal }));
      } catch (error) {
        if (signal?.aborted) throw error;
        if (error?.code !== "ENOENT" && !(error instanceof SyntaxError)) {
          /* Optional bridge export unreadable; stays null so connection verification degrades to unknown. */
        }
      }
    })(),
    (async () => {
      try {
        library = validateLibrary(JSON.parse(await readFile(paths.library, { encoding: "utf8", signal })));
        const item = library.instructions;
        if (
          item &&
          !item.offHere &&
          !item.disabled &&
          item.enabled !== false &&
          item.agents?.includes("ducoro")
        ) {
          const exportedInstructions = await readFile(paths.instructions, { encoding: "utf8", signal });
          const match = /<!-- novadesk:begin[^\n]*-->\r?\n([\s\S]*?)<!-- novadesk:end -->/.exec(exportedInstructions);
          if (match) instructionBase = match[1];
        } else {
          instructionBase = "";
        }
      } catch (error) {
        if (signal?.aborted) throw error;
        /* Missing or invalid library/instructions leaves instructionBase=null so rows report unknown. */
      }
    })(),
    (async () => {
      try {
        exported = JSON.parse(await readFile(paths.mcp, { encoding: "utf8", signal }));
      } catch (error) {
        if (signal?.aborted) throw error;
      }
    })(),
    (async () => {
      roster = await read(["agent", "list"]);
    })(),
    (async () => {
      try {
        const remaining = deadline - Date.now();
        if (remaining > 0 && !signal?.aborted) {
          home = await resolveLocalDucoroHome({
            paths,
            run,
            timeoutMs: Math.min(5000, remaining),
            signal,
          });
        }
      } catch {
        /* Non-local or unreachable daemon leaves home=null; local path checks stay unknown. */
      }
    })(),
  ]);

  const sourceModel = (typeof source?.model === "string" ? source.model : typeof source?.model?.id === "string" ? source.model.id : "").trim() || undefined;
  const rosterReady =
    Array.isArray(roster) || Array.isArray(roster?.agents) || Array.isArray(roster?.bots);
  const bots = rosterReady ? list(roster, ["agents", "bots"]) : [];

  const ownedProfiles = state.total?.profiles ?? {};
  const instructionTargets = new Set();
  const instructionsEnabled = options.syncInstructions !== false;
  const hasExtraInstructions = Object.values(options.botInstructions ?? {}).some(
    (v) => typeof v === "string" && v.trim().length > 0,
  );
  if (
    instructionsEnabled &&
    (instructionBase === null || instructionBase !== "" || hasExtraInstructions)
  ) {
    if (!rosterReady) {
      add("instructions", "global", "unknown");
    } else {
      for (const bot of bots) {
        const selected = options.targetAgents?.length
          ? options.targetAgents.includes(bot.id)
          : bot.modelPreference?.connectionSlug === options.connectionSlug;
        if (!selected) continue;
        if (instructionBase === null || instructionBlock(combineInstructions(instructionBase, options.botInstructions?.[bot.id]))) {
          instructionTargets.add(bot.id);
        }
      }
    }
  }

  const verifyModelsStage = async () => {
    if (options.syncAgentModels !== false && options.syncConnection !== false) {
      const gateway = gatewayModelState(source);
      if (gateway.status === "disconnected") {
        add("models", "global", "skipped");
        return;
      }
      if (gateway.status === "unknown") {
        add("models", "global", "unknown");
        return;
      }
      if (!rosterReady) {
        add("models", "global", "unknown");
      } else {
        for (const bot of bots.filter(
          (x) => x?.modelPreference && modelEligible(options, x),
        )) {
          const expected = modelTarget(options, bot.id, sourceModel);
          const status = expected
            ? bot.modelPreference?.model === expected
              ? "verified"
              : "failed"
            : "unknown";
          add("models", bot.id, status);
        }
      }
    } else {
      add("models", "global", "skipped");
    }
  };

  const verifyInstructionsStage = () =>
    mapLimit([...new Set([...Object.keys(ownedProfiles), ...instructionTargets])], 4, async (id) => {
      if (instructionsEnabled && instructionTargets.has(id) && instructionBase === null) {
        add("instructions", id, "unknown");
        return;
      }
      const data = await read(["agent", "get", id]);
      const bot = data?.agent ?? data;
      const owned = ownedProfiles[id];
      const selected =
        instructionsEnabled &&
        bot &&
        (options.targetAgents?.length
          ? options.targetAgents.includes(id)
          : bot.modelPreference?.connectionSlug === options.connectionSlug);
      const text = selected ? combineInstructions(instructionBase, options.botInstructions?.[id]) : "";
      const expected = instructionBlock(text);
      const unknown =
        (selected && instructionBase === null) ||
        !bot ||
        bot.id !== id ||
        typeof bot.profile !== "string";
      const profile = typeof bot?.profile === "string" ? bot.profile : "";
      const matches =
        instructionsMatch(profile, expected) &&
        (!expected || (owned?.pending ?? owned?.block) === expected);
      add("instructions", id, unknown ? "unknown" : matches ? "verified" : "failed");
    }, { signal });

  const desired = options.syncMcp ? options.accountConnectors ?? {} : {};
  const verifyAccountsStage = () =>
    mapLimit(
      [...new Set([...Object.keys(state.accountConnectors ?? {}), ...Object.keys(desired)])],
      4,
      async (id) => {
        const entries = state.accountConnectors?.[id] ?? {};
        const data = await read(["agent", "connector", "list", id]);
        let rowsBySlug = null;
        if (data) {
          try {
            rowsBySlug = new Map(policyRows(data).map((x) => [x.slug, x]));
          } catch {
            rowsBySlug = null;
          }
        }
        for (const slug of new Set([...Object.keys(entries), ...Object.keys(desired[id] ?? {})])) {
          const row = entries[slug];
          const current = rowsBySlug ? rowsBySlug.get(slug) ?? null : null;
          // Planner honors explicit null pending during external-change detection,
          // and derives expected restoration from previous rather than old applied.
          const transition = planAccountConnector(
            current,
            desired[id]?.[slug] ?? null,
            row,
            options.accountResolutions?.[id]?.[slug],
          );
          const status = !rowsBySlug
            ? "unknown"
            : transition.conflict
              ? "failed"
              : samePolicy(current, transition.next)
                ? "verified"
                : "failed";
          add("accountConnectors", `${id}/${slug}`, status);
        }
      },
      { signal },
    );

  // A successful write is not read-back evidence. Features without a reliable
  // public read projection stay explicitly unverified.
  const verifyConnectionStage = async () => {
    const gateway = gatewayModelState(source);
    if (options.syncConnection === false || (gateway.status === "disconnected" && !state.connection)) {
      add("connection", "global", "skipped");
      return;
    }
    if (gateway.status !== "connected") {
      add("connection", "global", "unknown");
      return;
    }
    const data = await read(["connections", "list", "--with-status"]);
    const slug = options.connectionSlug ?? state.connection?.slug ?? DEFAULTS.connectionSlug;
    let connections;
    try {
      connections = list(data, ["connections"]);
    } catch {
      /* Unrecognized connections payload degrades status to unknown. */
    }
    const route = connections?.find((item) => item?.slug === slug);
    const owned = state.connection?.slug === slug ? state.connection : null;
    let status = "unknown";
    if (connections && slug) {
      if (!route) status = "failed";
      else if (typeof owned?.baseUrl === "string" && owned.baseUrl) {
        const expectedModel = typeof sourceModel === "string" ? sourceModel.trim() : "";
        const routeModel = typeof route.defaultModel === "string" ? route.defaultModel.trim() : "";
        const expectedModels = Array.isArray(source?.models)
          ? source.models.map((m) => (typeof m === "string" ? m.trim() : typeof m?.id === "string" ? m.id.trim() : "")).filter(Boolean).sort()
          : source?.models && typeof source.models === "object"
            ? Object.keys(source.models).filter(Boolean).sort()
            : [];
        const modelsOk =
          !expectedModels.length ||
          (Array.isArray(route.models) &&
            JSON.stringify([...route.models].map(String).sort()) === JSON.stringify(expectedModels));
        const url = source.gateway.url.trim();
        const expectedUrl = source.gateway.v1?.trim() || url.replace(/\/+$/, "") + "/v1";
        status =
          routeModel === expectedModel &&
          route.baseUrl === expectedUrl &&
          owned.baseUrl === expectedUrl &&
          modelsOk
            ? "verified"
            : "failed";
      }
    }
    add("connection", "global", status);
  };

  const localPath = async (path) => {
    if (!home) throw Error();
    const info = await lstat(path);
    if (info.isSymbolicLink()) throw Object.assign(Error("symlink"), { code: "ELINK" });
    const resolved = await realpath(path);
    if (!resolved.startsWith(home + sep)) throw Object.assign(Error("outside home"), { code: "EOUTSIDE" });
    return resolved;
  };

  const verifyResourcesStage = async () => {
    let changed = [];
    let sourceReady = false;
    let resourceDesired = null;
    const skillCache = new Map();
    try {
      if (library && rosterReady) {
        resourceDesired = planDesiredResources({
          library,
          options,
          scopes: planResourceScopes(options, bots),
          exported,
          exportReadable: Boolean(exported),
          state,
          env: process.env,
        });
      }
      changed = await contentChanges({
        paths,
        state,
        options,
        bots: rosterReady ? bots : [],
        desired: resourceDesired,
        library,
        skillCache,
        includeInstructions: false,
        signal,
        deadline,
      });
      sourceReady = Boolean(library) && rosterReady;
    } catch (error) {
      if (signal?.aborted) throw error;
      /* Degraded source inspection leaves sourceReady=false and items unknown. */
    }

    const expectedSubagents = new Map();
    if (library && rosterReady && options.syncSubagents) {
      for (const item of library.subagents ?? []) {
        if (
          item.offHere ||
          item.disabled ||
          item.enabled === false ||
          !(item.agents?.includes("ducoro") || options.subagentNames?.includes(item.name))
        ) {
          continue;
        }
        for (const bot of totalTargets(bots, options)) {
          let expected = null;
          try {
            expected = hash(renderSubagent(item));
          } catch {
            /* Invalid subagent definition stays null so row reports unknown. */
          }
          expectedSubagents.set(`${bot.id}/${item.name}`, expected);
        }
      }
    }

    // Missing desired resources must also produce evidence rows, rather than
    // disappearing because no ownership entry was committed yet.
    const resourceKey = (scope, name) => JSON.stringify([scope, name]);
    const resourceEvidence = (scope, name, retained = true) => ({
      resource: { scope, name, retained },
    });
    const normalizeOwned = (kind, entries) =>
      Object.fromEntries(
        Object.entries(entries ?? {}).map(([id, row]) => {
          if (kind === "mcp") {
            return typeof row === "string"
              ? [id, { scope: "global", slug: id, hash: row }]
              : [id, row && typeof row === "object" ? { ...row, scope: row.scope ?? "global", slug: row.slug ?? id } : row];
          }
          if (kind === "skills") {
            return typeof row === "string"
              ? [id, { scope: "global", name: id, sourceName: id, hash: row }]
              : [id, row && typeof row === "object" && !row.scope ? { ...row, scope: "global", name: row.name ?? id, sourceName: row.sourceName ?? id } : row];
          }
          return [id, row];
        }),
      );
    const normalizedOwned = {
      mcp: normalizeOwned("mcp", state.mcp),
      skills: normalizeOwned("skills", state.skills),
    };
    const desiredResources = { skills: new Set(), mcp: new Set() };
    const unownedDesired = { skills: 0, mcp: 0 };
    let scopeReady = false;
    if (resourceDesired) {
      for (const kind of ["skills", "mcp"]) {
        for (const [scope, entries] of resourceDesired[kind]) {
          for (const item of entries.values()) {
            desiredResources[kind].add(resourceKey(scope, item.name));
            const hasOwned = Object.values(normalizedOwned[kind]).some(
              (row) =>
                (row.scope ?? "global") === scope &&
                (row.sourceName ? row.sourceName === item.name : kind === "mcp" && row.slug === item.slug),
            );
            if (!hasOwned) {
              unownedDesired[kind]++;
              add(kind, `${scope}/${item.name}`, "unknown", {
                ...resourceEvidence(scope, item.name),
                missingEvidence: "所选资源尚无经过核实的管理记录。",
              });
            }
          }
        }
      }
      scopeReady = true;
    } else {
      add("resources", "global", "unknown");
    }

    await Promise.all([
      ["mcp", options.syncMcp],
      ["skills", options.syncSkills],
      ["subagents", options.syncSubagents],
    ].map(async ([feature, enabled]) => {
      const records = Object.entries(
        feature === "subagents" ? state.total?.files ?? {} : normalizedOwned[feature] ?? {},
      );
      if (feature === "subagents") {
        for (const id of expectedSubagents.keys()) {
          if (!state.total?.files?.[id]) {
            const [botId, name] = id.split("/");
            records.push([id, { botId, name }]);
          }
        }
      }
      if (!enabled && !records.length) {
        if (!unownedDesired[feature]) add(feature, "global", "skipped");
        return;
      }
      if (!records.length) {
        if (unownedDesired[feature]) return;
        const row = report.features?.[feature];
        add(
          feature,
          "global",
          row?.status === "disabled" || row?.status === "skipped" ? "skipped" : "unknown",
        );
        return;
      }
      await mapLimit(records, 4, async ([id, owned]) => {
        const scope = owned.scope ?? "global";
        const evidence =
          feature === "subagents" || typeof owned.sourceName !== "string"
            ? {}
            : resourceEvidence(scope, owned.sourceName);
        const target = feature === "subagents" ? id : `${scope}/${owned.name ?? owned.slug}`;
        try {
          let digest;
          let expectedHash = owned.hash;
          let managedMatchesOwned = true;
          let permissionEvidence;
          let permissionsVerified;
          if (
            feature !== "subagents" &&
            scopeReady &&
            owned.sourceName &&
            !desiredResources[feature].has(resourceKey(scope, owned.sourceName))
          ) {
            const args =
              feature === "mcp"
                ? mcpCommand(scope, "list")
                : scope === "global"
                  ? ["skill", "list"]
                  : ["agent", "skill", "list", scope];
            const data = await readCachedList(args);
            if (!data) throw Error();
            const listRows = list(
              data,
              feature === "mcp" ? ["servers", "mcp", "items", "data"] : ["skills", "items", "data"],
            );
            const expectedName = owned.name ?? owned.slug;
            const exists = listRows.some((row) =>
              typeof row === "string"
                ? row === expectedName
                : row.name === expectedName || row.slug === (owned.slug ?? owned.name),
            );
            add(
              feature,
              target,
              exists ? "failed" : "verified",
              resourceEvidence(scope, owned.sourceName, false),
            );
            return;
          }
          if (feature === "skills") {
            const args =
              scope === "global"
                ? ["skill", "show", owned.name]
                : ["agent", "skill", "show", scope, owned.name];
            const shown = await read(args);
            const item = shown?.skill ?? shown;
            if (!item?.dirPath || item.name !== owned.name) throw Error();
            const installed = await localPath(item.dirPath);
            if (!owned.dir) throw Error();
            const resolvedDir = await realpath(owned.dir);
            if (!skillCache.has(resolvedDir)) {
              skillCache.set(
                resolvedDir,
                skillVerificationFingerprints(resolvedDir, { signal, deadline }, { managed: true }),
              );
            }
            const expected = await skillCache.get(resolvedDir);
            managedMatchesOwned = expected.full === owned.hash;
            const actual = await skillVerificationFingerprints(
              installed,
              { signal, deadline },
              { managed: false },
            );
            digest = actual.content;
            expectedHash = expected.content;
            permissionsVerified = expected.privateModes === actual.full;
            permissionEvidence = permissionsVerified
              ? "正文与仅所有者可访问的文件权限均一致。"
              : "文件权限与私有导入规则不一致，请检查可执行附属文件。";
          } else if (feature === "subagents") {
            if (
              !/^agt-[A-Za-z0-9-]+$/.test(owned.botId) ||
              !/^[a-z0-9][a-z0-9-]{1,49}$/.test(owned.name)
            ) {
              throw Error();
            }
            const path = join(home ?? "", "agents", owned.botId, "subagents", owned.name + ".md");
            if (!sourceReady) throw Error();
            if (!expectedSubagents.has(id)) {
              if (!home) throw Error();
              try {
                await readFile(await localPath(path));
                add(feature, target, "failed");
              } catch (e) {
                add(feature, target, e.code === "ENOENT" ? "verified" : "unknown");
              }
              return;
            }
            expectedHash = expectedSubagents.get(id);
            if (!expectedHash) throw Error();
            try {
              digest = hash(await readFile(await localPath(path)));
            } catch (e) {
              if (home && e?.code === "ENOENT") {
                add(feature, target, "failed", {
                  ...evidence,
                  nextStep: "请在下一轮会话确认此资源已加载。",
                });
                return;
              }
              throw e;
            }
          } else {
            const shown = await read(mcpCommand(scope, "show", owned.slug));
            const server = shown?.server ?? shown;
            if (!server || server.slug !== owned.slug || JSON.stringify(server).includes("{{credentials.")) {
              throw Error();
            }
            digest = readableMcpHash(shown);
          }
          const sourceChange = changed.find(
            (row) =>
              row.kind === feature &&
              row.scope === (feature === "subagents" ? owned.botId : scope) &&
              row.name === (owned.sourceName ?? owned.name),
          );
          const rowStatus =
            !sourceReady || sourceChange?.action === "unknown"
              ? "unknown"
              : digest === expectedHash && !sourceChange && permissionsVerified !== false && managedMatchesOwned
                ? "verified"
                : "failed";
          add(feature, target, rowStatus, {
            ...evidence,
            evidence: "persisted-content-sha256",
            digest,
            ...(permissionEvidence ? { permissionEvidence, permissionsVerified } : {}),
            nextStep: "请在下一轮会话确认此资源已加载。",
          });
        } catch (error) {
          if (signal?.aborted) throw error;
          add(feature, target, "unknown", {
            ...evidence,
            missingEvidence:
              feature === "mcp"
                ? "需要不含凭据间接引用的完整可读定义。"
                : "需要已核实为本机守护进程目录中的可读技能包或子代理文件。",
          });
        }
      }, { signal });
    }));

    if (resourceDesired && formalOptions) {
      const scope = trial.botId;
      try {
        const formal = planDesiredResources({
          library,
          options: formalOptions,
          scopes: planResourceScopes(formalOptions, bots),
          exported,
          exportReadable: Boolean(exported),
          state,
          env: process.env,
        });
        await Promise.all(["mcp", "skills"].map(async (kind) => {
          const retained = resourceDesired[kind].get(scope);
          const removed = [...(formal[kind].get(scope)?.values() ?? [])].filter(
            (item) =>
              !retained?.has(item.name) &&
              !Object.values(normalizedOwned[kind]).some(
                (row) => row.scope === scope && row.sourceName === item.name,
              ),
          );
          if (!removed.length) return;
          const response = await readCachedList(
            kind === "mcp" ? mcpCommand(scope, "list") : ["agent", "skill", "list", scope],
          );
          let inventory;
          try {
            inventory = list(
              response,
              kind === "mcp" ? ["servers", "mcp", "items", "data"] : ["skills", "items", "data"],
            );
          } catch {
            /* Unreadable inventory keeps trial removal status as unknown. */
          }
          const actual = new Set(
            (inventory ?? []).flatMap((row) =>
              [row?.name, row?.slug, typeof row === "string" ? row : null].filter(Boolean),
            ),
          );
          await mapLimit(
            removed,
            4,
            async (item) => {
              let status = "unknown";
              try {
                if (inventory) {
                  let id = item.slug;
                  if (kind === "skills") {
                    const directory = await findSkillSource(
                      item.name,
                      [paths.skills, paths.librarySkills],
                      { signal, deadline },
                    );
                    if (directory) {
                      const { md } = await readSkillBundle(directory, { signal, deadline });
                      id = skillName(md, item.name);
                    }
                  }
                  const reused = Object.values(normalizedOwned[kind]).some(
                    (row) => row.scope === scope && (row.name ?? row.slug) === id,
                  );
                  if (id && !reused) status = actual.has(id) ? "failed" : "verified";
                }
              } catch (error) {
                if (signal?.aborted) throw error;
                /* Missing source bundle keeps removal verification status unknown. */
              }
              add(kind, `${scope}/${item.name}`, status, {
                ...resourceEvidence(scope, item.name, false),
                ...(status === "unknown"
                  ? { missingEvidence: "缺少确认已撤销所需的 Ducoro 资源列表或原资源标识。" }
                  : {}),
              });
            },
            { signal },
          );
        }));
      } catch (error) {
        if (signal?.aborted) throw error;
        /* Trial scope planning unavailable; skip extra trial rows. */
      }
    }
  };

  await Promise.all([
    verifyModelsStage(),
    verifyInstructionsStage(),
    verifyAccountsStage(),
    verifyConnectionStage(),
    verifyResourcesStage(),
  ]);

  return {
    startedAt: new Date(start).toISOString(),
    updatedAt: new Date().toISOString(),
    runtimeLoaded: "unknown",
    completion: rows.some((row) => ["unknown", "failed"].includes(row.status))
      ? "partial"
      : "completed",
    rows,
  };
}
