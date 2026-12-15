import { PANEL_ORIGIN, OpenMindsError, nonEmptyString, finiteNumber, isRecord, authHeaders, fetchJson } from "./http.mjs"

async function request(url, accessToken, options = {}) {
  return fetchJson(url, { ...options, headers: authHeaders(accessToken, options.headers), allowErrorStatus: true })
}
function unwrap(json, status) {
  if (status === 401 || json?.code === 401) throw new OpenMindsError("Authentication required", { kind: "auth", status, body: json })
  if (json?.code !== 0) throw new OpenMindsError(nonEmptyString(json?.message) || `API response error`, { kind: "protocol", status, body: json })
  return json.data
}
function normalizeKey(item) {
  const id = item?.id
  const status = item?.status
  const active = item?.active === true || status === 1 || status === "active" || status === "enabled"
  return { id: id == null ? "" : String(id), name: nonEmptyString(item?.name), key: nonEmptyString(item?.key ?? item?.token), groupId: item?.group_id == null && item?.groupId == null ? "" : String(item.group_id ?? item.groupId), status, active }
}

export async function fetchAvailableGroups(accessToken, { fetchImpl } = {}) {
  const { status, ok, json } = await request(`${PANEL_ORIGIN}/api/v1/groups/available`, accessToken, { fetchImpl })
  if (!ok) throw new OpenMindsError("Unable to fetch groups", { kind: status === 401 ? "auth" : "http", status, body: json })
  const data = unwrap(json, status)
  if (!Array.isArray(data)) throw new OpenMindsError("Malformed groups response", { kind: "protocol", status, body: json })
  return data.map((g) => ({ id: String(g.id ?? ""), name: nonEmptyString(g.name), description: nonEmptyString(g.description), platform: nonEmptyString(g.platform), raw: g }))
}

export async function fetchAllKeys(accessToken, { fetchImpl, pageSize = 100, maxPages = 20 } = {}) {
  const items = []
  let complete = false
  for (let page = 1; page <= maxPages; page++) {
    const { status, ok, json } = await request(`${PANEL_ORIGIN}/api/v1/keys?page=${page}&page_size=${pageSize}`, accessToken, { fetchImpl })
    if (status === 401 || json?.code === 401) {
      throw new OpenMindsError("Authentication required", { kind: "auth", status, body: json })
    }
    if (!ok) break
    let data
    try { data = unwrap(json, status) } catch (err) {
      if (err instanceof OpenMindsError && err.kind === "auth") throw err
      break
    }
    const rows = Array.isArray(data) ? data : isRecord(data) && Array.isArray(data.items) ? data.items : null
    if (!rows) break
    items.push(...rows.map(normalizeKey))
    const total = finiteNumber(data?.total)
    if (total !== undefined) {
      if (items.length >= total) { complete = true; break }
      if (rows.length === 0) { complete = false; break }
    } else if (rows.length < pageSize) {
      complete = true
      break
    }
    if (page === maxPages) complete = false
  }
  return { items, complete }
}

export async function createGroupKey(accessToken, groupId, { fetchImpl } = {}) {
  const { status, ok, json } = await request(`${PANEL_ORIGIN}/api/v1/keys`, accessToken, { method: "POST", body: { name: `novadesk-openminds-g${groupId}`, group_id: groupId }, fetchImpl })
  if (!ok) throw new OpenMindsError("Unable to create group key", { kind: status === 401 ? "auth" : "http", status, body: json })
  const data = unwrap(json, status)
  const key = normalizeKey(data)
  if (!key.key.startsWith("sk-")) throw new OpenMindsError("Malformed created key response", { kind: "protocol", status, body: json })
  return { id: key.id, name: key.name, key: key.key, groupId: key.groupId || String(groupId), active: true }
}

export async function syncAccountKeys(accessToken, { allowCreate = false, fetchImpl } = {}) {
  const [groups, keys] = await Promise.all([fetchAvailableGroups(accessToken, { fetchImpl }), fetchAllKeys(accessToken, { fetchImpl })])
  const groupKeys = {}
  for (const group of groups) {
    const matching = keys.items.filter((k) => k.groupId === group.id)
    const active = matching.filter((k) => k.active && k.key.startsWith("sk-"))
    let chosen = active.find((k) => k.name === `novadesk-openminds-g${group.id}`) || active[0]
    if (!chosen && allowCreate && keys.complete && matching.length === 0) chosen = await createGroupKey(accessToken, group.id, { fetchImpl })
    if (chosen) groupKeys[group.id] = chosen.key
  }
  const first = groups.find((g) => groupKeys[g.id])
  return { groupKeys, defaultApiKey: first ? groupKeys[first.id] : "", defaultGroupId: first?.id || "", groups }
}

export function resolveKeyForModel(normalizedAuth, modelId) {
  const map = normalizedAuth?.modelGroupMap || {}
  const keys = normalizedAuth?.groupKeys || {}
  const groupId = map[modelId]
  if (groupId != null && typeof keys[groupId] === "string") return keys[groupId]
  if (/astra/i.test(String(modelId || ""))) {
    const names = normalizedAuth?.metadata?.groupNames || {}
    const found = Object.entries(keys).find(([id]) => /astra/i.test(`${id} ${names[id] || ""}`))
    if (found) return found[1]
  }
  if (normalizedAuth?.apiKey) return normalizedAuth.apiKey
  return Object.values(keys).find((key) => typeof key === "string" && key.startsWith("sk-")) || ""
}
