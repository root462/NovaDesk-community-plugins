import { expect, test } from "bun:test"
import { entryOf, kindOf } from "./tagged-kind.mjs"

// The manifests #1200 lists from dist/tagged.json, cut to what decides.
test("an agent plugin that keeps a module of its own is an agent (#1200)", () => {
  const enhanced = { main: "./control/host.js", novadesk: { agent: "./agent.js" } } // cursor-bridge-enhanced 0.2.17
  const deva = { main: "./index.mjs", novadesk: { agent: "deva.agent.js" } }
  const kiki = { main: "./kiki.host.js", novadesk: { agent: "./kiki.agent.js" } }
  const plain = { novadesk: { agent: "./agent.js" } } // cursor-bridge 0.2.7
  for (const pj of [enhanced, deva, kiki, plain]) expect(kindOf(pj)).toBe("agent")
  // the file it loads is its module, as novadesk's readTagged checks it
  expect(entryOf(kiki, "agent", true)).toBe("./kiki.host.js")
  expect(entryOf(plain, "agent", true)).toBe("./agent.js")
})

test("hooks alone are a hooks plugin, and their file is the one to find", () => {
  const pj = { novadesk: { hooks: "./model-watch.hooks.js" } }
  expect(kindOf(pj)).toBe("hooks")
  expect(entryOf(pj, "hooks", true)).toBe("./model-watch.hooks.js")
})

test("a page stays a page when it also has a module and service", () => {
  for (const mg of [{ middleware: "m.js" }, { hooks: "h.js" }]) {
    expect(kindOf({ main: "index.mjs", novadesk: mg })).toBe("")
    expect(kindOf({ exports: { ".": "./i.mjs" }, novadesk: mg })).toBe("")
  }
  const page = { main: "server/index.mjs", keywords: ["novadesk-page"], novadesk: { page: { file: "page/index.html", service: { port: 3489 } } } }
  expect(kindOf(page)).toBe("page")
  expect(entryOf(page, "page", true)).toBe("server/index.mjs")
  expect(kindOf({ main: "index.mjs" })).toBe("")
  expect(kindOf({ novadesk: { middleware: "m.js" } })).toBe("middleware")
  expect(kindOf({ novadesk: { page: { file: "p.html" } } })).toBe("page")
  // installed from npm, a provider loads npm's index file
  expect(entryOf({ main: "index.mjs" }, "", false)).toBe("index.js")
  expect(entryOf({ exports: { ".": { bun: "./b.mjs" } } }, "", true)).toBe("./b.mjs")
})

test("a page with main needs the novadesk-page keyword", () => {
  const page = { main: "server/index.mjs", novadesk: { page: { file: "page/index.html" } } }
  expect(kindOf(page)).toBe("")
})

test("a privacy model without a module is kind privacy and needs no JS entry", () => {
  const priv = { novadesk: { privacyModels: { command: "./bin/serve", args: ["--stdio"] } } }
  expect(kindOf(priv)).toBe("privacy")
  expect(entryOf(priv, "privacy", true)).toBe("")
  expect(entryOf(priv, "privacy", false)).toBe("")
  expect(kindOf({ main: "index.mjs", novadesk: priv.novadesk })).toBe("")
})
