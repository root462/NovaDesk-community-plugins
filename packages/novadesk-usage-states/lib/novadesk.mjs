// novadesk's own files and gateway, read the way other page plugins read
// them: the providers it has (which of them name a Zhipu team, and which
// are switched off) and the allowance readings its gateway last made.
// Nothing is written, and no vendor is asked through novadesk.
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { zhipuRoot } from "./zhipu.mjs";

const DEFAULT_GATEWAY = "http://127.0.0.1:3425";
const HOST_PORT = /^(\[[0-9a-f:.]+\]|[\w.-]+):\d+$/i;

const loopback = (addr) => String(addr).trim().replace(/^(0\.0\.0\.0|\[::\]):/, "127.0.0.1:");

// configFolder is novadesk's config folder: the one novadesk's plugin host
// names (its directory), else where the environment keeps it.
export function configFolder({ explicit, env = process.env } = {}) {
  if (explicit && existsSync(explicit)) return explicit;
  if (env.NOVADESK_CONFIG_DIR) return env.NOVADESK_CONFIG_DIR;
  if (env.XDG_CONFIG_HOME) return join(env.XDG_CONFIG_HOME, "novadesk");
  return join(homedir(), ".config", "novadesk");
}

// gatewayCandidates is where novadesk's gateway may be, best first: the one
// asked for, NOVADESK_ADDR (the plugin host has it when novadesk's own address
// was set), the address the running gateway wrote to gateway.json in its
// config folder, and novadesk's old port.
export function gatewayCandidates({ gateway, configDir, env = process.env } = {}) {
  const out = [];
  const push = (u) => {
    const s = String(u ?? "").trim().replace(/\/+$/, "");
    if (/^https?:\/\//i.test(s) && !out.includes(s)) out.push(s);
  };
  push(gateway);
  const addr = loopback(env.NOVADESK_ADDR ?? "");
  if (HOST_PORT.test(addr)) push("http://" + addr);
  try {
    const heard = loopback(JSON.parse(readFileSync(join(configDir, "gateway.json"), "utf8")).addr ?? "");
    if (HOST_PORT.test(heard)) push("http://" + heard);
  } catch { /* not written, or another computer's address: the default stands */ }
  push(DEFAULT_GATEWAY);
  return out;
}

// readProviders lists novadesk's providers.json, each with what this page
// asks of it. A Zhipu or Z.ai key that names its team (zhipuTeam: the
// organization and project its editor asks for) carries the key and the
// team for the team query. They stay in this process: the page is given
// figures only. A provider with several keys is left to novadesk, since
// its cards are told apart by a name of the key this page can't remake.
// A provider's mark is its icon field, a name of one of novadesk's marks:
// for the rows novadesk has no card for, which carry none.
export function readProviders(configDir) {
  let providers;
  try { providers = JSON.parse(readFileSync(join(configDir, "providers.json"), "utf8")).providers; } catch { return []; }
  const out = [];
  for (const p of Array.isArray(providers) ? providers : Object.values(providers ?? {})) {
    if (!p || typeof p !== "object" || typeof p.id !== "string" || !p.id) continue;
    const root = zhipuRoot([p.chat, p.anthropic, p.responses]);
    const team = p.zhipuTeam && typeof p.zhipuTeam === "object" ? p.zhipuTeam : {};
    const keyed = typeof p.key === "string" && p.key !== "" && !Array.isArray(p.keys);
    const icon = typeof p.icon === "string" && /^[a-z0-9-]+$/.test(p.icon) ? p.icon : undefined;
    out.push({
      ...(icon ? { icon } : {}),
      id: p.id,
      name: String(p.name ?? "").trim() || p.id,
      off: p.off === true,
      hidden: p.hidden === true,
      keyed,
      zhipu: keyed && root ? { root, key: p.key, org: String(team.org ?? "").trim(), project: String(team.project ?? "").trim() } : null,
    });
  }
  return out;
}

// readCards is what novadesk's gateway last read of every allowance, plan
// and balance (GET /v1/novadesk/quotas?kept=1: kept readings, so the
// gateway asks no vendor for them). A request from this computer is
// taken without a key.
export async function readCards(gateway, { signal, fetchImpl = fetch } = {}) {
  const res = await fetchImpl(String(gateway).replace(/\/+$/, "") + "/v1/novadesk/quotas?kept=1", { headers: { Accept: "application/json" }, signal });
  if (!res.ok) throw new Error(`gateway answered ${res.status}`);
  const data = await res.json();
  const items = Array.isArray(data) ? data : Array.isArray(data?.data) ? data.data : null;
  if (!items) throw new Error("the gateway's quotas aren't a list");
  return items.filter((c) => c && typeof c === "object" && typeof c.provider === "string");
}

// readMarks is the mark novadesk's own Usage page gives each provider, as
// its last readings keep it (quotas.json, beside providers.json: what each
// account last reported, with the card as the page shows it). A card comes
// through the gateway with no mark, and a provider a plugin gives —
// WorkBuddy's — has no icon field of its own: this is where its mark is.
// A name of one of novadesk's marks by provider id; nothing for the rest.
export function readMarks(configDir) {
  let last;
  try { last = JSON.parse(readFileSync(join(configDir, "quotas.json"), "utf8")); } catch { return new Map(); }
  const marks = new Map();
  for (const entry of Object.values(last && typeof last === "object" && !Array.isArray(last) ? last : {})) {
    const q = entry?.quota;
    if (typeof q?.provider === "string" && typeof q.icon === "string" && /^[a-z0-9-]+$/.test(q.icon) && q.icon !== "generic") marks.set(q.provider, q.icon);
  }
  return marks;
}
