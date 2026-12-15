// Every file this plugin touches, in one place, so a test can point them at a
// temporary folder and nothing else has to know where WorkBuddy lives.
import os from 'node:os'
import path from 'node:path'

export function workbuddyPaths(home = os.homedir()) {
  const dir = path.join(home, '.workbuddy')
  return {
    home,
    dir,
    // WorkBuddy's own model catalogue. It is the app's file, not novadesk's: only
    // entries this plugin made are ever written, changed or taken out.
    models: path.join(dir, 'models.json'),
    // novadesk's file, written by connect() in workbuddy.agent.js.
    connection: path.join(dir, 'novadesk-local.json'),
    // What this plugin made in models.json, and what it replaced.
    ledger: path.join(dir, 'novadesk-local-managed.json'),
    // What the last sync did, for `novadesk-workbuddy status` and for a bug report.
    status: path.join(dir, 'novadesk-local-status.json'),
  }
}