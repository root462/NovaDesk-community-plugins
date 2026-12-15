import { CursorAuthPlugin, readOfficialUsage } from "./vendor/index.mjs"
import { NativeSessionPool, NATIVE_LIMITS } from "./vendor/native-session.mjs"
import { configure, createFeedback, injectFeedback, REVIEW_MARKER } from "./feedback.mjs"
import { createDashboard } from "./dashboard.mjs"

export default async function CursorFeedbackPlugin(input, options) {
  const model = options?.feedback?.model
  const configured = typeof model === "string" && !!model.trim() && model !== "REPLACE_WITH_YOUR_GATEWAY_MODEL_ID"
  // Start the native settings panel before a reviewer has been selected.
  const settings = configure({ ...options, feedback: { ...options?.feedback, model: configured ? model : "UNCONFIGURED" } })
  const hooks = await CursorAuthPlugin({ nonMaxOnly: true })
  const dashboard = input.directory ? createDashboard(settings) : null
  const runtime = {
    pool: new NativeSessionPool({
      ...NATIVE_LIMITS,
      lifetime: settings.maxRunSeconds * 1000,
      resultWait: settings.toolWaitSeconds * 1000,
    }),
    allowRebuild: settings.allowRebuild,
    feedback: (chat) => createFeedback(settings, chat),
    beforeOpen: dashboard ? (tok) => dashboard.before((range) => readOfficialUsage(tok, range)) : undefined,
    opened: (run, billing) => dashboard?.track(run, billing),
    blocked: (reason) => dashboard?.blocked(reason),
  }
  const loader = hooks.auth.loader
  hooks.auth.loader = async (getAuth) => {
    const loaded = await loader(getAuth, runtime)
    if (!loaded.fetch) return loaded
    const fetchCursor = loaded.fetch
    loaded.fetch = async (request, init = {}) => {
      try {
        if (!configured) throw new Error("feedback.model is required; select a non-Cursor model in Settings → Plugins before starting a task")
        const body = init.body ?? (request instanceof Request ? await request.clone().text() : undefined)
        const chat = JSON.parse(typeof body === "string" ? body : new TextDecoder().decode(body))
        // This survives gateway protocol translation, unlike custom headers.
        // A reviewer routed back to Cursor must fail before opening a Run.
        if (chat.messages?.some((m) => ["system", "developer"].includes(m.role) && typeof m.content === "string" && m.content.includes(REVIEW_MARKER))) {
          throw new Error("The feedback model routed back to Cursor. Select a non-Cursor provider/model.")
        }
        const response = await fetchCursor(request, { ...init, body: JSON.stringify(injectFeedback(chat)) })
        if (response.ok) return response
        // novadesk's retryable(status, body) does not consult X-Should-Retry.
        // 409 avoids an account/provider retry after a failed native write.
        const failure = await response.json()
        failure.error.original_status = response.status
        const headers = new Headers(response.headers)
        headers.set("X-Should-Retry", "false")
        return Response.json(failure, { status: 409, headers })
      } catch (error) {
        return Response.json({ error: { message: error.message, type: "cursor_feedback_error" } }, {
          status: 400, headers: { "X-Should-Retry": "false", "X-NovaDesk-Sign-In": "kept" },
        })
      }
    }
    return loaded
  }
  return hooks
}
