import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { accounts, workbuddyRenewalIssues, writeJSON } from "../storage.mjs";

// WorkBuddy 0.2.64 (8aed325) logs renewal errors; NovaDesk v0.1.5913
// forwards the log event as text, without per-account renewal status files.
// These synthetic lines exercise Plus's consumer, not the upstream runtime.
test("log-only NovaDesk renewals remain unclassified in Plus", t => {
  const dir = mkdtempSync(join(tmpdir(), "wb-plus-renewal-contract-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const config = { novadeskDir: dir, disabledAccounts: [], pausedAccounts: [] };
  const authFile = join(dir, "plugin-auth.json");
  const auth = { type: "oauth", uid: "u1", access: "fixture-access", refresh: "fixture-refresh", expires: Date.now() + 86400_000 };
  writeJSON(authFile, {
    "workbuddy#u1": auth,
    "workbuddy#u2": { ...auth, uid: "u2" },
    "workbuddy#org": { ...auth, enterpriseId: "org" },
    "workbuddy-ai": auth
  });
  const logFile = join(dir, "app.log");
  const log = [
    "plugin [warn]: [workbuddy] renewing the WorkBuddy sign-in ahead of its end failed: refresh token revoked (12153); its current access token is kept, and renewal is tried again after a wait",
    "plugin [warn]: [workbuddy-ai] renewing the WorkBuddy AI sign-in near its end failed: fetch failed (ECONNRESET); its current access token is kept, and renewal is tried again at the next request",
    "plugin [error]: [workbuddy] saving the renewed WorkBuddy sign-in: fixture disk error; tried again at its next use",
    "plugin [error]: workbuddy: auth.refresh: saving the renewed sign-in: fixture disk error"
  ].join("\n") + "\n";
  writeFileSync(logFile, log);
  const originalAuth = readFileSync(authFile, "utf8");
  const list = accounts(config);
  assert.equal(list.length, 4);
  const folder = join(dir, "workbuddy-renewal-status");
  const reasons = () => workbuddyRenewalIssues(config, accounts(config));
  assert.equal(reasons().size, 0);
  assert.equal(existsSync(folder), false, "Plus must not manufacture diagnostics from logs");
  mkdirSync(folder);
  assert.equal(reasons().size, 0, "an empty status directory does not change the fallback");
  assert.deepEqual(readdirSync(folder), []);
  // Positive control: an explicit, current per-account record is distinct
  // from ambiguous provider-level logs. The other accounts stay unknown.
  const file = join(folder, createHash("sha256").update(JSON.stringify(["workbuddy", auth.uid, ""])).digest("hex") + ".json");
  writeJSON(file, { reason: "server_rejected", expires: auth.expires, refreshExpiresAt: null });
  const originalStatus = readFileSync(file, "utf8");
  assert.deepEqual([...reasons()], [["cn:u1", "server_rejected"]]);
  assert.equal(readFileSync(file, "utf8"), originalStatus);
  rmSync(file);
  assert.equal(reasons().size, 0, "removing the explicit record must not revive a log-based diagnosis");
  assert.equal(readFileSync(authFile, "utf8"), originalAuth);
  assert.equal(readFileSync(logFile, "utf8"), log);
});
