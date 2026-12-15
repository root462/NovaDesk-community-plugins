#!/usr/bin/env node
// novadesk-workbuddy — what the sync did, and the two things it cannot fix itself.
//
//   novadesk-workbuddy setup     where WorkBuddy's files are, and what state they are in
//   novadesk-workbuddy status    what the last sync did (the file novadesk reads too)
//   novadesk-workbuddy models    the entries this plugin made in models.json
//   novadesk-workbuddy sync      sync once now, instead of waiting for the next tick
//   novadesk-workbuddy restore   take this plugin's entries back out of models.json
import fs from 'node:fs'
import { restoreOnce, syncOnce, workbuddyPaths } from './src/sync.mjs'

const command = process.argv[2] || 'status'
const paths = workbuddyPaths()

switch (command) {
  case 'setup': {
    const status = readText(paths.status)
    const ledger = readText(paths.ledger)
    const ours = Object.keys(ledger?.entries ?? {})
    console.log(`WorkBuddy data folder: ${paths.dir}  ${fs.existsSync(paths.dir) ? '' : '(missing: is WorkBuddy installed?)'}`)
    for (const [label, file] of [['models.json (WorkBuddy)', paths.models], ['connection (novadesk)', paths.connection], ['ledger (this plugin)', paths.ledger]]) {
      console.log(`  ${label.padEnd(22)} ${fs.existsSync(file) ? 'present' : 'missing'}  ${file}`)
    }
    console.log(`last sync: ${status ? `${status.state} at ${status.at}, ${status.offered ?? 0} offered, ${status.entries ?? 0} in the file` : 'never'}`)
    console.log(`entries this plugin made: ${ours.length}`)
    console.log('')
    console.log('next:')
    console.log('  1. novadesk → Agents → WorkBuddy (NovaDesk): switch it on')
    console.log('  2. reopen WorkBuddy\'s model menu (or restart WorkBuddy)')
    break
  }
  case 'status': {
    print('status', readText(paths.status) ?? { state: 'never synced', paths })
    break
  }
  case 'models': {
    const ledger = readText(paths.ledger)
    const entries = readModels()
    print('models', {
      file: paths.models,
      ours: Object.keys(ledger?.entries ?? {}).map(id => ({ id, name: entries.find(entry => entry?.id === id)?.name })),
      count: entries.length,
    })
    break
  }
  case 'sync': {
    print('sync', syncOnce({ paths }))
    break
  }
  case 'restore': {
    print('restore', restoreOnce({ paths }))
    break
  }
  default: {
    console.error('Usage: novadesk-workbuddy setup|status|models|sync|restore')
    process.exitCode = 1
  }
}

function readText(file) {
  try {
    const text = fs.readFileSync(file, 'utf8')
    return JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text)
  } catch {
    return null
  }
}

function readModels() {
  const doc = readText(paths.models)
  if (Array.isArray(doc)) return doc
  if (Array.isArray(doc?.models)) return doc.models
  return []
}

function print(label, value) {
  console.log(`${label}:`)
  console.log(JSON.stringify(value, null, 2))
}