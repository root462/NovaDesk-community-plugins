// CI check for pull requests: a change to what ships must bump the version and add a changelog entry.
// Usage: bun scripts/check-version.mjs <base-ref>   (e.g. origin/main)
import { execFileSync } from "node:child_process";
import fs from "node:fs";

const base = process.argv[2] || "origin/main";
const git = (...a) => execFileSync("git", a, { encoding: "utf8" });
const SHIPPED = /^(index\.mjs|hooks\.mjs|page\/|src\/)/;

const parse = (v) => v.split(".").map(Number);
const newer = (a, b) => { const x = parse(a), y = parse(b); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i]; return false; };

const head = JSON.parse(fs.readFileSync("package.json", "utf8")).version;
const before = JSON.parse(git("show", `${base}:package.json`)).version;
const changed = git("diff", "--name-only", `${base}...HEAD`).split("\n").filter(Boolean);
const shipped = changed.filter((f) => SHIPPED.test(f));
const errors = [];

if (!/^\d+\.\d+\.\d+$/.test(head)) errors.push(`package.json version "${head}" is not x.y.z`);
if (head !== before && !newer(head, before)) errors.push(`version ${head} is not newer than ${before}`);
if (shipped.length && head === before) errors.push(`these files ship to users but the version is still ${before}: ${shipped.join(", ")}`);
if (head !== before) {
  for (const f of ["CHANGELOG.md", "CHANGELOG.zh-CN.md"]) {
    if (!fs.readFileSync(f, "utf8").includes(`## [${head}]`)) errors.push(`${f} has no "## [${head}]" entry`);
  }
}
if (errors.length) {
  console.error("Version check failed (see CONTRIBUTING.md, Versions and releases):\n- " + errors.join("\n- "));
  process.exit(1);
}
console.log(head === before ? `version unchanged (${head}); nothing shipped changed` : `version ${before} -> ${head}, changelog entries present`);
