import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

import {
  CREDENTIALS_FILE,
  DEFAULT_HOME_DIR,
  HOME_ENV_NAMES,
} from "./constants.mjs";
import { maskKey, sha256Hex, toNumber } from "./util.mjs";

export function expandHome(value, home = homedir()) {
  const raw = String(value ?? "").trim();
  if (!raw) return "";
  if (raw === "~") return home;
  if (raw.startsWith("~/") || raw.startsWith("~\\"))
    return join(home, raw.slice(2));
  return raw;
}

export function ccodeHome({ env = process.env, home = homedir() } = {}) {
  for (const name of HOME_ENV_NAMES) {
    const value = String(env?.[name] ?? "").trim();
    if (value) return expandHome(value, home);
  }
  return join(home, DEFAULT_HOME_DIR);
}

export function credentialsPath({
  explicitDir = "",
  env = process.env,
  home = homedir(),
} = {}) {
  const raw = expandHome(explicitDir, home);
  if (!raw) return join(ccodeHome({ env, home }), CREDENTIALS_FILE);
  if (raw.toLowerCase().endsWith(CREDENTIALS_FILE.toLowerCase())) return raw;
  return join(raw, CREDENTIALS_FILE);
}

export function emptyDoc() {
  return { version: 1, accounts: [], defaultAccount: "" };
}

export function accountId(apiKey) {
  return `acc_${sha256Hex(apiKey).slice(0, 8)}`;
}

export function normalizeAccount(raw) {
  const apiKey = String(raw?.apiKey ?? "").trim();
  if (!apiKey) return null;
  const id = String(raw?.id ?? "").trim() || accountId(apiKey);
  const label = String(raw?.label ?? "").trim() || id;
  return {
    id,
    label,
    apiKey,
    keyId: String(raw?.keyId ?? "").trim(),
    keyPrefix: String(raw?.keyPrefix ?? "").trim() || maskKey(apiKey),
    plan: String(raw?.plan ?? "").trim(),
    addedAt: String(raw?.addedAt ?? "").trim(),
    lastVerifiedAt: String(raw?.lastVerifiedAt ?? "").trim(),
  };
}

export function parseAccountsDoc(raw) {
  let data;
  try {
    data = JSON.parse(String(raw ?? ""));
  } catch (err) {
    throw new Error(`bad-json: ${err?.message ?? "invalid JSON"}`);
  }
  if (!data || typeof data !== "object" || Array.isArray(data))
    throw new Error("bad-shape");
  const accounts = (Array.isArray(data.accounts) ? data.accounts : [])
    .map(normalizeAccount)
    .filter(Boolean);
  const ids = new Set(accounts.map((account) => account.id));
  const defaultAccount = String(data.defaultAccount ?? "").trim();
  return {
    version: toNumber(data.version, 1),
    accounts,
    defaultAccount: ids.has(defaultAccount) ? defaultAccount : "",
  };
}

export function readAccounts({
  explicitDir = "",
  env = process.env,
  home = homedir(),
} = {}) {
  const path = credentialsPath({ explicitDir, env, home });
  if (!existsSync(path)) return { ok: true, path, doc: emptyDoc() };
  try {
    return {
      ok: true,
      path,
      doc: parseAccountsDoc(readFileSync(path, "utf8")),
    };
  } catch (err) {
    return { ok: false, path, reason: String(err?.message ?? err) };
  }
}

export function writeAccounts(doc, { path = "", dir = "" } = {}) {
  const target = path || credentialsPath({ explicitDir: dir });
  mkdirSync(dirname(target), { recursive: true });
  const tmp = `${target}.${process.pid}.tmp`;
  try {
    writeFileSync(tmp, `${JSON.stringify(doc, null, 2)}\n`, { mode: 0o600 });
    renameSync(tmp, target);
  } catch (err) {
    try {
      unlinkSync(tmp);
    } catch {}
    throw err;
  }
  if (process.platform !== "win32") chmodSync(target, 0o600);
  return target;
}

function uniqueLabel(accounts, label, skipId = "") {
  const base = String(label ?? "").trim() || "account";
  const taken = new Set(
    accounts
      .filter((account) => account.id !== skipId)
      .map((account) => account.label.toLowerCase()),
  );
  if (!taken.has(base.toLowerCase())) return base;
  let index = 2;
  while (taken.has(`${base}-${index}`.toLowerCase())) index += 1;
  return `${base}-${index}`;
}

export function upsertAccount(
  doc,
  {
    apiKey,
    label = "",
    keyId = "",
    keyPrefix = "",
    plan = "",
    now = Date.now(),
  },
) {
  const key = String(apiKey ?? "").trim();
  if (!key) throw new Error("missing-key");
  const id = accountId(key);
  const accounts = Array.isArray(doc?.accounts) ? doc.accounts : [];
  const existing = accounts.find(
    (account) => account.id === id || account.apiKey === key,
  );
  const stamp = new Date(toNumber(now, Date.now())).toISOString();

  if (existing) {
    if (label) existing.label = uniqueLabel(accounts, label, existing.id);
    if (keyId) existing.keyId = keyId;
    if (keyPrefix) existing.keyPrefix = keyPrefix;
    if (plan) existing.plan = plan;
    existing.lastVerifiedAt = stamp;
    return { doc, account: existing, added: false };
  }

  const account = {
    id,
    label: uniqueLabel(accounts, label),
    apiKey: key,
    keyId: String(keyId ?? "").trim(),
    keyPrefix: String(keyPrefix ?? "").trim() || maskKey(key),
    plan: String(plan ?? "").trim(),
    addedAt: stamp,
    lastVerifiedAt: stamp,
  };
  accounts.push(account);
  return {
    doc: { ...doc, version: 1, accounts },
    account,
    added: true,
  };
}

export function findAccount(doc, ref) {
  const raw = String(ref ?? "").trim();
  if (!raw) return null;
  const accounts = Array.isArray(doc?.accounts) ? doc.accounts : [];
  const lower = raw.toLowerCase();
  return (
    accounts.find((account) => account.id === raw) ??
    accounts.find((account) => account.label.toLowerCase() === lower) ??
    accounts.find((account) => account.keyPrefix === raw) ??
    accounts.find((account) => account.apiKey === raw) ??
    null
  );
}

export function setDefaultAccount(doc, ref) {
  const account = findAccount(doc, ref);
  if (!account) return { doc, account: null };
  return { doc: { ...doc, defaultAccount: account.id }, account };
}
