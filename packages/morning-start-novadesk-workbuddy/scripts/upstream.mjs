// Upstream ledger: what novadesk-community/plugins has for packages/workbuddy
// after the commit this package started from, and what it changed.
//
//   node scripts/upstream.mjs            # what upstream has that we don't
//   node scripts/upstream.mjs --json     # the same, machine-readable
//
// The GitHub API without a token answers 60 requests an hour; with
// GITHUB_TOKEN set it answers 5,000.
const BASE = "b9792be6201d73022b6aa93d8a5c230f4ac936a4"
const REPO = "novadesk-community/plugins"
const PATH = "packages/workbuddy"

const headers = {
  accept: "application/vnd.github+json",
  "user-agent": "novadesk-workbuddy-upstream-check",
  ...(process.env.GITHUB_TOKEN ? { authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {}),
}

async function api(path) {
  const res = await fetch(`https://api.github.com/repos/${REPO}${path}`, { headers })
  if (!res.ok) throw new Error(`GET ${path}: ${res.status} ${await res.text()}`)
  return res.json()
}

const commits = await api(`/commits?path=${PATH}&per_page=40`)
const newer = commits.filter((c) => c.sha !== BASE && new Date(c.commit.committer.date) > new Date("2026-12-07T04:26:56Z"))

// the version each commit shipped, from its subject line ("workbuddy 0.2.59: …")
const versionOf = (message) => message.match(/workbuddy\s+(\d+\.\d+\.\d+)/)?.[1] ?? null
const summaryOf = (message) => message.split("\n")[0].replace(/^workbuddy\s+\d+\.\d+\.\d+:\s*/, "")

const ledger = []
for (const commit of newer) {
  const detail = await api(`/commits/${commit.sha}`)
  const files = (detail.files ?? []).map((f) => ({
    path: f.filename,
    added: f.additions,
    removed: f.deletions,
  }))
  ledger.push({
    sha: commit.sha,
    date: commit.commit.committer.date,
    version: versionOf(commit.commit.message),
    summary: summaryOf(commit.commit.message),
    files,
  })
}

const ours = JSON.parse(await (await import("node:fs/promises")).readFile(new URL("../upstream.json", import.meta.url), "utf8"))
const known = new Set(ours.pending.map((p) => p.sha))
const fresh = ledger.filter((entry) => !known.has(entry.sha))

if (process.argv.includes("--json")) {
  console.log(JSON.stringify({ base: BASE, upstream: ledger, new: fresh }, null, 2))
} else {
  console.log(`upstream ${REPO}/${PATH} after ${BASE.slice(0, 7)}:`)
  for (const entry of ledger) {
    const mark = known.has(entry.sha) ? " " : "*"
    console.log(`${mark} ${entry.sha.slice(0, 7)} ${entry.date.slice(0, 10)} ${entry.version ?? "?"}  ${entry.summary}`)
    for (const file of entry.files) console.log(`      ${file.path}  +${file.added} -${file.removed}`)
  }
  console.log(fresh.length ? `\n${fresh.length} not in upstream.json yet.` : "\nupstream.json is up to date.")
}
