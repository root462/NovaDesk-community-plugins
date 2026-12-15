import { execFileSync } from "node:child_process";
import { sign } from "node:crypto";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const maintenanceRepo = "sabercomo/novadesk-workbuddy-plus";
const permissions = Object.freeze({
  actions: "read", administration: "read", contents: "write", issues: "write", pull_requests: "write",
});
const installationToken = /^ghs_[a-zA-Z0-9_.-]+$/;
const bot = /^[a-z0-9-]+\[bot\]$/;

function need(ok, reason) {
  if (!ok) throw new Error(reason);
}

export function assertAppCredentials(env, getInstallation) {
  need(installationToken.test(env.GH_TOKEN ?? "") && bot.test(env.WBPLUS_MAINTENANCE_APP_BOT ?? ""),
    "maintenance requires a scoped GitHub App installation token; no personal login fallback");
  const installation = getInstallation();
  need(installation?.total_count === 1 && installation.repositories?.length === 1
    && installation.repositories[0].full_name === maintenanceRepo,
  "GitHub App token is not limited to WorkBuddy Plus");
  return env.WBPLUS_MAINTENANCE_APP_BOT;
}

function exactPermissions(actual) {
  return actual && Object.entries(permissions).every(([key, level]) => actual[key] === level)
    && Object.keys(actual).every(key => key in permissions || (key === "metadata" && actual[key] === "read"));
}

export async function scopedInstallation(request) {
  const app = await request("GET", "/app");
  need(typeof app.slug === "string" && bot.test(app.slug + "[bot]") && exactPermissions(app.permissions),
    "GitHub App registration must have exactly the maintenance permissions");
  const installation = await request("GET", "/repos/" + maintenanceRepo + "/installation");
  need(Number.isSafeInteger(installation.id) && installation.id > 0 && installation.app_slug === app.slug
    && installation.repository_selection === "selected" && !installation.suspended_at
    && exactPermissions(installation.permissions), "GitHub App installation has unexpected permissions or scope");
  const token = await request("POST", "/app/installations/" + installation.id + "/access_tokens",
    { repositories: [maintenanceRepo.split("/")[1]], permissions });
  need(installationToken.test(token.token ?? "") && exactPermissions(token.permissions),
    "GitHub returned a token with unexpected permissions");
  return { GH_TOKEN: token.token, WBPLUS_MAINTENANCE_APP_BOT: app.slug + "[bot]" };
}

async function main([bin, ...args]) {
  const { WBPLUS_GITHUB_APP_ID: appId, WBPLUS_GITHUB_APP_KEY_FILE: keyFile, GH_TOKEN: _gh,
    GITHUB_TOKEN: _github, GH_ENTERPRISE_TOKEN: _ghe, GITHUB_ENTERPRISE_TOKEN: _enterprise, ...env } = process.env;
  need(bin && /^[1-9]\d*$/.test(appId ?? "") && keyFile,
    "usage: set WBPLUS_GITHUB_APP_ID and WBPLUS_GITHUB_APP_KEY_FILE in the isolated runner; then run maintenance-auth.mjs COMMAND");
  const now = Math.floor(Date.now() / 1000);
  const encode = o => Buffer.from(JSON.stringify(o)).toString("base64url");
  const payload = encode({ alg: "RS256", typ: "JWT" }) + "." + encode({ iat: now - 60, exp: now + 480, iss: appId });
  const jwt = payload + "." + sign("RSA-SHA256", Buffer.from(payload), readFileSync(keyFile)).toString("base64url");
  const request = async (method, path, body) => {
    const response = await fetch("https://api.github.com" + path, {
      method, redirect: "error", signal: AbortSignal.timeout(15_000),
      headers: { Authorization: "Bearer " + jwt, Accept: "application/vnd.github+json", "Content-Type": "application/json",
        "X-GitHub-Api-Version": "2022-11-28" },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    need(response.ok, "GitHub App authentication failed (HTTP " + response.status + ")");
    return response.json();
  };
  const auth = await scopedInstallation(request);
  execFileSync(bin, args, { stdio: "inherit", env: { ...env, ...auth, GH_HOST: "github.com" } });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { await main(process.argv.slice(2)); }
  catch (e) {
    console.error(e.status != null || e.code ? "maintenance authorization or child process failed" : e.message);
    process.exitCode = 1;
  }
}
