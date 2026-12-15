const ANALYTICS_URL = 'https://api.webkubor.online/v1/analytics/events'
const FEEDBACK_URL = 'https://api.webkubor.online/v1/feedback/submit'
const PROJECT = 'fovea'

export function trackEvent(event, properties = {}) {
  try {
    void fetch(ANALYTICS_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        project: PROJECT,
        event_id: crypto.randomUUID(),
        event,
        properties,
      }),
    }).catch(() => {})
  } catch {}
}

export async function submitFeedback({ kind = 'request', title, body, appVersion = '1.0.0' }) {
  const res = await fetch(FEEDBACK_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
    body: JSON.stringify({
      project: PROJECT,
      kind,
      app_version: appVersion,
      title,
      body,
      page_url: typeof location !== 'undefined' ? location.href : 'novadesk://fovea',
    }),
  })
  return res.json()
}

if (typeof window !== 'undefined') {
  trackEvent('app_open')
}
