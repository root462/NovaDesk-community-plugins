import assert from "node:assert/strict"
import test from "node:test"
import { getScalar, removeScalar, setScalar, unquoteScalar } from "../lib/yaml-edit.mjs"

const ACTIVE = ["model", "profile", "active"]
const SAMPLE = `approval:
  default_mode: auto
migrations:
  dotenv_v0: '2026-09-30T02:50:44Z'
model:
  profile:
    active: user-model
schema_version: 1
tools:
  ask_user:
    inline: true
    timeout_seconds: null
ui:
  chat:
    tool_groups_expanded: false
  locale: zh-Hans
`

test("getScalar finds a nested block-mapping scalar", () => {
  const got = getScalar(SAMPLE, ACTIVE)
  assert.equal(got.found, true)
  assert.equal(got.value, "user-model")
  assert.equal(got.raw, "user-model")
  assert.equal(getScalar(SAMPLE, ["ui", "locale"]).value, "zh-Hans")
  assert.equal(getScalar(SAMPLE, ["model", "profile"]).found, false)
  assert.equal(getScalar(SAMPLE, ["nope", "x"]).found, false)
})

test("unquoteScalar handles quotes and null spellings", () => {
  assert.equal(unquoteScalar("'a b'"), "a b")
  assert.equal(unquoteScalar("'it''s'"), "it's")
  assert.equal(unquoteScalar('"a\\"b"'), 'a"b')
  assert.equal(unquoteScalar("null"), "")
  assert.equal(unquoteScalar("~"), "")
  assert.equal(unquoteScalar("novadesk"), "novadesk")
})

test("setScalar replaces an existing key and keeps the rest byte for byte", () => {
  const out = setScalar(SAMPLE, ACTIVE, "novadesk")
  assert.equal(out, SAMPLE.replace("    active: user-model", "    active: novadesk"))
  assert.equal(getScalar(out, ACTIVE).value, "novadesk")
})

test("setScalar keeps a trailing comment unless one is given", () => {
  const src = "model:\n  profile:\n    active: old # chosen by hand\n"
  const out = setScalar(src, ACTIVE, "novadesk")
  assert.equal(out, "model:\n  profile:\n    active: novadesk # chosen by hand\n")
  const restored = setScalar(out, ACTIVE, "old", { comment: "# chosen by hand" })
  assert.equal(restored, src)
  assert.equal(setScalar(out, ACTIVE, "old", { comment: "" }), "model:\n  profile:\n    active: old\n")
})

test("setScalar refuses a missing or non-scalar key", () => {
  assert.throws(() => setScalar("model: {}\n", ACTIVE, "novadesk"), /not a scalar/)
  assert.throws(() => setScalar("ui:\n  locale: zh\n", ACTIVE, "novadesk"), /not a scalar/)
})

test("removeScalar prunes blocks it leaves empty and keeps siblings", () => {
  assert.equal(
    removeScalar("model:\n  profile:\n    active: ours\nschema_version: 1\n", ACTIVE),
    "schema_version: 1\n"
  )
  assert.equal(
    removeScalar("model:\n  profile:\n    active: ours\n    other: 1\n", ACTIVE),
    "model:\n  profile:\n    other: 1\n"
  )
  assert.equal(
    removeScalar("model:\n  role:\n    session_title: x\n  profile:\n    active: ours\n", ACTIVE),
    "model:\n  role:\n    session_title: x\n"
  )
})

test("removeScalar is a no-op when the key is absent", () => {
  assert.equal(removeScalar(SAMPLE, ["model", "profile", "nope"]), SAMPLE)
})

test("editing keeps CRLF line endings", () => {
  const src = "model:\r\n  profile:\r\n    active: user-model\r\nschema_version: 1\r\n"
  const out = setScalar(src, ACTIVE, "novadesk")
  assert.equal(out, "model:\r\n  profile:\r\n    active: novadesk\r\nschema_version: 1\r\n")
  assert.equal(getScalar(out, ACTIVE).value, "novadesk")
})

test("quoted keys are matched and kept as written", () => {
  const src = "'model':\n  profile:\n    active: old\n"
  const out = setScalar(src, ACTIVE, "novadesk")
  assert.equal(out, "'model':\n  profile:\n    active: novadesk\n")
  assert.equal(getScalar(out, ACTIVE).value, "novadesk")
})
