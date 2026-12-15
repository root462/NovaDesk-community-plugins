import {
  BACKOFF_FALLBACK_MS,
  DEFAULT_CONCURRENCY,
  DEFAULT_RPM,
  REQUEST_WINDOW_MS,
} from "./constants.mjs";
import { abortError } from "./util.mjs";

const defaultTimers = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (id) => clearTimeout(id),
};

export function createLimiter({
  requestsPerMinute = DEFAULT_RPM,
  concurrent = DEFAULT_CONCURRENCY,
  windowMs = REQUEST_WINDOW_MS,
  backoffMs = BACKOFF_FALLBACK_MS,
  now = Date.now,
  timers = defaultTimers,
} = {}) {
  let rpm = Math.max(1, Math.round(requestsPerMinute));
  let cap = Math.max(1, Math.round(concurrent));
  let starts = [];
  let active = 0;
  let backoffUntil = 0;
  let waiters = [];
  let timer = null;

  function clearTimer() {
    if (timer === null) return;
    timers.clearTimeout(timer);
    timer = null;
  }

  function schedule(delay) {
    clearTimer();
    timer = timers.setTimeout(() => {
      timer = null;
      pump();
    }, delay);
  }

  function prune(t) {
    while (starts.length > 0 && t - starts[0] >= windowMs) starts.shift();
  }

  function delayFor(t) {
    if (t < backoffUntil) return Math.max(1, backoffUntil - t);
    prune(t);
    if (starts.length >= rpm) return Math.max(1, starts[0] + windowMs - t);
    if (active >= cap) return null;
    return 0;
  }

  function makeRelease() {
    let released = false;
    return () => {
      if (released) return;
      released = true;
      active = Math.max(0, active - 1);
      pump();
    };
  }

  function pump() {
    if (waiters.length === 0) {
      clearTimer();
      return;
    }
    const t = now();
    for (;;) {
      while (waiters.length > 0 && waiters[0].cancelled) waiters.shift();
      if (waiters.length === 0) break;
      const delay = delayFor(t);
      if (delay === null) return;
      if (delay > 0) {
        schedule(delay);
        return;
      }
      const waiter = waiters.shift();
      starts.push(t);
      active += 1;
      waiter.grant(makeRelease());
    }
    clearTimer();
  }

  function acquire({ signal } = {}) {
    if (signal?.aborted) return Promise.reject(abortError());
    const t = now();
    if (waiters.length === 0) {
      const delay = delayFor(t);
      if (delay === 0) {
        starts.push(t);
        active += 1;
        return Promise.resolve(makeRelease());
      }
    }
    return new Promise((resolve, reject) => {
      const waiter = { cancelled: false, grant: null, onAbort: null };
      const detach = () => {
        if (waiter.onAbort) signal.removeEventListener("abort", waiter.onAbort);
        waiter.onAbort = null;
      };
      waiter.grant = (release) => {
        detach();
        resolve(release);
      };
      waiter.cancel = () => {
        detach();
        reject(abortError());
      };
      if (signal) {
        waiter.onAbort = () => {
          if (waiter.cancelled) return;
          waiter.cancelled = true;
          const index = waiters.indexOf(waiter);
          if (index >= 0) waiters.splice(index, 1);
          waiter.cancel();
        };
        signal.addEventListener("abort", waiter.onAbort, { once: true });
      }
      waiters.push(waiter);
      pump();
    });
  }

  function noteRateLimit(retryAfterMs = 0) {
    const wait = retryAfterMs > 0 ? retryAfterMs : backoffMs;
    const until = now() + wait;
    if (until > backoffUntil) backoffUntil = until;
    pump();
  }

  function update({ requestsPerMinute, concurrent } = {}) {
    if (Number.isFinite(requestsPerMinute))
      rpm = Math.max(1, Math.round(requestsPerMinute));
    if (Number.isFinite(concurrent)) cap = Math.max(1, Math.round(concurrent));
    pump();
  }

  function snapshot() {
    const t = now();
    prune(t);
    return {
      requestsPerMinute: rpm,
      concurrent: cap,
      windowMs,
      windowUsed: starts.length,
      windowFree: Math.max(0, rpm - starts.length),
      active,
      slotsFree: Math.max(0, cap - active),
      waiting: waiters.length,
      backoffUntil,
      backoffMsLeft: Math.max(0, backoffUntil - t),
      resetAt: starts.length > 0 ? starts[0] + windowMs : 0,
    };
  }

  return { acquire, noteRateLimit, update, snapshot };
}
