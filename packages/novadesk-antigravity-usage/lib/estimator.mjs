// Ported from cassianpan/antigravity-usage-monitor QuotaEstimator.swift
// Hybrid full-capacity weekly quota estimator:
// 1. Monotonic active-cycle sampling + mid-cycle reset detection
// 2. Theil-Sen median slope (Δcost / Δu) resistant to cross-device/web usage offsets
// 3. Cross-cycle Empirical Bayes shrinkage (w = u / (u + u0)) with multi-point regime-shift bypass

import fs from "node:fs";
import path from "node:path";
import { defaultDataDir } from "./quota.mjs";

const MAX_SAMPLES = 40;
const SAMPLE_MIN_STEP = 0.002;
const MID_CYCLE_BOUNCE_DELTA = 0.005;
const RESET_SHIFT_SECONDS = 120;
const SHIFT_HIGH_RATIO = 1.45;
const SHIFT_LOW_RATIO = 0.68;

const COLD_MIN_USED = 0.02;
const COLD_MIN_REQS = 5;
const SOLO_MIN_USED = 0.05;
const WARM_MIN_USED = 0.01;
const PRIOR_SHRINK_U0 = 0.025;
const SLOPE_MIN_SPAN = 0.02;
const SLOPE_MIN_PAIR_DU = 0.004;
const SHIFT_MIN_USED = 0.03;
const SHIFT_MIN_REQS = 8;
const PRIOR_UPDATE_MIN_USED = 0.08;
const PRIOR_UPDATE_MIN_REQS = 10;

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid];
  return (sorted[mid - 1] + sorted[mid]) * 0.5;
}

export function thinSamples(samples, limit) {
  if (samples.length <= limit || limit < 2) return samples;
  const out = [samples[0]];
  const inner = limit - 2;
  const lastIdx = samples.length - 1;
  for (let i = 1; i <= inner; i += 1) {
    const idx = Math.round((i * lastIdx) / (inner + 1));
    const item = samples[idx];
    const prev = out[out.length - 1];
    if (item.u !== prev.u || item.costUSD !== prev.costUSD) {
      out.push(item);
    }
  }
  const last = samples[lastIdx];
  const prev = out[out.length - 1];
  if (last.u !== prev.u || last.costUSD !== prev.costUSD) {
    out.push(last);
  }
  return out;
}

export function computeTheilSenSlope(
  samples,
  livePoint,
  valueFn,
  { minSpan = SLOPE_MIN_SPAN, minPairDu = SLOPE_MIN_PAIR_DU } = {},
) {
  const pts = samples.filter(
    (s) => Number.isFinite(s.u) && s.u > 0 && Number.isFinite(valueFn(s)) && valueFn(s) > 0,
  );
  if (livePoint && Number.isFinite(livePoint.u) && livePoint.u > 0) {
    const lv = valueFn(livePoint);
    if (Number.isFinite(lv) && lv > 0) {
      const last = pts[pts.length - 1];
      if (!last || livePoint.u > last.u + 1e-6) {
        pts.push(livePoint);
      }
    }
  }
  if (pts.length < 3) return null;
  const spanU = pts[pts.length - 1].u - pts[0].u;
  if (spanU < minSpan) return null;

  const effectiveMinDu = Math.max(1e-9, minPairDu);
  const slopes = [];
  for (let i = 0; i < pts.length; i += 1) {
    for (let j = i + 1; j < pts.length; j += 1) {
      const du = pts[j].u - pts[i].u;
      const dv = valueFn(pts[j]) - valueFn(pts[i]);
      if (du > 0 && du >= effectiveMinDu && dv > 0) {
        const slope = dv / du;
        if (Number.isFinite(slope)) slopes.push(slope);
      }
    }
  }
  if (slopes.length < 2) return null;
  return median(slopes);
}

export function createQuotaEstimator({
  filePath = path.join(defaultDataDir(), "quota-calibration-v1.json"),
} = {}) {
  let windows = {};
  let loaded = false;
  let readOnlyFuture = false;

  function loadIfNeeded() {
    if (loaded) return !readOnlyFuture;
    if (!filePath) {
      loaded = true;
      return false;
    }
    try {
      const stat = fs.lstatSync(filePath);
      if (stat.isSymbolicLink()) return false;
      const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
      if (parsed && parsed.version === 1 && parsed.windows && typeof parsed.windows === "object") {
        windows = parsed.windows;
        loaded = true;
        return true;
      }
      if (parsed && typeof parsed.version === "number" && parsed.version > 1) {
        readOnlyFuture = true;
        loaded = true;
        return false;
      }
    } catch (err) {
      if (err && err.code === "ENOENT") {
        loaded = true;
        return true;
      }
      return false;
    }
    loaded = true;
    return true;
  }

  function save() {
    if (!filePath) return;
    try {
      fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
      const tmp = `${filePath}.tmp.${process.pid}.${Date.now()}`;
      fs.writeFileSync(tmp, JSON.stringify({ version: 1, windows }, null, 2), { mode: 0o600 });
      fs.renameSync(tmp, filePath);
    } catch {
      // Non-fatal
    }
  }

  function observeAndEstimateWeekly({
    accountKey = "default",
    resetTimeMs = null,
    usedFraction = 0,
    spentCostUSD = 0,
    spentTokens = 0,
    requestCount = 0,
    recordObservation = true,
  }) {
    const canPersist = loadIfNeeded();
    const normAcc = String(accountKey || "default").trim().toLowerCase() || "default";
    const key = `${normAcc}|weekly`;
    const resetEpoch = resetTimeMs ? resetTimeMs / 1000 : 0;

    let dirty = false;
    let state = windows[key] ?? {
      resetEpoch,
      samples: [],
      priorCostUSD: null,
      priorTokens: null,
      lastUsed: 0,
      lastRequests: 0,
      lastCostUSD: 0,
      lastTokens: 0,
    };

    // Out-of-order older cycle
    if (resetEpoch > 0 && state.resetEpoch > 0 && resetEpoch < state.resetEpoch - RESET_SHIFT_SECONDS) {
      if (state.priorCostUSD > 0) {
        return {
          fullCostUSD: state.priorCostUSD,
          fullTokens: state.priorTokens ?? 0,
          isBlendedWithPrior: false,
          usedPriorOnly: true,
          sampleCount: state.samples.length,
        };
      }
      return null;
    }

    // Forward cycle rollover -> update Empirical Bayes prior
    if (
      recordObservation &&
      resetEpoch > 0 &&
      state.resetEpoch > 0 &&
      resetEpoch > state.resetEpoch + RESET_SHIFT_SECONDS
    ) {
      if (
        state.lastUsed >= PRIOR_UPDATE_MIN_USED &&
        state.lastRequests >= PRIOR_UPDATE_MIN_REQS &&
        state.lastCostUSD > 0
      ) {
        const prevSlope = computeTheilSenSlope(state.samples, null, (s) => s.costUSD);
        const prevCostEst = prevSlope ?? state.lastCostUSD / state.lastUsed;
        const prevTokSlope = computeTheilSenSlope(state.samples, null, (s) => s.tokens);
        const prevTokEst = prevTokSlope ?? state.lastTokens / state.lastUsed;
        if (Number.isFinite(prevCostEst) && prevCostEst > 0) {
          state.priorCostUSD =
            state.priorCostUSD > 0 ? 0.5 * state.priorCostUSD + 0.5 * prevCostEst : prevCostEst;
          if (Number.isFinite(prevTokEst) && prevTokEst > 0) {
            state.priorTokens =
              state.priorTokens > 0
                ? Math.round(0.5 * state.priorTokens + 0.5 * prevTokEst)
                : Math.round(prevTokEst);
          }
        }
      }
      state.resetEpoch = resetEpoch;
      state.samples = [];
      state.lastUsed = 0;
      state.lastRequests = 0;
      state.lastCostUSD = 0;
      state.lastTokens = 0;
      dirty = true;
    } else if (recordObservation && resetEpoch > 0 && state.resetEpoch === 0) {
      state.resetEpoch = resetEpoch;
      dirty = true;
    }

    let liveSample = null;
    let didMidCycleBounce = false;
    if (
      Number.isFinite(usedFraction) &&
      usedFraction > 0 &&
      usedFraction <= 1 &&
      Number.isFinite(spentCostUSD) &&
      spentCostUSD > 0
    ) {
      liveSample = {
        u: usedFraction,
        costUSD: spentCostUSD,
        tokens: Math.max(0, Math.round(spentTokens)),
        requests: Math.max(0, Math.round(requestCount)),
      };

      if (recordObservation) {
        const last = state.samples[state.samples.length - 1];
        if (last && liveSample.u < last.u - MID_CYCLE_BOUNCE_DELTA) {
          state.samples = [liveSample];
          didMidCycleBounce = true;
          dirty = true;
        } else if (
          !last ||
          (liveSample.u >= last.u + SAMPLE_MIN_STEP && liveSample.costUSD >= last.costUSD)
        ) {
          state.samples.push(liveSample);
          if (state.samples.length > MAX_SAMPLES) {
            state.samples = thinSamples(state.samples, MAX_SAMPLES);
          }
          dirty = true;
        }

        if (
          liveSample.u !== state.lastUsed ||
          liveSample.requests !== state.lastRequests ||
          Math.abs(liveSample.costUSD - state.lastCostUSD) > 0.01
        ) {
          state.lastUsed = liveSample.u;
          state.lastRequests = liveSample.requests;
          state.lastCostUSD = liveSample.costUSD;
          state.lastTokens = liveSample.tokens;
          dirty = true;
        }
      }
    }

    windows[key] = state;
    if (dirty && canPersist && !readOnlyFuture) {
      save();
    }

    let slopeCost = null;
    let activeCostEst = null;
    let activeTokEst = null;
    if (liveSample) {
      slopeCost = computeTheilSenSlope(
        state.samples,
        recordObservation ? liveSample : null,
        (s) => s.costUSD,
      );
      const ratioCost = liveSample.costUSD / liveSample.u;
      activeCostEst = slopeCost ?? (didMidCycleBounce ? null : ratioCost);

      const slopeTok = computeTheilSenSlope(
        state.samples,
        recordObservation ? liveSample : null,
        (s) => s.tokens,
      );
      activeTokEst = slopeTok ?? (didMidCycleBounce ? null : liveSample.tokens / liveSample.u);
    }

    // Case 1: Warm-start with prior
    if (state.priorCostUSD > 0) {
      if (!liveSample || activeCostEst == null || liveSample.u < WARM_MIN_USED) {
        return {
          fullCostUSD: state.priorCostUSD,
          fullTokens: state.priorTokens ?? 0,
          isBlendedWithPrior: false,
          usedPriorOnly: true,
          sampleCount: state.samples.length,
        };
      }

      if (slopeCost != null) {
        const ratio = slopeCost / state.priorCostUSD;
        const isRegimeShift =
          liveSample.u >= SHIFT_MIN_USED &&
          liveSample.requests >= SHIFT_MIN_REQS &&
          (ratio > SHIFT_HIGH_RATIO || ratio < SHIFT_LOW_RATIO);
        if (isRegimeShift) {
          return {
            fullCostUSD: Math.max(slopeCost, liveSample.costUSD),
            fullTokens: Math.max(Math.round(activeTokEst ?? state.priorTokens ?? 0), liveSample.tokens),
            isBlendedWithPrior: false,
            usedPriorOnly: false,
            sampleCount: state.samples.length,
          };
        }
      } else if (activeCostEst / state.priorCostUSD < SHIFT_LOW_RATIO) {
        return {
          fullCostUSD: Math.max(state.priorCostUSD, liveSample.costUSD),
          fullTokens: Math.max(state.priorTokens ?? 0, liveSample.tokens),
          isBlendedWithPrior: true,
          usedPriorOnly: false,
          sampleCount: state.samples.length,
        };
      }

      const rawW = liveSample.u / (liveSample.u + PRIOR_SHRINK_U0);
      const w = slopeCost != null ? rawW : Math.min(rawW, 0.35);
      const blendedCost = w * activeCostEst + (1 - w) * state.priorCostUSD;
      const priorTok = state.priorTokens ?? 0;
      const blendedTok =
        priorTok > 0 && activeTokEst != null
          ? w * activeTokEst + (1 - w) * priorTok
          : (activeTokEst ?? priorTok);

      return {
        fullCostUSD: Math.max(blendedCost, liveSample.costUSD),
        fullTokens: Math.max(Math.round(blendedTok), liveSample.tokens),
        isBlendedWithPrior: true,
        usedPriorOnly: false,
        sampleCount: state.samples.length,
      };
    }

    // Case 2: Cold-start
    if (liveSample && activeCostEst != null) {
      const qualifies =
        (liveSample.u >= COLD_MIN_USED && liveSample.requests >= COLD_MIN_REQS) ||
        liveSample.u >= SOLO_MIN_USED;
      if (qualifies) {
        return {
          fullCostUSD: Math.max(activeCostEst, liveSample.costUSD),
          fullTokens: Math.max(Math.round(activeTokEst ?? 0), liveSample.tokens),
          isBlendedWithPrior: false,
          usedPriorOnly: false,
          sampleCount: state.samples.length,
        };
      }
    }

    return null;
  }

  return { observeAndEstimateWeekly };
}
