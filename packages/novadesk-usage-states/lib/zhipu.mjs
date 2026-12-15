// Zhipu's and Z.ai's usage API, asked as novadesk's own provider code asks it
// (novadesk's internal/provider/planquota.go and zcode_team.go): a GLM key's
// plan windows at GET <root>/api/monitor/usage/quota/limit, and a team
// plan's at the same address with type=2 and the team's organization and
// project in two headers.
//
// A team's key answers the personal query too, with its member's own
// plan's token windows, and novadesk asks the team query only when the
// personal one comes back empty. So the Usage page shows a person's
// windows for a team's credits, and routing holds the key by them. A
// provider that names its team (zhipuTeam, the organization and project
// its editor asks for) is asked for the team's quota here.

export const ZAI = "https://api.z.ai";
export const BIGMODEL = "https://open.bigmodel.cn";
const QUOTA_PATH = "/api/monitor/usage/quota/limit";
const TIMEOUT_MS = 8000;

// zhipuRoot is where a provider's key is told its plan: its own host, when
// that is Zhipu's or Z.ai's, else "" (a key of another vendor's). bases are
// the provider's API addresses, as novadesk looks at them.
export function zhipuRoot(bases) {
  for (const base of Array.isArray(bases) ? bases : []) {
    let host;
    try { host = new URL(String(base)).hostname; } catch { continue; }
    if (host === "open.bigmodel.cn") return BIGMODEL;
    if (host === "api.z.ai") return ZAI;
  }
  return "";
}

// teamHeaders are what a team's usage is asked with besides the key, as
// ZCode sends them (zcodeTeamHeaders).
export function teamHeaders(root, org, project) {
  return {
    "Bigmodel-Organization": org,
    "Bigmodel-Project": project,
    "Set-Language": root === BIGMODEL ? "zh" : "en",
    "Accept-Language": "en-US,en",
  };
}

// A key Zhipu or Z.ai refused (codes 1000-1005: expired, deleted, mistyped).
export function refused(err) { return !!err && !!err.refused; }

const isNum = (v) => typeof v === "number" && Number.isFinite(v);

// readPlan reads the usage API's reply:
//
//   {"code":200,"msg":"Operation successful","success":true,"data":{
//     "level":"max","limits":[
//       {"type":"TIME_LIMIT","unit":5,"number":1,"percentage":2,"nextResetTime":…},
//       {"type":"TOKENS_LIMIT","unit":3,"number":5,"percentage":0},
//       {"type":"TOKENS_LIMIT","unit":6,"number":1,"percentage":40,"nextResetTime":…}]}}
//
// A team's limits (type=2) are CREDIT_LIMIT ones that count credits:
//
//   {"type":"CREDIT_LIMIT","unit":6,"number":1,"usage":120000,
//    "currentValue":3600,"remaining":116400,"percentage":3,"nextResetTime":…}
//
// unit 3 is the five hours and 6 the week; TIME_LIMIT is the month's MCP
// tool calls, which don't stop the models. Each window is as novadesk's
// QuotaWindow is told to the page: used (a share), resetsAt, and its count
// when the reply has one.
export function readPlan(text, { team = false } = {}) {
  let reply;
  try { reply = JSON.parse(text); } catch { throw new Error("the reply isn't JSON"); }
  if (!reply || typeof reply !== "object") throw new Error("no plan in the reply");
  if (reply.success === false) {
    // a refusal the platform sends with 200, in its envelope
    const code = Number(reply.code) || 0;
    const msg = String(reply.msg ?? "").trim();
    if (code >= 1000 && code <= 1005) throw Object.assign(new Error(msg || "key refused"), { refused: true });
    if (code === 1113 || (code >= 1302 && code <= 1399)) throw Object.assign(new Error(`rate limited (${code})${msg ? ": " + msg : ""}`), { rateLimited: true });
    throw new Error(msg || "no plan in the reply");
  }
  const limits = reply.data?.limits;
  if (!Array.isArray(limits)) throw new Error(String(reply.msg ?? "").trim() || "no plan in the reply");

  const windows = [];
  for (const l of limits) {
    if (!l || typeof l !== "object") continue;
    const w = {};
    if (isNum(l.percentage)) w.used = l.percentage;
    if (isNum(l.nextResetTime) && l.nextResetTime > 0) w.resetsAt = new Date(l.nextResetTime).toISOString();
    // a team's credits: usage is the window's whole count and currentValue
    // what's spent of it (120000 and 3600: 116400 remains) — amount is
    // what's left, limit the whole of it
    if (isNum(l.remaining) && isNum(l.usage)) {
      w.amount = l.remaining;
      w.limit = l.usage;
      w.unit = "credits";
    }
    if (String(l.type).toUpperCase() === "TIME_LIMIT") {
      w.name = "MCP · Month";
      w.aside = true;
    } else if (l.unit === 3) {
      const n = isNum(l.number) && l.number > 0 ? l.number : 5; // a team's five hours come with no number
      w.name = `${n} hours`;
      w.span = n * 3600;
    } else if (l.unit === 6) {
      w.name = "7 days";
      w.span = 7 * 24 * 3600;
    } else {
      w.name = "Allowance";
    }
    windows.push(w);
  }
  return { plan: team ? "GLM Coding Team" : String(reply.data.level ?? ""), windows };
}

// askPlan asks a key's plan: the team's when its organization and project
// are given, the key's own otherwise.
export async function askPlan({ root, key, org = "", project = "", signal, fetchImpl = fetch }) {
  const team = org !== "" && project !== "";
  const headers = { Authorization: key, Accept: "application/json", "Accept-Language": "en-US,en" };
  let path = QUOTA_PATH;
  if (team) {
    path += "?type=2";
    Object.assign(headers, teamHeaders(root, org, project));
  }
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  const res = await fetchImpl(root + path, { headers, signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
  const text = await res.text();
  if (res.status >= 300) {
    // the reason in the vendor's error body, when it gives one
    let said = "";
    try {
      const e = JSON.parse(text);
      said = String(e?.error?.message ?? e?.message ?? "").trim();
    } catch { /* no reason given */ }
    if (said.length > 200) said = said.slice(0, 200) + "…";
    const err = new Error(`HTTP ${res.status}${said ? ": " + said : ""}`);
    if (res.status === 401) err.refused = true;
    throw err;
  }
  const read = readPlan(text, { team });
  return { ...read, readAt: new Date().toISOString() };
}
