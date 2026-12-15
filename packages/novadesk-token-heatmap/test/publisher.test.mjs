import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { DEFAULT_CONFIG, getStorePaths, writeSavedToken } from "../src/config.mjs";
import { publishBundle, resetGhTokenCache, resolveAuthToken } from "../src/publisher.mjs";

function makeJsonResponse(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: String(status),
    text: async () => (body === undefined ? "" : JSON.stringify(body)),
  };
}

test("resolveAuthToken respects priority: secret.json > GITHUB_TOKEN > gh auth token > git credential fill", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "novadesk-hm-auth-"));
  const paths = getStorePaths({ stateDir: tmp, novadeskConfigDir: tmp });
  resetGhTokenCache();

  try {
    const rGit = await resolveAuthToken(paths, {
      env: {},
      ghTokenFn: async () => "",
      gitTokenFn: async () => "gho_from_git_cred_5555",
    });
    assert.equal(rGit.source, "git");
    assert.equal(rGit.token, "gho_from_git_cred_5555");

    const rGh = await resolveAuthToken(paths, {
      env: {},
      ghTokenFn: async () => "gho_from_cli_123456",
      gitTokenFn: async () => "gho_from_git_cred_5555",
    });
    assert.equal(rGh.source, "gh");
    assert.equal(rGh.token, "gho_from_cli_123456");

    const rEnv = await resolveAuthToken(paths, {
      env: { GITHUB_TOKEN: "ghp_from_env_987654" },
      ghTokenFn: async () => "gho_from_cli_123456",
      gitTokenFn: async () => "gho_from_git_cred_5555",
    });
    assert.equal(rEnv.source, "env");
    assert.equal(rEnv.token, "ghp_from_env_987654");

    writeSavedToken(paths, "github_pat_saved_abcdef1234");
    const rSec = await resolveAuthToken(paths, {
      env: { GITHUB_TOKEN: "ghp_from_env_987654" },
      ghTokenFn: async () => "gho_from_cli_123456",
      gitTokenFn: async () => "gho_from_git_cred_5555",
    });
    assert.equal(rSec.source, "secret");
    assert.equal(rSec.token, "github_pat_saved_abcdef1234");
    assert.equal(rSec.hint, "github_pat_…1234");
  } finally {
    resetGhTokenCache();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("publishBundle hard-blocks forceOrphan on main, master, and output branches", async () => {
  const files = new Map([["heatmap-dark.svg", "<svg/>"]]);
  for (const branch of ["main", "master", "output"]) {
    await assert.rejects(
      publishBundle(
        { ...DEFAULT_CONFIG, repo: "alice/alice", branch, forceOrphan: true },
        files,
        null,
        { token: "ghp_test_token_12345" }
      ),
      /protected branch/i
    );
  }
});

test("publishBundle creates orphan branch with parents:[] when ref does not yet exist", async () => {
  const calls = [];
  let blobIdx = 0;
  const mockFetch = async (url, init) => {
    const u = new URL(url);
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ method: init.method, path: u.pathname, body });

    if (init.method === "POST" && u.pathname.endsWith("/git/blobs")) {
      return makeJsonResponse(201, { sha: `blob_${++blobIdx}` });
    }
    if (init.method === "POST" && u.pathname.endsWith("/git/trees")) {
      assert.equal(body.base_tree, undefined);
      return makeJsonResponse(201, { sha: "tree_1" });
    }
    if (init.method === "POST" && u.pathname.endsWith("/git/commits")) {
      assert.deepEqual(body.parents, []);
      return makeJsonResponse(201, { sha: "commit_orphan_1" });
    }
    if (init.method === "PATCH" && u.pathname.endsWith("/git/refs/heads/novadesk-heatmap")) {
      return makeJsonResponse(422, { message: "Reference does not exist" });
    }
    if (init.method === "POST" && u.pathname.endsWith("/git/refs")) {
      assert.equal(body.ref, "refs/heads/novadesk-heatmap");
      assert.equal(body.sha, "commit_orphan_1");
      return makeJsonResponse(201, { ref: body.ref });
    }
    throw new Error(`Unexpected request: ${init.method} ${u.pathname}`);
  };

  const files = new Map([
    ["heatmap-dark.svg", "<svg>dark</svg>"],
    ["heatmap-light.svg", "<svg>light</svg>"],
  ]);
  const res = await publishBundle(
    { ...DEFAULT_CONFIG, repo: "alice/alice", branch: "novadesk-heatmap", forceOrphan: true },
    files,
    null,
    { token: "ghp_test_token_12345", fetch: mockFetch }
  );

  assert.equal(res.commitSha, "commit_orphan_1");
  assert.equal(res.branchCreated, true);
  assert.equal(res.mode, "orphan");
  assert.equal(calls.filter((c) => c.path.endsWith("/git/blobs")).length, 2);
});

test("publishBundle incremental mode uses base_tree and prunes ONLY stale known heatmap-*.svg inside dir", async () => {
  let capturedTreeBody = null;
  let capturedCommitBody = null;
  let blobIdx = 0;

  const mockFetch = async (url, init) => {
    const u = new URL(url);
    const body = init.body ? JSON.parse(init.body) : null;

    if (init.method === "GET" && u.pathname.endsWith("/git/ref/heads/main")) {
      return makeJsonResponse(200, { object: { sha: "head_commit_0" } });
    }
    if (init.method === "GET" && u.pathname.endsWith("/git/commits/head_commit_0")) {
      return makeJsonResponse(200, { tree: { sha: "head_tree_0" } });
    }
    if (init.method === "POST" && u.pathname.endsWith("/git/blobs")) {
      return makeJsonResponse(201, { sha: `blob_${++blobIdx}` });
    }
    if (init.method === "GET" && u.pathname.endsWith("/git/trees/head_tree_0")) {
      return makeJsonResponse(200, {
        tree: [
          { path: "README.md", type: "blob", sha: "keep_root" },
          { path: "stats/custom.svg", type: "blob", sha: "keep_user_svg" },
          { path: "stats/heatmap-cost-dark.svg", type: "blob", sha: "stale_cost" },
          { path: "stats/heatmap-dark.svg", type: "blob", sha: "old_dark" },
        ],
      });
    }
    if (init.method === "POST" && u.pathname.endsWith("/git/trees")) {
      capturedTreeBody = body;
      return makeJsonResponse(201, { sha: "tree_new" });
    }
    if (init.method === "POST" && u.pathname.endsWith("/git/commits")) {
      capturedCommitBody = body;
      return makeJsonResponse(201, { sha: "commit_inc_1" });
    }
    if (init.method === "PATCH" && u.pathname.endsWith("/git/refs/heads/main")) {
      assert.equal(body.force, false);
      return makeJsonResponse(200, { ref: "refs/heads/main" });
    }
    throw new Error(`Unexpected request: ${init.method} ${u.pathname}`);
  };

  const files = new Map([["stats/heatmap-dark.svg", "<svg>new</svg>"]]);
  const res = await publishBundle(
    { ...DEFAULT_CONFIG, repo: "alice/alice", branch: "main", dir: "stats", forceOrphan: false },
    files,
    null,
    { token: "ghp_test_token_12345", fetch: mockFetch }
  );

  assert.equal(res.mode, "incremental");
  assert.equal(capturedTreeBody.base_tree, "head_tree_0");
  assert.deepEqual(capturedCommitBody.parents, ["head_commit_0"]);

  const deletions = capturedTreeBody.tree.filter((e) => e.sha === null).map((e) => e.path);
  assert.deepEqual(deletions, ["stats/heatmap-cost-dark.svg"]);
});

test("publishBundle bootstraps empty repository on 409", async () => {
  let empty = true;
  let bootstrapped = false;
  const mockFetch = async (url, init) => {
    const u = new URL(url);
    if (init.method === "POST" && u.pathname.endsWith("/git/blobs")) {
      if (empty) return makeJsonResponse(409, { message: "Git Repository is empty." });
      return makeJsonResponse(201, { sha: "blob_ok" });
    }
    if (init.method === "PUT" && u.pathname.includes("/contents/")) {
      empty = false;
      bootstrapped = true;
      return makeJsonResponse(201, { commit: { sha: "boot_sha" } });
    }
    if (init.method === "POST" && u.pathname.endsWith("/git/trees")) {
      return makeJsonResponse(201, { sha: "tree_ok" });
    }
    if (init.method === "POST" && u.pathname.endsWith("/git/commits")) {
      return makeJsonResponse(201, { sha: "commit_ok" });
    }
    if (init.method === "PATCH" && u.pathname.includes("/git/refs/heads/")) {
      return makeJsonResponse(200, {});
    }
    throw new Error(`Unexpected: ${init.method} ${u.pathname}`);
  };

  const res = await publishBundle(
    { ...DEFAULT_CONFIG, repo: "alice/empty", branch: "novadesk-heatmap", forceOrphan: true },
    new Map([["heatmap-dark.svg", "<svg/>"]]),
    null,
    { token: "ghp_test_token_12345", fetch: mockFetch }
  );
  assert.equal(bootstrapped, true);
  assert.equal(res.commitSha, "commit_ok");
});
