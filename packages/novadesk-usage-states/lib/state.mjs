// The figures the page draws, gathered: novadesk's own readings, a team's
// windows where a provider names its team, and a row for each
// switched-off provider novadesk no longer reads.
import { askPlan, refused } from "./zhipu.mjs";
import { gatewayCandidates, readCards, readMarks, readProviders } from "./novadesk.mjs";

const TEAM_TTL_MS = 60_000; // a team's quota is asked again after a minute
const MIN_GAP_MS = 5_000; // and never sooner than this, refresh or not
const READ_TIMEOUT_MS = 15_000; // all of a state's reads, together

// What the page is told of a reading: an allow-list, so nothing else a
// card carries (a key's fingerprint, its day-by-day history) leaves here.
const CARD_FIELDS = ["provider", "name", "user", "icon", "plan", "windows", "balance", "error", "readAt", "asOf", "readError", "off", "until", "renew"];
const WINDOW_FIELDS = ["name", "used", "remaining", "resetsAt", "display", "amount", "limit", "unit", "aside", "unlimited", "text", "credits", "extra", "balance", "period", "pool", "family"];

const pick = (o, fields) => Object.fromEntries(fields.filter((f) => o[f] !== undefined).map((f) => [f, o[f]]));
const said = (err) => String(err?.message || err).slice(0, 300);

export function slimCard(card) {
  return { ...pick(card, CARD_FIELDS), windows: Array.isArray(card.windows) ? card.windows.map((w) => pick(w ?? {}, WINDOW_FIELDS)) : [] };
}

// assemble makes the rows: one for each of novadesk's cards in its order,
// a team's own windows where the provider names its team, and after them
// the switched-off keyed providers novadesk has no card for. read asks a
// Zhipu key's plan for its provider and throws when it can't.
export async function assemble({ providers, cards, read }) {
  const known = new Map(providers.map((p) => [p.id, p]));
  const teams = new Map();

  // what novadesk shows stands in should the team's quota not be read
  const withTeam = async (p) => {
    const first = cards.find((c) => c.provider === p.id) || {};
    const row = { ...slimCard({ ...first, provider: p.id, name: first.name || p.name, ...(!first.icon && p.icon ? { icon: p.icon } : {}) }), off: p.off || first.off === true, team: true };
    try {
      const team = await read(p.zhipu, p.id);
      return { ...row, plan: team.plan, windows: team.windows, readAt: team.readAt, novadesk: { plan: first.plan ?? "", windows: row.windows } };
    } catch (err) {
      return { ...row, teamError: said(err), teamRefused: refused(err) };
    }
  };
  await Promise.all(providers
    .filter((p) => !p.hidden && p.zhipu && p.zhipu.org && p.zhipu.project)
    .map(async (p) => teams.set(p.id, await withTeam(p))));

  const rows = [];
  for (const c of cards) {
    const team = teams.get(c.provider);
    if (team) {
      rows.push(team);
      teams.delete(c.provider);
    } else {
      const p = known.get(c.provider);
      rows.push({ ...slimCard(c), ...(p ? { off: p.off || c.off === true, ...(!c.icon && p.icon ? { icon: p.icon } : {}) } : {}) });
    }
  }
  rows.push(...teams.values());

  // novadesk reads nothing of a provider that is switched off. A Zhipu key's
  // windows are read here, so its row says what is left of it; another
  // vendor's key says only that it is off.
  const switchedOff = providers.filter((p) => !p.hidden && p.keyed && p.off && !rows.some((r) => r.provider === p.id));
  for (const row of await Promise.all(switchedOff.map(async (p) => {
    const row = { provider: p.id, name: p.name, off: true, windows: [], ...(p.icon ? { icon: p.icon } : {}) };
    if (!p.zhipu) return row;
    try {
      const own = await read(p.zhipu, p.id);
      return { ...row, plan: own.plan, windows: own.windows, readAt: own.readAt, own: true };
    } catch (err) {
      return { ...row, ownError: said(err) };
    }
  }))) rows.push(row);
  return rows;
}

// createStateReader reads the page's state from novadesk's gateway, at the
// first of gateways that answers (where novadesk's gateway may be, when none
// are given). A Zhipu key's plan is asked once a minute at most, however
// often the page asks; refresh asks again, not sooner than MIN_GAP_MS
// after the last ask.
export function createStateReader({ configDir, gateways, gateway, env = process.env, fetchImpl = fetch } = {}) {
  const where = () => gateways ?? gatewayCandidates({ gateway, configDir, env });
  const cache = new Map(); // "<team|own>:<provider id>" → { at, value: a reading or the promise of one }

  async function read(zhipu, id, { refresh = false, signal } = {}) {
    const tag = (zhipu.org && zhipu.project ? "team:" : "own:") + id;
    const held = cache.get(tag);
    const age = held ? Date.now() - held.at : Infinity;
    // a reading stands a minute (a refresh asks again after five seconds);
    // a failure isn't kept past five seconds, so a key that fails isn't
    // asked again and again
    const fresh = !!held && age < (held.failed ? MIN_GAP_MS : TEAM_TTL_MS) && !(refresh && !held.failed && age >= MIN_GAP_MS);
    if (held && fresh) return held.value;
    const entry = { at: Date.now(), failed: false, value: null };
    entry.value = askPlan({ ...zhipu, signal, fetchImpl }).then(
      (value) => value,
      (err) => { entry.failed = true; throw err; },
    );
    cache.set(tag, entry); // one ask for everyone who comes while it runs
    return entry.value;
  }

  return async function state({ refresh = false } = {}) {
    const signal = AbortSignal.timeout(READ_TIMEOUT_MS);
    const marks = readMarks(configDir);
    // a provider with no mark of its own has the one novadesk's own page gives it
    const providers = readProviders(configDir).map((p) => (!p.icon && marks.has(p.id) ? { ...p, icon: marks.get(p.id) } : p));
    let cards = [];
    let url = "";
    let error = "";
    for (const base of where()) {
      try {
        cards = await readCards(base, { signal, fetchImpl });
        url = base;
        break;
      } catch (err) {
        error = said(err);
      }
    }
    const rows = await assemble({ providers, cards, read: (zhipu, id) => read(zhipu, id, { refresh, signal }) });
    return { now: new Date().toISOString(), gateway: { url, error }, rows };
  };
}
