// Release gate: novadesk decides whether a plugin has a new version by comparing
// the `version` string in package.json. A shipped-code change that keeps the
// old version is invisible to users, so this gate fails when this branch
// touches lib/, ui/, page/ or index.mjs without changing that string.
//
// It also rejects a version that is *lower* than the base: a branch cut before
// main moved on can declare 0.1.63 while main is already at 0.1.68, and
// "0.1.63 != 0.1.68" used to pass here while silently downgrading what users
// are offered. Equal to main is rejected too -- that number is already released.
//
// Who bumps the version depends on the event, because two branches each
// guessing the next patch used to collide on package.json and force repeated
// rebases and version giveaways:
//
//   pull_request  A branch does NOT bump. The merger assigns the next version on
//                 the branch at the merge point (docs/releasing.md), so a
//                 shipped-code change that leaves the version alone passes
//                 here. A version the branch *does* declare is still checked
//                 for a downgrade or a number main already released.
//   push (main)   The merge commit must carry the version it releases. A merge
//                 that lost that bump has to fail here, not ship silently.
//
// With no event (a local run) the strict main rule applies.
//
//   node scripts/check-version-bump.mjs [--base <git-ref>] [--event <event>]
//
// The base ref comes from --base, then BASE_REF, then GITHUB_BASE_SHA, then
// origin/$GITHUB_BASE_REF, then origin/main. If the checkout is shallow and the
// base is missing, the script fetches that one ref; if it still cannot be
// resolved (for example the first push to a new repository), the gate says so
// and skips instead of inventing a failure.

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { compareVersions } from "./version-order.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const RELEASE_PATTERNS = [/^lib\//, /^ui\//, /^page\//, /^index\.mjs$/];
const ZERO_SHA = /^0+$/;

function git(args, { allowFail = false } = {}) {
  try {
    return execFileSync("git", args, {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    }).trim();
  } catch (error) {
    if (allowFail) return null;
    const detail = String(error?.stderr ?? error?.message ?? "").trim();
    throw new Error(`git ${args.join(" ")} failed${detail ? `: ${detail}` : ""}`);
  }
}

function option(name) {
  const index = process.argv.indexOf(name);
  if (index === -1) return null;
  const value = process.argv[index + 1];
  if (!value || value.startsWith("--")) {
    console.error(`[version-check] ${name} needs a value.`);
    process.exit(2);
  }
  return value;
}

if (process.argv.includes("--help") || process.argv.includes("-h")) {
  console.log("usage: node scripts/check-version-bump.mjs [--base <git-ref>] [--event <event>]");
  process.exit(0);
}

const baseRef =
  option("--base") ||
  process.env.BASE_REF ||
  process.env.GITHUB_BASE_SHA ||
  (process.env.GITHUB_BASE_REF ? `origin/${process.env.GITHUB_BASE_REF}` : "origin/main");

// The event decides who owns the version number. See the header: a pull request
// leaves it to the merger, a push to main must already carry it. --event wins,
// then GITHUB_EVENT_NAME (set by the actions runner); anything else is strict.
const event = option("--event") || process.env.GITHUB_EVENT_NAME || "";
const isPullRequest = event === "pull_request";

function resolveCommit(ref) {
  if (!ref || ZERO_SHA.test(ref)) return null;
  return git(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], { allowFail: true }) || null;
}

// Fetch only the one base ref: a shallow CI checkout is the normal case this
// has to survive. A branch name is tried first, then the ref as given, which
// covers a pull request's base SHA.
function fetchBase(ref) {
  if (!ref || ZERO_SHA.test(ref)) return null;
  const branch = ref.replace(/^refs\/heads\//, "").replace(/^origin\//, "");
  const candidates = [];
  if (branch && !/^[0-9a-f]{7,40}$/i.test(branch)) candidates.push(branch);
  candidates.push(ref);
  for (const candidate of candidates) {
    if (git(["fetch", "--no-tags", "--depth=1", "origin", candidate], { allowFail: true }) === null) {
      continue;
    }
    const commit = resolveCommit("FETCH_HEAD");
    if (commit) return commit;
  }
  return null;
}

let baseCommit = resolveCommit(baseRef);
if (!baseCommit) {
  console.log(`[version-check] base "${baseRef}" is not in this checkout; fetching it from origin...`);
  baseCommit = fetchBase(baseRef);
}
if (!baseCommit) {
  console.warn(
    `[version-check] cannot resolve base "${baseRef}"; skipping the version gate ` +
      "(there is nothing to compare against).",
  );
  process.exit(0);
}

// Compare against the common ancestor, not the base tip: changes main gained
// after this branch diverged are not part of this change and must not make a
// missing bump look acceptable.
function commonAncestor(base) {
  return git(["merge-base", base, "HEAD"], { allowFail: true }) || null;
}

let compare = commonAncestor(baseCommit);
if (!compare) {
  // A depth-1 checkout has the base commit but not the ancestor it shares with
  // HEAD. Deepen once and retry; if that is impossible, compare from the base
  // commit itself rather than skipping the gate.
  git(["fetch", "--no-tags", "--unshallow", "origin"], { allowFail: true });
  compare = commonAncestor(baseCommit) || baseCommit;
}

const changed = new Set(
  git(["diff", "--no-renames", "--name-only", compare, "--"])
    .split("\n")
    .filter(Boolean),
);
// `git diff` does not list untracked files; a new lib/ file must count too.
const untracked = git(["ls-files", "--others", "--exclude-standard"], { allowFail: true }) || "";
for (const file of untracked.split("\n").filter(Boolean)) changed.add(file);

const files = [...changed].map((file) => file.replaceAll("\\", "/"));
const relevant = files
  .filter((file) => RELEASE_PATTERNS.some((pattern) => pattern.test(file)))
  .sort();

let manifest;
try {
  manifest = JSON.parse(readFileSync(resolve(root, "package.json"), "utf8"));
} catch (error) {
  console.error(`[version-check] cannot read package.json: ${error?.message ?? error}`);
  process.exit(2);
}
const current = typeof manifest?.version === "string" ? manifest.version : "";

function versionAt(commit) {
  const raw = git(["show", `${commit}:package.json`], { allowFail: true });
  if (!raw) return "";
  try {
    const parsed = JSON.parse(raw);
    return typeof parsed?.version === "string" ? parsed.version : "";
  } catch {
    return "";
  }
}

// Two different versions matter here, and conflating them was the bug:
//   forkVersion — on the merge-base, i.e. what this branch started from. It
//                 answers "did this branch change the version at all?".
//   mainVersion — on the base tip, i.e. what users have right now. It answers
//                 "is that change actually an update, or a downgrade?".
// A branch opened while main was 0.1.62 that declares 0.1.63 is a bump against
// its fork point but a downgrade once main has reached 0.1.68.
const forkVersion = versionAt(compare);
const mainVersion = versionAt(baseCommit) || forkVersion;

if (!current) {
  console.error("[version-check] package.json has no version string; cannot release this change.");
  process.exit(2);
}

if (!forkVersion) {
  console.log(
    `[version-check] base commit ${compare.slice(0, 12)} has no package.json version; ` +
      "treating this as a first release and passing.",
  );
  process.exit(0);
}

// Only a branch that actually edits the version needs the ordering check.
// A docs-only PR that leaves package.json at its fork-point value is fine even
// when main has moved on: it has no version claim to make.
if (current !== forkVersion) {
  const order = compareVersions(current, mainVersion);
  if (order !== null && order < 0) {
    console.error(
      `[version-check] FAIL: package.json version went backwards: main has ${mainVersion}, ` +
        `this branch declares ${current}.`,
    );
    console.error(
      "This branch was opened before main reached its current version. Rebase onto the " +
        "current main and bump package.json to a version strictly greater than it. " +
        "A version that is merely different from the fork point is not an update.",
    );
    process.exit(1);
  }
  // Equality is its own failure, not a smaller version of the one above. A
  // number main already released has been seen by novadesk: merging this branch
  // would leave users on it with no update at all, and the release script would
  // then refuse to tag v${current} a second time. That is the shape four real
  // branches hit -- each declared the next patch from its own fork point, while
  // main had already shipped it. "Greater than main", not "different from the
  // fork", is the rule that catches it.
  if (order === 0) {
    console.error(
      `[version-check] FAIL: main has already released ${current}; this branch declares the ` +
        "same version, so merging it would ship nothing to anyone already on it.",
    );
    console.error(
      "Rebase onto the current main and declare a version strictly greater than it, e.g. " +
        `the next patch after ${mainVersion}.`,
    );
    process.exit(1);
  }
  if (order === null) {
    console.warn(
      `[version-check] cannot compare "${current}" and "${mainVersion}" as semver; ` +
        "falling back to the plain changed/unchanged check.",
    );
  }
}

if (relevant.length === 0) {
  console.log(
    "[version-check] no release-relevant files changed (lib/, ui/, page/, index.mjs); " +
      "a version bump is not required.",
  );
  process.exit(0);
}

if (current !== forkVersion) {
  console.log(
    `[version-check] OK: ${relevant.length} release-relevant file(s) changed; ` +
      `package.json version ${forkVersion} -> ${current} (main ${mainVersion}).`,
  );
  process.exit(0);
}

// A pull request is expected to leave the version alone: the merger assigns it
// when merging. Only a push to main has to already carry it.
if (isPullRequest) {
  console.log(
    `[version-check] OK (pull_request): ${relevant.length} release-relevant file(s) changed; ` +
      `this branch leaves package.json at ${current}. The merger assigns the released version ` +
      "at the merge point (docs/releasing.md).",
  );
  process.exit(0);
}

console.error(
  `[version-check] FAIL: release-relevant files changed but package.json version is still ${current} ` +
    `(base ${compare.slice(0, 12)} has ${forkVersion}).`,
);
for (const file of relevant) console.error(`  changed: ${file}`);
console.error("");
console.error('novadesk decides whether a plugin has an update by comparing the package.json "version"');
console.error("string. Users will not see this update until the version is bumped.");
console.error("A merge into main must carry the version it releases: the merger assigns that number");
console.error("on the pull request branch before merging (docs/releasing.md).");
process.exit(1);
