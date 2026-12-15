const REASON_PRIORITY = {
  "page-retry": 5,
  interval: 4,
  startup: 3,
  "page-retry-failed": 3,
  "watch-fallback": 2,
}
const reasonRank = (r) => {
  if (!r) return 0
  if (Object.hasOwn(REASON_PRIORITY, r)) return REASON_PRIORITY[r]
  if (r.startsWith("page-operation:")) return 3
  return 1
}
const mergeReason = (current, incoming) =>
  reasonRank(incoming) > reasonRank(current) ? incoming : (current ?? incoming)

export function featureForReason(reason) {
  if (typeof reason !== "string" || !reason) return "all"
  if (reason.startsWith("skill")) return "skills"
  if (reason.startsWith("mcp")) return "mcp"
  if (reason.startsWith("total")) return "total"
  if (reason.startsWith("account")) return "accounts"
  if (/model|connection|gateway/.test(reason)) return "gateway"
  return "all"
}

export function createScheduler({
  diagnostics,
  progress,
  manualRetries,
  syncAll,
  interruptGatewayReads,
  log,
  isWatching,
  onDirtyFeature,
  hasPendingProbes = () => false,
  getVisitedFeatures = () => null,
  isRoundSuperseded = () => false,
}) {
  let running = false
  let pending = false
  let pendingReason = null
  let scheduledReason = null
  let syncTimer = null
  let retryTimer = null
  let retryDelay = 250
  let retryDueAt = 0
  let retryRequested = false
  let backedOffThisRound = false
  let activeRun = null
  const pendingRetryFeatures = new Set()

  const requestRetry = (reason, minDelay = 0) => {
    progress.fail()
    // Diagnostics also cover manual one-shot runs, where no retry timer runs.
    // Total's per-resource report provides finer attribution than its shared
    // retry signal; use that report rather than marking both resources failed.
    if (reason !== "total-resource") diagnostics.retry(reason)
    const feature = featureForReason(reason)
    onDirtyFeature(feature)
    pendingRetryFeatures.add(feature)
    retryRequested = true
    if (!isWatching()) return
    const safeMin = Math.max(0, Number(minDelay) || 0)
    const waitMs = Math.max(retryDelay, safeMin)
    const dueAt = Date.now() + waitMs
    if (retryTimer) {
      if (dueAt >= retryDueAt) return
      clearTimeout(retryTimer)
      retryTimer = null
    }
    retryDueAt = dueAt
    retryTimer = setTimeout(() => {
      retryTimer = null
      retryDueAt = 0
      trigger(`retry:${reason}`, 0)
    }, waitMs)
    retryTimer.unref?.()
    if (safeMin === 0 && !backedOffThisRound) {
      retryDelay = Math.min(60_000, retryDelay * 2)
      backedOffThisRound = true
    }
  }

  // A bounded batch window, not a trailing debounce: continuous filesystem
  // writes cannot postpone a user's selection indefinitely.
  const trigger = (reason = "file-change", delay = 75) => {
    if (!isWatching()) return
    if (reason.startsWith("page-operation:")) {
      if (!manualRetries.add(reason)) return
      onDirtyFeature(reason.split(":")[2] || "all")
    } else if (reason === "page-retry-failed") {
      manualRetries.add(reason)
      // The persisted failed rows are authoritative, even if diagnostics are stale.
      onDirtyFeature("all")
    } else if (!reason.startsWith("retry:") && !["file-change", "coalesced"].includes(reason)) {
      onDirtyFeature("all")
    }
    if (reason === "file-change" || reason === "watch-fallback") interruptGatewayReads()
    if (running) {
      pending = true
      pendingReason = mergeReason(pendingReason, reason)
      return
    }
    if (syncTimer) {
      scheduledReason = mergeReason(scheduledReason, reason)
      return
    }
    scheduledReason = reason
    syncTimer = setTimeout(() => {
      const runReason = scheduledReason || reason
      scheduledReason = null
      syncTimer = null
      running = true
      activeRun = (async () => {
        try {
          if ((await syncAll(runReason)) === false) requestRetry("host-lock")
          const superseded = pending || isRoundSuperseded()
          if (!retryRequested && !superseded) {
            const visited = getVisitedFeatures()
            if (visited === null) {
              pendingRetryFeatures.clear()
            } else {
              for (const feature of visited) pendingRetryFeatures.delete(feature)
            }
          }
          if (
            !retryRequested &&
            !superseded &&
            !hasPendingProbes() &&
            pendingRetryFeatures.size === 0
          ) {
            retryDelay = 250
            clearTimeout(retryTimer)
            retryTimer = null
            retryDueAt = 0
          }
        } catch (e) {
          log("sync failed:", e?.message ?? e)
          requestRetry("sync-failed")
        } finally {
          running = false
          if (pending && isWatching()) {
            const nextReason = reasonRank(pendingReason) >= 2 ? pendingReason : "coalesced"
            pending = false
            pendingReason = null
            trigger(nextReason, 0)
          }
        }
      })()
    }, delay)
    syncTimer.unref?.()
  }

  const clearTimers = () => {
    pending = false
    pendingReason = null
    scheduledReason = null
    retryRequested = false
    backedOffThisRound = false
    retryDueAt = 0
    pendingRetryFeatures.clear()
    clearTimeout(syncTimer)
    clearTimeout(retryTimer)
    syncTimer = null
    retryTimer = null
  }

  const reset = () => {
    retryDelay = 250
    pending = false
    pendingReason = null
    scheduledReason = null
    retryRequested = false
    backedOffThisRound = false
    retryDueAt = 0
    pendingRetryFeatures.clear()
  }

  return {
    requestRetry,
    trigger,
    clearTimers,
    reset,
    isPending: () => pending,
    wasRetryRequested: () => retryRequested,
    consumeRetryRequested: () => {
      retryRequested = false
      backedOffThisRound = false
    },
    resetRetryDelay: () => {
      if (!retryRequested && !retryTimer && !pending && pendingRetryFeatures.size === 0) {
        retryDelay = 250
      }
    },
    waitForActiveRun: () => activeRun,
  }
}
