import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import test from "node:test"
import {
  PROFILE_MARKER,
  applySelection,
  configPaths,
  icodeConfigDir,
  profileFields,
  profileIdFor,
  profilePathFor,
  profileYaml,
  restoreIcode,
  selectionFrom,
} from "../lib/icode-config.mjs"
import { getScalar, setScalar } from "../lib/yaml-edit.mjs"

const ACTIVE_KEY = ["model", "profile", "active"]

function tempCase() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "novadesk-icode-test-"))
  const configDir = path.join(root, "chrys")
  const modelsDir = path.join(configDir, "models")
  fs.mkdirSync(modelsDir, { recursive: true })
  const statePath = path.join(root, "state.json")
  const settings = path.join(configDir, "settings.yaml")
  const originalSettings = [
    "approval:",
    "  default_mode: auto",
    "model:",
    "  profile:",
    "    active: user-model",
    "schema_version: 1",
    "ui:",
    "  locale: zh-Hans",
    "",
  ].join("\n")
  fs.writeFileSync(settings, originalSettings)
  const userProfile = path.join(modelsDir, "user-model.yaml")
  const userProfileText = "id: user-model\nname: User model\nprovider: openai\nmodel_id: user/model\n"
  fs.writeFileSync(userProfile, userProfileText)
  return { root, configDir, modelsDir, statePath, settings, originalSettings, userProfile, userProfileText }
}

function gateway() {
  return { url: "http://127.0.0.1:3425", v1: "http://127.0.0.1:3425/v1", key: "test-key" }
}

function model(id, extra = {}) {
  return { id, name: extra.name ?? `${id} · Display`, context: extra.context ?? 200000, output: extra.output ?? 32000, vision: extra.vision ?? false }
}

function staged(models) {
  return {
    gateway: gateway(),
    models: models.map((m) => ({ id: m.id, name: m.name, context: m.context, output: m.output, images: m.vision })),
  }
}

function profileFiles(dir) {
  return fs.readdirSync(path.join(dir, "models")).sort()
}

test("icodeConfigDir follows iCode's config dir on each platform", () => {
  assert.equal(icodeConfigDir({ platform: "win32", env: { APPDATA: "C:\\Users\\me\\AppData\\Roaming" }, homedir: "C:\\Users\\me" }), path.join("C:\\Users\\me\\AppData\\Roaming", "chrys"))
  assert.equal(icodeConfigDir({ platform: "win32", env: {}, homedir: "C:\\Users\\me" }), path.join("C:\\Users\\me", "AppData", "Roaming", "chrys"))
  assert.equal(icodeConfigDir({ platform: "linux", env: {}, homedir: "/home/me" }), path.join("/home/me", ".chrys"))
  assert.equal(icodeConfigDir({ platform: "darwin", env: {}, homedir: "/Users/me" }), path.join("/Users/me", ".chrys"))
})

test("selectionFrom requires the gateway and a models array, and normalizes each model", () => {
  assert.equal(selectionFrom(null), null)
  assert.equal(selectionFrom({ gateway: gateway(), model: "one" }), null, "staging without models is disconnected")
  assert.equal(selectionFrom({ gateway: { v1: "http://127.0.0.1:3425/v1" }, models: [] }), null, "no key")
  const sel = selectionFrom({
    gateway: gateway(),
    models: [
      { id: "a/b", name: "A · B", context: 0, output: 0, images: true },
      { id: "a/b" },
      { id: "" },
      null,
      { id: "c/d", images: false },
    ],
  })
  assert.equal(sel.gateway.v1, "http://127.0.0.1:3425/v1")
  assert.deepEqual(sel.models.map((m) => m.id), ["a/b", "c/d"])
  assert.equal(sel.models[0].vision, true)
  const none = selectionFrom({ gateway: gateway(), models: [] })
  assert.deepEqual(none.models, [], "connected with nothing ticked stays a selection")
})

test("profileIdFor is deterministic, filename-safe and distinct", () => {
  const a = profileIdFor("provider-a/model-one")
  assert.equal(a, profileIdFor("provider-a/model-one"))
  assert.match(a, /^novadesk-[a-z0-9-]+$/)
  assert.ok(a.length <= 60)
  assert.notEqual(a, profileIdFor("provider-a/model-two"))
  assert.match(profileIdFor("Provider:MODEL / weird:*?"), /^novadesk-[a-z0-9-]+$/)
  assert.match(profileIdFor("///"), /^novadesk-model-[0-9a-f]{8}$/)
})

test("profileFields maps a novadesk model onto an iCode profile with fallbacks", () => {
  const g = gateway()
  const f = profileFields({ id: "p/m", name: "Model Name · P", context: 1048576, output: 384000, vision: true }, g)
  assert.equal(f.id, profileIdFor("p/m"))
  assert.equal(f.name, "NovaDesk · Model Name · P")
  assert.equal(f.provider, "openai")
  assert.equal(f.api_style, "chat_completions")
  assert.equal(f.model_id, "p/m")
  assert.equal(f.max_context_tokens, 1048576)
  assert.equal(f.max_output_tokens, 384000)
  assert.equal(f.base_url, g.v1)
  assert.equal(f.api_key, g.key)
  assert.equal(f.bypass_proxy, true)
  assert.equal(f.stream, true)
  assert.equal(f.vision, true)

  const fallback = profileFields({ id: "x/y", name: "", context: 0, output: 0, vision: false }, g)
  assert.equal(fallback.name, "NovaDesk · x/y")
  assert.equal(fallback.max_context_tokens, 200000)
  assert.equal(fallback.max_output_tokens, 32000)
  assert.equal(fallback.vision, false)

  const small = profileFields({ id: "s/m", name: "Small", context: 50, output: 0, vision: false }, g)
  assert.equal(small.max_context_tokens, 100)
  assert.equal(small.max_output_tokens, 50)
})

test("profileYaml carries the marker and quotes values", () => {
  const yaml = profileYaml({ id: "q/m'x", name: "It's · Q", context: 1000, output: 500, vision: false }, gateway())
  assert.ok(yaml.includes(PROFILE_MARKER))
  assert.ok(yaml.includes("id: novadesk-q-m-x-"))
  assert.ok(yaml.includes("name: 'NovaDesk · It''s · Q'"))
  assert.ok(yaml.includes("base_url: 'http://127.0.0.1:3425/v1'"))
  assert.ok(yaml.endsWith("\n"))
})

test("applySelection writes one profile per ticked model and leaves settings alone", () => {
  const c = tempCase()
  const models = [model("a/one", { context: 128000, output: 8000, vision: true }), model("b/two")]
  const res = applySelection({ configDir: c.configDir, statePath: c.statePath, selection: selectionFrom(staged(models)) })
  assert.equal(res.changed, true)
  const names = profileFiles(c.configDir)
  const ids = models.map((m) => profileIdFor(m.id))
  for (const id of ids) assert.ok(names.includes(`${id}.yaml`))
  assert.ok(names.includes("user-model.yaml"))
  assert.equal(fs.readFileSync(c.settings, "utf8"), c.originalSettings, "active pointer is not switched")
  const text = fs.readFileSync(profilePathFor(c.configDir, ids[0]), "utf8")
  assert.ok(text.includes("model_id: 'a/one'"))
  assert.ok(text.includes("max_context_tokens: 128000"))
  assert.ok(text.includes("max_output_tokens: 8000"))
  assert.ok(text.includes("vision: true"))
  assert.equal(fs.readFileSync(c.userProfile, "utf8"), c.userProfileText)
  const state = JSON.parse(fs.readFileSync(c.statePath, "utf8"))
  assert.deepEqual(Object.keys(state.files).sort(), [...ids].sort())
})

test("applySelection is idempotent", () => {
  const c = tempCase()
  const sel = selectionFrom(staged([model("a/one")]))
  applySelection({ configDir: c.configDir, statePath: c.statePath, selection: sel })
  const again = applySelection({ configDir: c.configDir, statePath: c.statePath, selection: sel })
  assert.equal(again.changed, false)
  assert.deepEqual(again.removed, [])
})

test("changing the ticked models adds the new ones and removes the unticked ones", () => {
  const c = tempCase()
  const one = model("a/one")
  const two = model("b/two")
  const three = model("c/three")
  applySelection({ configDir: c.configDir, statePath: c.statePath, selection: selectionFrom(staged([one, two])) })
  const res = applySelection({ configDir: c.configDir, statePath: c.statePath, selection: selectionFrom(staged([two, three])) })
  assert.equal(res.changed, true)
  const names = profileFiles(c.configDir)
  assert.ok(!names.includes(`${profileIdFor(one.id)}.yaml`))
  assert.ok(names.includes(`${profileIdFor(two.id)}.yaml`))
  assert.ok(names.includes(`${profileIdFor(three.id)}.yaml`))
  assert.deepEqual(res.removed, [profileIdFor(one.id)])
  const state = JSON.parse(fs.readFileSync(c.statePath, "utf8"))
  assert.deepEqual(Object.keys(state.files).sort(), [profileIdFor(two.id), profileIdFor(three.id)].sort())
})

test("updating a model's metadata rewrites its profile", () => {
  const c = tempCase()
  const first = selectionFrom(staged([model("a/one", { name: "Old Name", context: 100000, output: 1000 })]))
  const second = selectionFrom(staged([model("a/one", { name: "New Name", context: 400000, output: 2000, vision: true })]))
  applySelection({ configDir: c.configDir, statePath: c.statePath, selection: first })
  const res = applySelection({ configDir: c.configDir, statePath: c.statePath, selection: second })
  assert.equal(res.changed, true)
  const text = fs.readFileSync(profilePathFor(c.configDir, profileIdFor("a/one")), "utf8")
  assert.ok(text.includes("name: 'NovaDesk · New Name'"))
  assert.ok(text.includes("max_context_tokens: 400000"))
  assert.ok(text.includes("max_output_tokens: 2000"))
  assert.ok(text.includes("vision: true"))
})

test("removing the profile iCode was using puts the previous active pointer back", () => {
  const c = tempCase()
  const one = model("a/one")
  const two = model("b/two")
  applySelection({ configDir: c.configDir, statePath: c.statePath, selection: selectionFrom(staged([one, two])) })
  // User picks novadesk's first model inside iCode.
  fs.writeFileSync(c.settings, setScalar(c.originalSettings, ACTIVE_KEY, profileIdFor(one.id)))
  const res = applySelection({ configDir: c.configDir, statePath: c.statePath, selection: selectionFrom(staged([two])) })
  assert.equal(res.changed, true)
  assert.equal(fs.readFileSync(c.settings, "utf8"), c.originalSettings)
  assert.equal(fs.existsSync(profilePathFor(c.configDir, profileIdFor(one.id))), false)
  assert.equal(fs.existsSync(profilePathFor(c.configDir, profileIdFor(two.id))), true)
})

test("removing a different profile keeps the active one iCode is using", () => {
  const c = tempCase()
  const one = model("a/one")
  const two = model("b/two")
  applySelection({ configDir: c.configDir, statePath: c.statePath, selection: selectionFrom(staged([one, two])) })
  fs.writeFileSync(c.settings, setScalar(c.originalSettings, ACTIVE_KEY, profileIdFor(two.id)))
  applySelection({ configDir: c.configDir, statePath: c.statePath, selection: selectionFrom(staged([two])) })
  assert.equal(getScalar(fs.readFileSync(c.settings, "utf8"), ACTIVE_KEY).value, profileIdFor(two.id))
  restoreIcode({ configDir: c.configDir, statePath: c.statePath })
  assert.equal(fs.readFileSync(c.settings, "utf8"), c.originalSettings)
})

test("connected with nothing ticked removes the profiles it wrote and restores active", () => {
  const c = tempCase()
  applySelection({ configDir: c.configDir, statePath: c.statePath, selection: selectionFrom(staged([model("a/one")])) })
  fs.writeFileSync(c.settings, setScalar(c.originalSettings, ACTIVE_KEY, profileIdFor("a/one")))
  const res = applySelection({ configDir: c.configDir, statePath: c.statePath, selection: selectionFrom(staged([])) })
  assert.equal(res.changed, true)
  assert.deepEqual(profileFiles(c.configDir), ["user-model.yaml"])
  assert.equal(fs.readFileSync(c.settings, "utf8"), c.originalSettings)
  assert.ok(fs.existsSync(c.statePath), "still connected, state kept for later picks")
})

test("restoreIcode removes every profile the plugin wrote and clears state", () => {
  const c = tempCase()
  applySelection({ configDir: c.configDir, statePath: c.statePath, selection: selectionFrom(staged([model("a/one"), model("b/two")])) })
  const res = restoreIcode({ configDir: c.configDir, statePath: c.statePath })
  assert.equal(res.cleared, true)
  assert.equal(res.restored, true)
  assert.deepEqual(profileFiles(c.configDir), ["user-model.yaml"])
  assert.equal(fs.readFileSync(c.settings, "utf8"), c.originalSettings)
  assert.equal(fs.existsSync(c.statePath), false)
  assert.equal(fs.readFileSync(c.userProfile, "utf8"), c.userProfileText)
})

test("restoreIcode puts back a profile file that existed before the plugin took its id", () => {
  const c = tempCase()
  const id = profileIdFor("a/one")
  const file = profilePathFor(c.configDir, id)
  const own = "id: " + id + "\nname: My own profile\n"
  fs.writeFileSync(file, own)
  applySelection({ configDir: c.configDir, statePath: c.statePath, selection: selectionFrom(staged([model("a/one")])) })
  assert.ok(fs.readFileSync(file, "utf8").includes(PROFILE_MARKER))
  restoreIcode({ configDir: c.configDir, statePath: c.statePath })
  assert.equal(fs.readFileSync(file, "utf8"), own)
})

test("restoreIcode leaves an active profile the user chose in iCode alone", () => {
  const c = tempCase()
  applySelection({ configDir: c.configDir, statePath: c.statePath, selection: selectionFrom(staged([model("a/one")])) })
  const other = "other-model"
  const edited = setScalar(c.originalSettings, ACTIVE_KEY, other)
  fs.writeFileSync(c.settings, edited)
  restoreIcode({ configDir: c.configDir, statePath: c.statePath })
  assert.equal(fs.readFileSync(c.settings, "utf8"), edited)
  assert.deepEqual(profileFiles(c.configDir), ["user-model.yaml"])
})

test("a settings.yaml that did not exist stays absent", () => {
  const c = tempCase()
  fs.rmSync(c.settings)
  applySelection({ configDir: c.configDir, statePath: c.statePath, selection: selectionFrom(staged([model("a/one")])) })
  assert.equal(fs.existsSync(c.settings), false)
  restoreIcode({ configDir: c.configDir, statePath: c.statePath })
  assert.equal(fs.existsSync(c.settings), false)
  assert.deepEqual(profileFiles(c.configDir), ["user-model.yaml"])
})

test("a lost state file does not keep a plugin-written profile after disconnect", () => {
  const c = tempCase()
  applySelection({ configDir: c.configDir, statePath: c.statePath, selection: selectionFrom(staged([model("a/one")])) })
  // State lost; reconnect sees the profile already there and adopts it as ours.
  fs.rmSync(c.statePath)
  applySelection({ configDir: c.configDir, statePath: c.statePath, selection: selectionFrom(staged([model("a/one")])) })
  restoreIcode({ configDir: c.configDir, statePath: c.statePath })
  assert.deepEqual(profileFiles(c.configDir), ["user-model.yaml"])
})

test("configPaths points at models/ and settings.yaml", () => {
  const p = configPaths("/tmp/chrys")
  assert.equal(p.modelsDir, path.join("/tmp/chrys", "models"))
  assert.equal(p.settings, path.join("/tmp/chrys", "settings.yaml"))
})
