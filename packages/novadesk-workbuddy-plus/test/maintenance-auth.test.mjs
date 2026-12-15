import test from "node:test";
import assert from "node:assert/strict";
import { assertAppCredentials, maintenanceRepo, scopedInstallation } from "../scripts/maintenance-auth.mjs";

const allowed = { actions: "read", administration: "read", contents: "write", issues: "write",
  pull_requests: "write", metadata: "read" };
const identity = { GH_TOKEN: "ghs_example_fixture", WBPLUS_MAINTENANCE_APP_BOT: "wbplus-limited[bot]" };
const repos = { total_count: 1, repositories: [{ full_name: maintenanceRepo }] };

test("maintenance never falls back to a user's token or allows an installation with more repositories", () => {
  assert.equal(assertAppCredentials(identity, () => repos), identity.WBPLUS_MAINTENANCE_APP_BOT);
  assert.throws(() => assertAppCredentials({ GH_TOKEN: "ghp_example_fixture" }, () => assert.fail("personal auth read")),
    /no personal login/);
  assert.throws(() => assertAppCredentials({}, () => assert.fail("fallback read")), /no personal login/);
  assert.throws(() => assertAppCredentials(identity, () => ({ ...repos, total_count: 2 })), /not limited/);
  assert.throws(() => assertAppCredentials(identity, () => ({ ...repos, repositories: [{ full_name: "other/repo" }] })), /not limited/);
});

test("mint the App identity with exact permissions and the single selected repository", async () => {
  const journal = [];
  const request = (method, path, body) => {
    journal.push({ method, path, body });
    if (path === "/app") return { slug: "wbplus-limited", permissions: allowed };
    if (path.endsWith("/installation")) return {
      id: 42, app_slug: "wbplus-limited", repository_selection: "selected", permissions: allowed,
    };
    return { token: identity.GH_TOKEN, permissions: allowed };
  };
  assert.deepEqual(await scopedInstallation(request), identity);
  assert.deepEqual(journal.at(-1), { method: "POST", path: "/app/installations/42/access_tokens", body: {
    repositories: ["novadesk-workbuddy-plus"], permissions: { actions: "read", administration: "read",
      contents: "write", issues: "write", pull_requests: "write" },
  } });
});

test("refuse app registration or token scope with governance permissions", async () => {
  let calls = 0;
  await assert.rejects(scopedInstallation(() => {
    calls++;
    return { slug: "wbplus-limited", permissions: { ...allowed, administration: "write" } };
  }), /exactly/);
  assert.equal(calls, 1);
  await assert.rejects(scopedInstallation((_, path) => {
    if (path === "/app") return { slug: "wbplus-limited", permissions: allowed };
    if (path.endsWith("/installation")) return {
      id: 42, app_slug: "wbplus-limited", repository_selection: "selected", permissions: allowed,
    };
    return { token: identity.GH_TOKEN, permissions: { ...allowed, workflows: "write" } };
  }), /unexpected permissions/);
});
