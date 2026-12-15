import { randomUUID } from "node:crypto";
import { runDetection } from "./detect.mjs";
import { DEFAULT_GATEWAY_URL } from "./novadesk.mjs";
import { resolveTargetApiKey } from "./secrets.mjs";

export const VALID_INTERVAL_HOURS = [6, 12, 24];
const DEFAULT_TICK_MS = 60_000;

function sleep(ms, signal) {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    function onAbort() {
      clearTimeout(timer);
      resolve();
    }
    if (signal) {
      if (signal.aborted) {
        clearTimeout(timer);
        resolve();
      } else {
        signal.addEventListener("abort", onAbort, { once: true });
      }
    }
  });
}

export function createScheduler({
  store,
  jobs,
  runDetectionImpl = runDetection,
  getGatewayUrl = () => DEFAULT_GATEWAY_URL,
  tickMs = DEFAULT_TICK_MS,
  jitterRangeMs = [2000, 5000],
  nowFn = () => Date.now(),
}) {
  let timer = null;
  let started = false;

  function randomJitter() {
    const [minMs, maxMs] = jitterRangeMs;
    if (maxMs <= minMs) return Math.max(0, minMs);
    return minMs + Math.floor(Math.random() * (maxMs - minMs + 1));
  }

  function dueTargets(nowMs = nowFn()) {
    const state = store.getState();
    if (!state.schedulerEnabled) return [];
    const targets = store.listTargets().filter((t) => t.enabled);
    const due = [];
    for (const t of targets) {
      const hours = Number(t.intervalHours || state.defaultIntervalHours || 12);
      if (!Number.isFinite(hours) || hours < 6) continue;
      const lastIso = state.lastRuns?.[t.id]?.lastRunAt;
      const lastMs = lastIso ? Date.parse(lastIso) : 0;
      if (!lastMs || nowMs - lastMs >= hours * 3600_000) {
        due.push(t);
      }
    }
    return due;
  }

  async function runBatch(targetList, trigger = "scheduled") {
    if (!Array.isArray(targetList) || targetList.length === 0) {
      return { started: false, reason: "no_targets" };
    }
    if (jobs.isAutoRunning()) {
      return { started: false, reason: "already_running" };
    }

    const ctrl = new AbortController();
    const batchId = randomUUID();
    const state = store.getState();
    const minProbability = state.minProbability ?? 0.5;

    const batchState = {
      id: batchId,
      source: "auto",
      trigger,
      status: "running",
      startedAt: new Date(nowFn()).toISOString(),
      finishedAt: null,
      total: targetList.length,
      completed: 0,
      currentIndex: 0,
      currentTarget: null,
      items: targetList.map((t) => ({
        targetId: t.id,
        alias: t.alias,
        model: t.claimedDisplayName || t.model,
        providerName: t.providerName || "",
        status: "queued",
        verdictCode: null,
        prediction: null,
        probability: null,
        error: null,
      })),
    };
    jobs.setAutoJobState(structuredClone(batchState), ctrl);

    for (let i = 0; i < targetList.length; i++) {
      if (ctrl.signal.aborted) {
        for (let j = i; j < batchState.items.length; j++) {
          if (batchState.items[j].status === "queued") {
            batchState.items[j].status = "cancelled";
          }
        }
        break;
      }

      if (i > 0) {
        await sleep(randomJitter(), ctrl.signal);
        if (ctrl.signal.aborted) {
          for (let j = i; j < batchState.items.length; j++) {
            if (batchState.items[j].status === "queued") {
              batchState.items[j].status = "cancelled";
            }
          }
          break;
        }
      }

      const target = targetList[i];
      batchState.currentIndex = i;
      batchState.currentTarget = {
        targetId: target.id,
        alias: target.alias,
        model: target.claimedDisplayName || target.model,
        samples: Array.from({ length: 3 }, (_, idx) => ({
          index: idx,
          state: "queued",
          count: 0,
          expected_count: 0,
        })),
      };
      batchState.items[i].status = "running";
      jobs.setAutoJobState(structuredClone(batchState));

      const runTimeIso = new Date(nowFn()).toISOString();
      const sourceMode =
        target.sourceMode === "novadesk" || target.auth?.type === "novadesk" ? "novadesk" : "external";
      try {
        const apiKey = resolveTargetApiKey(target);
        const latestState = store.getState();
        const res = await runDetectionImpl(
          {
            sourceMode,
            providerId: target.providerId || "",
            providerName: target.providerName || "",
            novadeskModelId: target.novadeskModelId || "",
            claimedDisplayName: target.claimedDisplayName || "",
            baseUrl: target.baseUrl,
            apiKey,
            model: sourceMode === "novadesk" ? target.novadeskModelId || target.model : target.model,
            claimedModel: target.model,
            api: target.api || "chat_completions",
            effort: target.effort || undefined,
            count: 3,
            parallel: 3,
            stream: true,
            timeout: 120,
          },
          {
            signal: ctrl.signal,
            minProbability,
            offlineBankDir: latestState.offlineBankDir || "",
            checkBankBeforeDetect: latestState.checkBankBeforeDetect !== false,
            gatewayUrl: getGatewayUrl(),
            onSample: (idx, sample) => {
              if (batchState.currentTarget?.targetId === target.id) {
                batchState.currentTarget.samples[idx] = sample;
                jobs.broadcast("sample", {
                  jobId: batchId,
                  source: "auto",
                  targetId: target.id,
                  index: idx,
                  sample,
                });
              }
            },
          },
        );

        const cancelled = ctrl.signal.aborted && !res.analysis;
        if (!cancelled) {
          const saved = store.appendResult({
            source: "auto",
            sourceMode: res.sourceMode,
            providerId: res.providerId,
            providerName: res.providerName,
            novadeskModelId: res.novadeskModelId,
            targetId: target.id,
            targetAlias: target.alias,
            baseUrl: res.baseUrl,
            claimedModel: res.claimedModel,
            claimedDisplayName: res.claimedDisplayName,
            api: res.api,
            effort: res.effort,
            durationMs: res.durationMs,
            builtAt: res.builtAt,
            bankSource: res.bankSource,
            verdict: res.verdict,
            analysis: res.analysis,
            samples: res.samples,
            error: res.error,
          });
          jobs.recordAnomalyIfNeeded?.(saved);
          store.recordTargetRun(target.id, {
            lastRunAt: runTimeIso,
            lastStatus: res.error && !res.analysis ? "error" : "done",
            lastVerdict: res.verdict?.code ?? null,
            lastPrediction: res.analysis?.prediction_name ?? res.analysis?.prediction ?? null,
            lastProbability: res.analysis?.probability ?? null,
            lastError: res.error ?? null,
          });
          batchState.items[i] = {
            ...batchState.items[i],
            status: res.error && !res.analysis ? "error" : "done",
            verdictCode: res.verdict?.code ?? null,
            prediction: res.analysis?.prediction_name ?? res.analysis?.prediction ?? null,
            probability: res.analysis?.probability ?? null,
            error: res.error ?? null,
          };
        } else {
          batchState.items[i].status = "cancelled";
        }
      } catch (err) {
        const msg = err?.message || String(err);
        const cancelled = ctrl.signal.aborted;
        batchState.items[i] = {
          ...batchState.items[i],
          status: cancelled ? "cancelled" : "error",
          error: msg,
        };
        if (!cancelled) {
          store.appendResult({
            source: "auto",
            sourceMode,
            providerId: target.providerId || "",
            providerName: target.providerName || "",
            novadeskModelId: target.novadeskModelId || "",
            targetId: target.id,
            targetAlias: target.alias,
            baseUrl: target.baseUrl,
            claimedModel: target.model,
            api: target.api || "chat_completions",
            effort: target.effort || "",
            durationMs: 0,
            verdict: { code: "error", severity: "error", reason: "execution_error" },
            analysis: null,
            samples: [],
            error: msg,
          });
          store.recordTargetRun(target.id, {
            lastRunAt: runTimeIso,
            lastStatus: "error",
            lastVerdict: "error",
            lastError: msg,
          });
        }
      }

      batchState.completed = i + 1;
      jobs.setAutoJobState(structuredClone(batchState));
    }

    batchState.currentTarget = null;
    batchState.status = ctrl.signal.aborted ? "cancelled" : "done";
    batchState.finishedAt = new Date(nowFn()).toISOString();
    jobs.setAutoJobState(structuredClone(batchState), null);
    return { started: true, batchId };
  }

  function tick() {
    if (jobs.isAutoRunning()) return;
    const due = dueTargets();
    if (due.length === 0) return;
    runBatch(due, "scheduled").catch((err) => {
      console.error(`[novadesk-fingerprint] scheduled check failed: ${err?.message || err}`);
    });
  }

  function runAllNow(onlyTargetId = "") {
    const all = store.listTargets();
    const list = onlyTargetId
      ? all.filter((t) => t.id === onlyTargetId)
      : all.filter((t) => t.enabled);
    if (list.length === 0) {
      return { started: false, reason: "no_enabled_targets" };
    }
    if (jobs.isAutoRunning()) {
      return { started: false, reason: "already_running" };
    }
    runBatch(list, onlyTargetId ? "manual_target" : "manual_all").catch((err) => {
      console.error(`[novadesk-fingerprint] manual batch failed: ${err?.message || err}`);
    });
    return { started: true, count: list.length };
  }

  function start() {
    if (started) return;
    started = true;
    timer = setInterval(tick, tickMs);
    timer.unref?.();
  }

  function stop() {
    started = false;
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
    jobs.cancelAutoJob();
  }

  return {
    start,
    stop,
    tick,
    dueTargets,
    runAllNow,
    runBatch,
  };
}
