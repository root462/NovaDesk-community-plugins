import { startServer } from "./lib/server.mjs";

const INSTANCE_KEY = Symbol.for("clean-login.instance");

let starting;
let service = null;
let currentRecord = null;

function portOf(options) {
  const port = Number(options?.port ?? 3492);
  return Number.isInteger(port) && port > 0 && port <= 65535 ? port : 3492;
}

async function closePrior(previous) {
  if (!previous) return;
  try {
    if (typeof previous.close === "function") {
      await previous.close();
      return;
    }
    if (typeof previous.service?.close === "function") {
      await previous.service.close();
      return;
    }
    if (typeof previous.then === "function") {
      const settled = await previous;
      if (typeof settled?.close === "function") {
        await settled.close();
      }
    }
  } catch {
    // Best effort: a prior instance failing to close must not block startup.
  }
}

// Test-only handle on the background start. novadesk only ever sees the default
// export; this lets a test await the service that `server()` deliberately does
// not wait for, and close it again.
export const __testing = {
  get starting() {
    return starting;
  },
  get service() {
    return service;
  },
  reset() {
    if (currentRecord) {
      currentRecord.cancelled = true;
      currentRecord.controller.abort();
      if (globalThis[INSTANCE_KEY] === currentRecord) {
        delete globalThis[INSTANCE_KEY];
      }
    }
    currentRecord = null;
    starting = undefined;
    service = null;
  },
};

// The host calls this once when the page plugin loads. novadesk gives `server()`
// a bounded load budget, and during an update the old host still owns port 3492
// until it exits. Awaiting the bind here used up that budget and made novadesk
// mark the plugin "didn't load" -- a state it persisted and never retried, so
// the page kept showing `network` even after the port was free again.
//
// So the load and the bind are decoupled: `server()` resolves immediately and
// the service binds in the background with an unbounded retry. As soon as the
// previous host lets go of the port, this process takes it over with no restart
// and no reinstall. `starting` is kept so a second call in the same module
// evaluation shares the same service instead of binding the port twice, while
// `globalThis[INSTANCE_KEY]` tracks the active instance across in-process hot
// reloads so a fresh evaluation cleanly closes the previous instance before
// binding.
export default {
  id: "novadesk-clean-login",
  server: async (input = {}, options = {}) => {
    if (
      starting &&
      currentRecord &&
      !currentRecord.cancelled &&
      globalThis[INSTANCE_KEY] === currentRecord
    ) {
      return {};
    }

    const previous = globalThis[INSTANCE_KEY];
    const controller = new AbortController();
    const record = {
      starting: null,
      service: null,
      controller,
      cancelled: false,
      close: async () => {
        record.cancelled = true;
        controller.abort();
        const started = record.service ?? (await record.starting?.catch(() => null));
        record.service = null;
        if (service === started) service = null;
        if (started && typeof started.close === "function") {
          await started.close().catch(() => {});
        }
      },
    };

    currentRecord = record;
    globalThis[INSTANCE_KEY] = record;

    const run = (async () => {
      if (previous && previous !== record) {
        await closePrior(previous);
      }
      if (record.cancelled) return null;
      const started = await startServer({
        port: portOf(options),
        // The bind no longer lives inside novadesk's loadWait, so it must not be
        // capped by it either: the port is handed over whenever the old host
        // exits, which can be after any fixed window.
        portRetryMs: Number.POSITIVE_INFINITY,
        signal: controller.signal,
        // The sign-in flow instantiates the installed provider plugins with the
        // same input novadesk gives this plugin: the real `client` (auth.set,
        // tui.showToast, app.log) and `novadesk` API, plus the working directory
        // and shell. They stay in-process so `authorize()` and its returned
        // `callback()` share one lifecycle.
        client: input.client,
        novadesk: input.novadesk,
        pluginInput: input,
      });
      if (record.cancelled) {
        await started.close().catch(() => {});
        return null;
      }
      record.service = started;
      if (currentRecord === record) {
        service = started;
      }
      console.log(`[clean-login] listening on http://127.0.0.1:${started.port}`);
      return started;
    })().catch((error) => {
      if (record.cancelled) return null;
      // A failure that is not the port being taken (a corrupt data directory,
      // a provider that cannot load) still has to be visible in novadesk's log,
      // and a later `server()` call gets to try again.
      if (currentRecord === record) {
        starting = undefined;
        currentRecord = null;
      }
      if (globalThis[INSTANCE_KEY] === record) {
        delete globalThis[INSTANCE_KEY];
      }
      console.error(`[clean-login] service failed to start: ${String(error?.message ?? error)}`);
      return null;
    });

    record.starting = run;
    starting = run;
    return {};
  },
};
