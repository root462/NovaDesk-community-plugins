import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { inspectBots } from "./bot-inspection.mjs";
import { projectOptions, revision } from "./control-center.mjs";
import { writeFileAtomic } from "./fs-atomic.mjs";
import { policyRows, toolRows } from "./inventory-shapes.mjs";
import { validateLibrary } from "./library-schema.mjs";
import { validateOptions } from "./options.mjs";
import { apiFailure, publicError, readJsonBody } from "./page-http.mjs";
import * as Plans from "./plan-rules.mjs";
import { readManagedState } from "./state-store.mjs";
import { acquireSyncLock } from "./sync-lock.mjs";
import { buildSyncPreview, detectCapabilities } from "./sync-preview.mjs";
import { isPlainObject } from "./utils.mjs";

const { localizeReport } = globalThis.DucoroI18n;
const safeResolve = (value) => (validateOptions(value).length ? value : Plans.resolve(value));
const INVENTORY_SNAPSHOT_TTL_MS = 15_000;
const MAX_INVENTORY_SNAPSHOTS = 8;
const isValidReview = (value) =>
  isPlainObject(value) && typeof value.at === "string" && value.at.length > 0;
const CATALOG_PUBLIC_MESSAGES = new Set([
  "无法同步 Ducoro 模型目录，请确认 Ducoro 后台已启动并更新后重试。现有能力参考已保留。",
  "Ducoro 模型目录暂不可用，请启动 Ducoro 后重试。",
]);

const waitWithSignal = (promise, signal) => {
  if (!signal) return promise;
  if (signal.aborted) {
    return Promise.reject(signal.reason ?? Object.assign(Error("Aborted"), { name: "AbortError" }));
  }
  return new Promise((resolve, reject) => {
    const onAbort = () =>
      reject(signal.reason ?? Object.assign(Error("Aborted"), { name: "AbortError" }));
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      },
    );
  });
};

export function createInventoryRoutes({
  options,
  paths,
  stateDir,
  run,
  trigger,
  getReport,
  getModelCatalog,
  getLastVerification,
  inventory,
}) {
  const inventorySnapshots = new Map();
  let resumePreview = null;
  let capabilityFlight = null;
  let capabilityCache = null;
  let capabilityTime = 0;

  const pruneInventorySnapshots = (now = Date.now(), { enforceMax = false } = {}) => {
    for (const [key, entry] of inventorySnapshots) {
      if (now - entry.at >= INVENTORY_SNAPSHOT_TTL_MS) {
        inventorySnapshots.delete(key);
      }
    }
    if (enforceMax) {
      while (inventorySnapshots.size >= MAX_INVENTORY_SNAPSHOTS) {
        const oldestKey = inventorySnapshots.keys().next().value;
        if (oldestKey === undefined) break;
        inventorySnapshots.delete(oldestKey);
      }
    }
  };

  const call = async (args, signal) => {
    const result = await run(args, { timeoutMs: 20000, signal });
    if (!result.ok) {
      throw publicError(
        503,
        "SERVICE_UNAVAILABLE",
        "Ducoro 暂不可用，或不支持此操作。请检查后台及账户状态。",
      );
    }
    return result.json;
  };

  const getCapabilities = async (signal) => {
    const ttlMs =
      capabilityCache && Object.values(capabilityCache).some((v) => v === "unknown")
        ? 30_000
        : 10 * 60_000;
    if (!capabilityCache || Date.now() - capabilityTime > ttlMs) {
      capabilityFlight ??= detectCapabilities(run)
        .then((caps) => {
          capabilityCache = caps;
          capabilityTime = Date.now();
          return caps;
        })
        .finally(() => {
          capabilityFlight = null;
        });
      return waitWithSignal(capabilityFlight, signal);
    }
    return capabilityCache;
  };

  return async ({ req, path, url, language, signal, reply }) => {
    if (req.method === "GET" && path === "api/state-status") {
      let loaded;
      try {
        loaded = await readManagedState(join(stateDir, "state.json"));
      } catch (error) {
        loaded = { status: error.code ?? "unreadable" };
      }
      let review = null;
      let corrupt = false;
      try {
        const parsed = JSON.parse(await readFile(join(stateDir, "restore-review.json"), "utf8"));
        if (!isValidReview(parsed)) corrupt = true;
        else review = parsed;
      } catch (error) {
        if (error instanceof SyntaxError) corrupt = true;
        else if (error.code !== "ENOENT") throw error;
      }
      reply(200, {
        pending: Boolean(review) || corrupt,
        corrupt,
        readable: loaded.status === "ready",
        status: loaded.status,
        at: review?.at ?? null,
      });
      return true;
    }

    if (req.method === "POST" && path === "api/resume-reviewed") {
      const value = await readJsonBody(req, 4096);
      const release = await acquireSyncLock(stateDir);
      if (!release) {
        reply(409, { error: "正在同步，请稍后重试。" });
        return true;
      }
      try {
        let review;
        try {
          const parsed = JSON.parse(
            await readFile(join(stateDir, "restore-review.json"), "utf8"),
          );
          if (!isValidReview(parsed)) {
            reply(409, {
              error: "管理记录已损坏或版本不兼容，请保留原文件并恢复有效备份。",
              errorCode: "STATE_CORRUPT",
            });
            return true;
          }
          review = parsed;
        } catch (error) {
          if (error.code === "ENOENT") {
            resumePreview = null;
            reply(409, { error: "记录或配置已变化，请重新预览影响。" });
            return true;
          }
          if (error instanceof SyntaxError) {
            reply(409, {
              error: "管理记录已损坏或版本不兼容，请保留原文件并恢复有效备份。",
              errorCode: "STATE_CORRUPT",
            });
            return true;
          }
          throw error;
        }
        const state = (await readManagedState(join(stateDir, "state.json"))).state;
        if (
          !resumePreview ||
          value.token !== resumePreview.token ||
          Date.now() - resumePreview.at > 120000 ||
          resumePreview.options !== revision(projectOptions(options)) ||
          resumePreview.state !== revision(state) ||
          review.at !== resumePreview.reviewAt
        ) {
          reply(409, { error: "记录或配置已变化，请重新预览影响。" });
          return true;
        }
        await writeFileAtomic(
          join(stateDir, "restore-review.json"),
          JSON.stringify({ ...review, approved: true }),
          { mode: 0o600 },
        );
        resumePreview = null;
      } finally {
        await release();
      }
      trigger("page-resume-reviewed", 0);
      reply(200, { queued: true });
      return true;
    }

    if (req.method === "GET" && path === "api/inventory") {
      const [data, capabilities] = await Promise.all([
        inventory({ options, paths, run, language, signal }),
        getCapabilities(signal),
      ]);
      const now = Date.now();
      pruneInventorySnapshots(now, { enforceMax: true });
      const inventoryToken = randomBytes(16).toString("hex");
      inventorySnapshots.set(inventoryToken, {
        token: inventoryToken,
        data: structuredClone(data),
        language,
        slug: options.connectionSlug,
        at: now,
      });
      reply(200, { ...data, capabilities, inventoryToken });
      return true;
    }

    if (path === "api/bot-inspection" && req.method === "GET") {
      const [data, loaded, report, library] = await Promise.all([
        inventory({
          options,
          paths,
          run,
          language,
          signal,
          includeCatalog: false,
          includeConnections: false,
          includeLibrary: false,
        }),
        readManagedState(join(stateDir, "state.json")),
        getReport(),
        readFile(paths.library, { encoding: "utf8", signal })
          .then((raw) => validateLibrary(JSON.parse(raw)))
          .catch((error) => {
            if (signal?.aborted) throw error;
            return null;
          }),
      ]);
      if (!data.bots) {
        reply(503, { error: "暂时无法读取 Bot 列表，请刷新后重试。" });
        return true;
      }
      const lastVerification = getLastVerification();
      const evidence =
        !report?.syncing &&
        Date.parse(lastVerification?.startedAt) >= (Date.parse(report?.lastSyncedAt) || 0)
          ? lastVerification
          : null;
      reply(
        200,
        await inspectBots({
          options,
          data,
          paths,
          state: loaded.state,
          verification: evidence,
          library,
          signal,
        }),
      );
      return true;
    }

    if (req.method === "GET" && path === "api/report") {
      reply(200, localizeReport(await getReport(), language));
      return true;
    }

    if (path === "api/model-catalog" && ["GET", "POST"].includes(req.method)) {
      try {
        const force = req.method === "POST";
        const catalog = await getModelCatalog(force);
        if (force) trigger("page-model-catalog", 0);
        reply(200, catalog);
      } catch (error) {
        if (error?.httpStatus) {
          const failure = apiFailure(error);
          reply(failure.status, failure.body);
          return true;
        }
        if (CATALOG_PUBLIC_MESSAGES.has(error?.message)) {
          reply(503, { error: error.message });
          return true;
        }
        const fallback =
          req.method === "POST"
            ? "无法同步 Ducoro 模型目录，请确认 Ducoro 后台已启动并更新后重试。现有能力参考已保留。"
            : "Ducoro 模型目录暂不可用，请启动 Ducoro 后重试。";
        reply(503, { error: fallback, errorCode: "SERVICE_UNAVAILABLE" });
      }
      return true;
    }

    if (req.method === "GET" && path === "api/tools") {
      const slug = url.searchParams.get("slug");
      if (typeof slug !== "string" || !/^[a-zA-Z0-9_-]+$/.test(slug)) {
        reply(400, { error: "连接器标识无效" });
        return true;
      }
      reply(200, toolRows(await call(["mcp", "catalog", "tools", slug], signal)));
      return true;
    }

    if (req.method === "GET" && path === "api/equipment") {
      const id = url.searchParams.get("id");
      if (typeof id !== "string" || !/^agt-[A-Za-z0-9-]+$/.test(id)) {
        reply(400, { error: "Bot 标识无效" });
        return true;
      }
      reply(200, policyRows(await call(["agent", "connector", "list", id], signal)));
      return true;
    }

    if (req.method === "POST" && ["api/validate", "api/preview"].includes(path)) {
      const value = await readJsonBody(req);
      const requested = { ...options, ...value };
      if (validateOptions(requested).length) {
        reply(400, { error: "设置格式无效，请检查分配和工具权限。" });
        return true;
      }
      if (
        options.planTrial &&
        requested.planTrial &&
        revision(requested.botPlansCatalog?.[options.planTrial.planId]) !==
          revision(options.botPlansCatalog?.[options.planTrial.planId])
      ) {
        reply(409, { error: "请先推广或结束此方案的试用，再编辑方案。" });
        return true;
      }
      if (path === "api/validate") {
        reply(200, { valid: true });
        return true;
      }

      const next = Plans.resolve(requested);
      const deadline = Date.now() + 40000;
      const previewSignal = AbortSignal.any([signal, AbortSignal.timeout(40000)]);
      const now = Date.now();
      pruneInventorySnapshots(now);
      const snapshotToken = req.headers["x-ducoro-inventory"];
      const snapshot =
        typeof snapshotToken === "string" ? inventorySnapshots.get(snapshotToken) : null;
      const canUseSnapshot =
        snapshot &&
        now - snapshot.at < INVENTORY_SNAPSHOT_TTL_MS &&
        snapshot.language === language &&
        snapshot.slug === next.connectionSlug;
      let data;
      let capabilities;
      try {
        [data, capabilities] = await Promise.all([
          canUseSnapshot
            ? Promise.resolve(structuredClone(snapshot.data))
            : inventory({ options: next, paths, run, language, signal: previewSignal }),
          getCapabilities(previewSignal),
        ]);
      } catch (error) {
        if (previewSignal.aborted) {
          reply(503, { error: "预览读取超时，请稍后重试。" });
          return true;
        }
        throw error;
      }
      if (previewSignal.aborted) {
        reply(503, { error: "预览读取超时，请稍后重试。" });
        return true;
      }
      let reviewBefore;
      try {
        reviewBefore = await readFile(join(stateDir, "restore-review.json"), "utf8");
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
      }
      const loadedState = await readManagedState(join(stateDir, "state.json")).catch(() => null);
      const stateBefore = revision(loadedState?.state ?? null);
      const result = await buildSyncPreview({
        options: next,
        currentOptions: safeResolve(options),
        sourceOptions: requested,
        currentSourceOptions: options,
        data,
        stateDir,
        paths,
        run,
        capabilities,
        loadedState,
        language,
        signal: previewSignal,
        budgetMs: Math.max(1, Math.min(25000, deadline - Date.now() - 500)),
      });
      // Review grants apply only to a successful preview of saved settings.
      if (
        !result.blocked &&
        revision(projectOptions(requested)) === revision(projectOptions(options))
      ) {
        try {
          const reviewRaw = await readFile(join(stateDir, "restore-review.json"), "utf8");
          let review;
          try {
            review = JSON.parse(reviewRaw);
          } catch (error) {
            if (error instanceof SyntaxError) {
              reply(409, {
                error: "管理记录已损坏或版本不兼容，请保留原文件并恢复有效备份。",
                errorCode: "STATE_CORRUPT",
              });
              return true;
            }
            throw error;
          }
          if (!isValidReview(review)) {
            reply(409, {
              error: "管理记录已损坏或版本不兼容，请保留原文件并恢复有效备份。",
              errorCode: "STATE_CORRUPT",
            });
            return true;
          }
          if (reviewBefore !== reviewRaw) {
            reply(409, { error: "管理记录已变化，请重新预览。" });
            return true;
          }
          const state = (await readManagedState(join(stateDir, "state.json"))).state;
          if (stateBefore !== revision(state)) {
            reply(409, { error: "管理记录已变化，请重新预览。" });
            return true;
          }
          resumePreview = {
            token: randomBytes(24).toString("hex"),
            at: Date.now(),
            reviewAt: review.at,
            state: revision(state),
            options: revision(projectOptions(options)),
          };
          result.resumeToken = resumePreview.token;
        } catch (error) {
          if (error.code === "ENOENT") {
            resumePreview = null;
          } else {
            throw error;
          }
        }
      }
      reply(200, result);
      return true;
    }

    return false;
  };
}
