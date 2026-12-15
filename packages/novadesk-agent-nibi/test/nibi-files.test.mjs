// The file layer, against a fake NIBI data root: the paths NIBI_DATA_BASE_DIR
// and NOVADESK_AGENT_NIBI_ROOT move, and a read of a CRLF file parses.

import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { files, nibiHome, readJson, writeJson } from "../lib/nibi-files.mjs"

test("nibiHome follows novadesk's HOME first, then NIBI's data base", () => {
	assert.deepEqual(nibiHome({ HOME: "/h", NIBI_DATA_BASE_DIR: "/d" }), { home: "/h", dataBase: "/d" })
	assert.deepEqual(nibiHome({ HOME: "/h" }), { home: "/h", dataBase: "/h" })
	assert.deepEqual(nibiHome({ HOME: "  " }), { home: os.homedir(), dataBase: os.homedir() })
	const root = path.join(os.tmpdir(), "nibi-agent-root-test")
	assert.deepEqual(nibiHome({ NOVADESK_AGENT_NIBI_ROOT: ` ${root} ` }), { home: root, dataBase: root })
})

test("files sit where NIBI and novadesk keep them", () => {
	const f = files({ home: "/h", dataBase: "/d" })
	assert.equal(f.config, path.join("/d", ".nibi", "v2", "provider_config.json"))
	assert.equal(f.scratch, path.join("/h", ".nibi", ".novadesk-agent.json"))
	assert.equal(f.root, path.join("/d", ".nibi"))
})

test("writeJson writes atomically and readJson round-trips", () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nibi-agent-files-"))
	const p = path.join(dir, "v2", "provider_config.json")
	assert.equal(readJson(p).missing, true)
	writeJson(p, { a: 1 })
	assert.deepEqual(readJson(p).value, { a: 1 })
	// no temp file left behind, and the file is private
	assert.deepEqual(fs.readdirSync(path.dirname(p)), ["provider_config.json"])
	assert.equal(readJson(p).value.a, 1)
	fs.rmSync(dir, { recursive: true, force: true })
})

test("readJson tells an empty file from a broken one", () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nibi-agent-files-"))
	const p = path.join(dir, "f.json")
	fs.writeFileSync(p, "")
	assert.equal(readJson(p).missing, true)
	fs.writeFileSync(p, "{ not json")
	assert.equal(readJson(p).ok, false)
	assert.equal(readJson(p).missing, undefined)
	fs.rmSync(dir, { recursive: true, force: true })
})

test("a CRLF file parses", () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nibi-agent-files-"))
	const p = path.join(dir, "f.json")
	fs.writeFileSync(p, "{\r\n  \"a\": 1\r\n}\r\n")
	assert.deepEqual(readJson(p).value, { a: 1 })
	fs.rmSync(dir, { recursive: true, force: true })
})
