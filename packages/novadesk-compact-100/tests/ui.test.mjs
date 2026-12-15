import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { JSDOM } from "jsdom";
import { createSettingsPage } from "../ui/app.mjs";
import { smallRule } from "./fixtures.mjs";

async function page(t, { options = {}, providers = [{ id: "limited", name: "有限轮数供应商" }],
  panel = false, getError, readError, saveError } = {}) {
  const html = await readFile(new URL(panel ? "../ui/provider.html" : "../ui/index.html", import.meta.url), "utf8");
  const dom = new JSDOM(html, { url: "https://novadesk.test/_novadesk/plugin/test/" });
  t.after(() => dom.window.close());
  const store = { options: structuredClone(options), saves: 0 };
  const bridge = {
    ready: Promise.resolve(), context: panel ? { provider: { id: "limited", name: "有限轮数供应商" } } : {},
    theme: { dark: false, lang: "zh", tokens: {} }, onAction() {},
    read: async name => { assert.equal(name, "providers:list"); if (readError) throw readError; return structuredClone(providers); },
    options: {
      get: async () => { if (getError) throw getError; return structuredClone(store.options); },
      set: async value => { if (saveError) throw saveError; store.options = structuredClone(value); store.saves++; return structuredClone(value); },
    },
  };
  await createSettingsPage(dom.window.document, bridge);
  return { document: dom.window.document, window: dom.window, store };
}

function input(window, element, value) {
  if (element.type === "checkbox") element.checked = value;
  else element.value = String(value);
  element.dispatchEvent(new window.Event("input", { bubbles: true }));
  element.dispatchEvent(new window.Event("change", { bubbles: true }));
}

async function settle() {
  for (let i = 0; i < 4; i++) await new Promise(resolve => setImmediate(resolve));
}

test("adds a real supplier rule and persists its configured threshold", async t => {
  const { document, window, store } = await page(t);
  document.querySelector("#show-add").click();
  input(window, document.querySelector("#provider-picker"), "limited");
  document.querySelector("#add-rule").click();
  const card = document.querySelector('[data-provider-id="limited"]');
  assert.ok(card);
  assert.equal(card.querySelector("h3").textContent, "有限轮数供应商");
  input(window, card.querySelector('[data-field="threshold"]'), 80);
  document.querySelector("#save").click();
  await settle();
  assert.equal(store.options.rules[0].providerId, "limited");
  assert.equal(store.options.rules[0].threshold, 80);
  assert.equal(store.options.rules[0].keepRecent, 6);
  assert.ok(document.querySelector("#status").textContent.includes("已保存"));
});

test("a manually added route defaults to native protection without additional settings", async t => {
  const { document, window, store } = await page(t);
  document.querySelector("#show-add").click();
  input(window, document.querySelector("#target-kind"), "route");
  input(window, document.querySelector("#route-id"), "group/protected-route");
  document.querySelector("#add-rule").click();
  const card = document.querySelector('[data-provider-id="group/protected-route"]');
  assert.ok(card);
  assert.equal(card.querySelector('input[value="native"]').checked, true);
  assert.equal(card.querySelector('input[value="archive"]').disabled, true);
  input(window, card.querySelector('[data-field="threshold"]'), 80);
  document.querySelector("#save").click();
  await settle();
  assert.equal(store.options.rules[0].providerId, "group/protected-route");
  assert.equal(store.options.rules[0].mode, "native");
  assert.equal(store.options.rules[0].threshold, 80);
});

test("rejects an invalid threshold without losing the edited value", async t => {
  const { document, window, store } = await page(t, { options: { rules: [smallRule] } });
  const field = document.querySelector('[data-field="threshold"]');
  input(window, field, 0);
  document.querySelector("#save").click();
  await settle();
  assert.equal(store.saves, 0);
  assert.equal(field.value, "0");
  assert.equal(field.getAttribute("aria-invalid"), "true");
  assert.equal(document.querySelector("#error-summary").hidden, false);
});

test("a provider panel is a read-only overview, including synthetic edit and save events", async t => {
  const { document, window, store } = await page(t, { panel: true,
    options: { enabled: true, customOption: "keep", rules: [smallRule, { ...smallRule, providerId: "other", threshold: 70 }] } });
  assert.equal(document.querySelectorAll("[data-provider-id]").length, 1);
  assert.equal(document.querySelector("#settings-controls").disabled, true);
  assert.equal(document.querySelector("#save").hidden, true);
  input(window, document.querySelector('[data-field="threshold"]'), 8);
  document.querySelector("#save").dispatchEvent(new window.Event("click"));
  document.querySelector('[data-action="remove"]').dispatchEvent(new window.Event("click"));
  await settle();
  assert.equal(store.saves, 0);
  assert.equal(store.options.rules.find(rule => rule.providerId === "limited").threshold, 4);
  assert.equal(document.querySelectorAll("[data-provider-id]").length, 1);
  assert.ok(document.querySelector("#save-hint").textContent.includes("只读"));
  assert.equal(store.options.customOption, "keep");
});

test("an empty provider panel cannot add or save a rule", async t => {
  const { document, window, store } = await page(t, { panel: true });
  document.querySelector("#empty-add").dispatchEvent(new window.Event("click"));
  document.querySelector("#add-rule").dispatchEvent(new window.Event("click"));
  document.querySelector("#save").dispatchEvent(new window.Event("click"));
  await settle();
  assert.equal(store.saves, 0);
  assert.equal(document.querySelectorAll("[data-provider-id]").length, 0);
  assert.equal(document.querySelector("#empty-add").hidden, true);
});

test("the full settings page merges changes already saved before its latest read", async t => {
  const { document, window, store } = await page(t, { options: { enabled: true, customOption: "keep",
    rules: [smallRule, { ...smallRule, providerId: "other", threshold: 70 }] } });
  input(window, document.querySelector('[data-provider-id="limited"] [data-field="threshold"]'), 8);
  store.options.rules[1].threshold = 60;
  document.querySelector("#save").click();
  await settle();
  assert.equal(store.options.rules.find(rule => rule.providerId === "limited").threshold, 8);
  assert.equal(store.options.rules.find(rule => rule.providerId === "other").threshold, 60);
  assert.equal(store.options.customOption, "keep");
});

test("removing one supplier preserves other rules", async t => {
  const { document, store } = await page(t, { options: { rules: [smallRule, { ...smallRule, providerId: "other" }] } });
  document.querySelector('[data-provider-id="limited"] [data-action="remove"]').click();
  document.querySelector("#save").click();
  await settle();
  assert.deepEqual(store.options.rules.map(rule => rule.providerId), ["other"]);
});

test("a failed supplier read still permits manual ids", async t => {
  const { document, window, store } = await page(t, { readError: new Error("not supported") });
  document.querySelector("#show-add").click();
  input(window, document.querySelector("#manual-provider"), "manual-relay");
  document.querySelector("#add-rule").click();
  document.querySelector("#save").click();
  await settle();
  assert.equal(store.options.rules[0].providerId, "manual-relay");
  assert.ok(document.querySelector("#provider-read-status").textContent.includes("ID"));
});

test("a failed options read cannot overwrite the existing configuration", async t => {
  const { document, store } = await page(t, { getError: new Error("bridge unavailable") });
  assert.equal(document.querySelector("#settings-controls").disabled, true);
  assert.equal(document.querySelector("#save").disabled, true);
  assert.ok(document.querySelector("#status").textContent.includes("读取"));
  assert.equal(store.saves, 0);
});

test("a failed save retains the draft and gives a visible error", async t => {
  const { document, window, store } = await page(t, { options: { rules: [smallRule] }, saveError: new Error("write unavailable") });
  const field = document.querySelector('[data-field="threshold"]');
  input(window, field, 8);
  document.querySelector("#save").click();
  await settle();
  assert.equal(field.value, "8");
  assert.equal(store.options.rules[0].threshold, 4);
  assert.ok(document.querySelector("#status").textContent.includes("保存失败"));
  assert.equal(document.querySelector("#save").disabled, false);
});

test("supplier names render as text, not executable markup", async t => {
  const name = '<img src="x" onerror="alert(1)">超长供应商名称';
  const { document } = await page(t, { providers: [{ id: "limited", name }], options: { rules: [smallRule] } });
  assert.equal(document.querySelector("[data-provider-id] h3").textContent, name);
  assert.equal(document.querySelector("[data-provider-id] img"), null);
});

test("rules offer only mode and threshold, keeping native compatibility settings internal", async t => {
  const { document, window, store } = await page(t, { options: { rules: [smallRule] } });
  const modes = [...document.querySelectorAll('input[type="radio"][data-field="mode"]')];
  assert.deepEqual(modes.map(option => option.value), ["archive", "native"]);
  assert.equal(modes[0].checked, true);
  assert.equal(modes[0].name, modes[1].name);
  assert.equal(document.querySelector("#summary-details"), null);
  assert.equal(document.querySelector("#json-preview"), null);
  assert.equal(document.querySelector('[data-field="keepRecent"]'), null);
  assert.equal(document.querySelector('[data-field="resetSession"]'), null);
  assert.equal(document.querySelector('[data-field="nativeSignalTokens"]'), null);
  assert.equal(document.querySelector(".native-settings"), null);
  modes[1].click();
  assert.equal(modes[0].checked, false);
  assert.equal(modes[1].checked, true);
  assert.ok(document.querySelector(".rule-hint").textContent.includes("Claude Code"));
  input(window, document.querySelector('[data-field="threshold"]'), 2);
  document.querySelector("#save").click();
  await settle();
  assert.equal(store.saves, 1);
  assert.equal(store.options.rules[0].mode, "native");
  assert.equal(store.options.rules[0].threshold, 2);
  assert.equal(store.options.rules[0].nativeSignalTokens, 2000000);
  assert.equal(store.options.summarizer, undefined);
  document.querySelector('input[data-field="mode"][value="archive"]').click();
  document.querySelector("#save").click();
  await settle();
  assert.equal(store.options.rules[0].mode, "archive");
  assert.equal(store.options.rules[0].keepRecent, 1);
});

test("lowering the visible threshold manages hidden retention and preserves legacy compatibility settings", async t => {
  const { document, window, store } = await page(t, { options: { rules: [{
    ...smallRule, threshold: 90, keepRecent: 6, resetSession: false, nativeSignalTokens: 3000000,
  }] } });
  input(window, document.querySelector('[data-field="threshold"]'), 2);
  document.querySelector("#save").click();
  await settle();
  assert.equal(store.saves, 1);
  assert.equal(store.options.rules[0].keepRecent, 1);
  assert.equal(store.options.rules[0].resetSession, false);
  assert.equal(store.options.rules[0].nativeSignalTokens, 3000000);
});

test("changing modes prepares previously unused hidden fields without exposing extra controls", async t => {
  const { document, window, store } = await page(t, { options: { rules: [{
    ...smallRule, mode: "native", keepRecent: null, resetSession: null,
  }] } });
  document.querySelector('input[data-field="mode"][value="archive"]').click();
  input(window, document.querySelector('[data-field="threshold"]'), 2);
  document.querySelector("#save").click();
  await settle();
  assert.equal(store.saves, 1);
  assert.equal(store.options.rules[0].keepRecent, 1);
  assert.equal(store.options.rules[0].resetSession, true);
});

test("canceling supplier addition preserves rules and returns focus to its trigger", async t => {
  const { document, window, store } = await page(t, { options: { rules: [smallRule] } });
  document.querySelector("#show-add").click();
  input(window, document.querySelector("#provider-picker"), "__manual__");
  input(window, document.querySelector("#manual-provider"), "not-added");
  const cancel = document.querySelector("#cancel-add");
  assert.ok(cancel);
  cancel.click();
  assert.equal(document.querySelector("#add-panel").hidden, true);
  assert.equal(document.querySelector("#show-add").getAttribute("aria-expanded"), "false");
  assert.equal(document.activeElement.id, "show-add");
  assert.equal(document.querySelectorAll("[data-provider-id]").length, 1);
  assert.equal(store.saves, 0);
  document.querySelector("#show-add").click();
  assert.equal(document.querySelector("#manual-provider").value, "not-added");
  document.querySelector("#provider-picker").dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  assert.equal(document.querySelector("#add-panel").hidden, true);
});

test("undoing a removed rule restores its complete draft and ordering", async t => {
  const { document, window, store } = await page(t, { options: { rules: [smallRule, { ...smallRule, providerId: "other" }] } });
  input(window, document.querySelector('[data-provider-id="limited"] [data-field="threshold"]'), 8);
  document.querySelector('[data-provider-id="limited"] [data-action="remove"]').click();
  assert.equal(document.querySelector('[data-provider-id="limited"]'), null);
  const undo = document.querySelector("#undo-remove");
  assert.ok(undo);
  assert.equal(undo.hidden, false);
  undo.click();
  assert.deepEqual([...document.querySelectorAll("[data-provider-id]")].map(card => card.dataset.providerId), ["limited", "other"]);
  assert.equal(document.querySelector('[data-provider-id="limited"] [data-field="threshold"]').value, "8");
  document.querySelector("#save").click();
  await settle();
  assert.deepEqual(store.options.rules.map(rule => rule.providerId), ["limited", "other"]);
  assert.equal(store.options.rules[0].threshold, 8);
  assert.equal(undo.hidden, true);
});

test("undoing an unchanged rule preserves another editor's completed supplier change", async t => {
  const { document, window, store } = await page(t, { options: { rules: [smallRule, { ...smallRule, providerId: "other", threshold: 90 }] } });
  input(window, document.querySelector('[data-provider-id="limited"] [data-field="threshold"]'), 8);
  document.querySelector('[data-provider-id="other"] [data-action="remove"]').click();
  document.querySelector("#undo-remove").click();
  store.options.rules.find(rule => rule.providerId === "other").threshold = 70;
  document.querySelector("#save").click();
  await settle();
  assert.equal(store.options.rules.find(rule => rule.providerId === "limited").threshold, 8);
  assert.equal(store.options.rules.find(rule => rule.providerId === "other").threshold, 70);
});

test("rule status distinguishes a paused rule and a disabled master switch", async t => {
  const { document, window } = await page(t, { options: { enabled: true, rules: [smallRule] } });
  const status = () => document.querySelector('[data-provider-id="limited"] .rule-state');
  assert.ok(status());
  assert.equal(status().textContent, "已启用");
  input(window, document.querySelector('[data-field="enabled"]'), false);
  assert.equal(status().textContent, "已暂停");
  input(window, document.querySelector('[data-field="enabled"]'), true);
  input(window, document.querySelector("#enabled"), false);
  assert.equal(status().textContent, "总开关已关闭");
  assert.ok(document.querySelector("#master-state").textContent.includes("关闭"));
});

test("a native rule does not prevent adding another supplier", async t => {
  const { document, window, store } = await page(t, { options: {
    rules: [{ ...smallRule, mode: "native" }],
  } });
  document.querySelector("#show-add").click();
  input(window, document.querySelector("#provider-picker"), "__manual__");
  input(window, document.querySelector("#manual-provider"), "other");
  document.querySelector("#add-rule").click();
  assert.equal(document.querySelector("#add-error").textContent, "");
  assert.equal(document.querySelectorAll("[data-provider-id]").length, 2);
  document.querySelector("#save").click();
  await settle();
  assert.deepEqual(store.options.rules.map(rule => rule.providerId), ["limited", "other"]);
});

test("malformed raw configuration is shown as an error and never normalized into a writable draft", async t => {
  for (const options of [{ enabled: null, rules: [smallRule] }, { rules: {} }, { rules: [{ ...smallRule, mode: "summary" }] }]) {
    const { document, window, store } = await page(t, { options });
    assert.equal(document.querySelector("#settings-controls").disabled, true);
    assert.equal(document.querySelector("#save").disabled, true);
    assert.equal(document.querySelector("#error-summary").hidden, false);
    assert.ok(document.querySelector("#status").textContent.includes("配置"));
    document.querySelector("#save").dispatchEvent(new window.Event("click"));
    await settle();
    assert.equal(store.saves, 0);
    assert.deepEqual(store.options, options);
  }
});

test("malformed options appearing after load cannot be erased by saving an old draft", async t => {
  const { document, window, store } = await page(t, { options: { rules: [smallRule] } });
  input(window, document.querySelector('[data-field="threshold"]'), 8);
  store.options = { enabled: null, rules: { externallyEdited: true } };
  document.querySelector("#save").click();
  await settle();
  assert.equal(store.saves, 0);
  assert.equal(document.querySelector("#error-summary").hidden, false);
  assert.equal(document.querySelector('[data-field="threshold"]').value, "8");
  assert.deepEqual(store.options, { enabled: null, rules: { externallyEdited: true } });
});

test("the shipped classic script starts without browser modules or network access", async t => {
  const html = await readFile(new URL("../ui/index.html", import.meta.url), "utf8");
  const script = await readFile(new URL("../ui/page.js", import.meta.url), "utf8");
  const dom = new JSDOM(html, { runScripts: "outside-only" });
  t.after(() => dom.window.close());
  dom.window.novadesk = {
    ready: Promise.resolve(), context: {}, read: async () => [],
    options: { get: async () => ({ rules: [] }), set: async options => options },
  };
  dom.window.eval(script);
  await settle();
  assert.equal(dom.window.document.querySelector("#settings-controls").disabled, false);
  assert.equal(dom.window.document.querySelector("#empty").hidden, false);
  assert.equal(dom.window.document.querySelector("#status").textContent, "尚未配置规则");
});

test("addition distinguishes suppliers and routes without requesting an unsupported route list", async t => {
  const { document, window, store } = await page(t);
  document.querySelector("#show-add").click();
  const kind = document.querySelector("#target-kind");
  assert.deepEqual([...kind.options].map(option => option.value), ["provider", "route"]);
  assert.equal(kind.value, "provider");
  input(window, document.querySelector("#provider-picker"), "limited");
  input(window, kind, "route");
  assert.equal(document.querySelector("#supplier-fields").hidden, true);
  assert.equal(document.querySelector("#route-fields").hidden, false);
  assert.ok(document.querySelector("#route-read-status").textContent.includes("手动"));
  input(window, document.querySelector("#route-id"), "auto-model");
  document.querySelector("#add-rule").click();
  document.querySelector("#save").click();
  await settle();
  assert.equal(store.options.rules[0].providerId, "group/auto-model");
  assert.equal(store.options.rules[0].mode, "native");
});

test("selecting a supplier ignores stale manual text and configured suppliers are unavailable", async t => {
  const { document, window, store } = await page(t, { providers: [
    { id: "limited", name: "Limited" }, { id: "other", name: "Other" },
  ] });
  document.querySelector("#show-add").click();
  input(window, document.querySelector("#provider-picker"), "__manual__");
  input(window, document.querySelector("#manual-provider"), "stale");
  input(window, document.querySelector("#provider-picker"), "limited");
  assert.equal(document.querySelector("#manual-provider-field").hidden, true);
  document.querySelector("#add-rule").click();
  document.querySelector("#save").click();
  await settle();
  assert.equal(store.options.rules[0].providerId, "limited");
  document.querySelector("#show-add").click();
  const configured = document.querySelector('#provider-picker option[value="limited"]');
  assert.ok(!configured || configured.disabled);
});

test("supplier and optional route categories reveal only their own rules", async t => {
  const { document } = await page(t, { options: { rules: [smallRule,
    { ...smallRule, providerId: "group/route", mode: "native" }] } });
  const supplier = document.querySelector('[data-provider-id="limited"]');
  const route = document.querySelector('[data-provider-id="group/route"]');
  assert.equal(supplier.hidden, false);
  assert.equal(route.hidden, true);
  document.querySelector("#routes-tab").click();
  assert.equal(supplier.hidden, true);
  assert.equal(route.hidden, false);
  assert.equal(document.querySelector("#routes-tab").getAttribute("aria-pressed"), "true");
  assert.ok(document.querySelector("#scope-description").textContent.includes("所有"));
  document.querySelector("#show-add").click();
  assert.equal(document.querySelector("#target-kind").value, "route");
});

test("threshold step controls update the draft, respect bounds and validate in place", async t => {
  const { document, window, store } = await page(t, { options: { rules: [smallRule] } });
  const field = document.querySelector('[data-field="threshold"]');
  document.querySelector('[data-action="increase"]').click();
  assert.equal(field.value, "5");
  document.querySelector('[data-action="decrease"]').click();
  assert.equal(field.value, "4");
  input(window, field, 2);
  assert.equal(document.querySelector('[data-action="decrease"]').disabled, true);
  input(window, field, 10000);
  assert.equal(document.querySelector('[data-action="increase"]').disabled, true);
  input(window, field, 0);
  field.dispatchEvent(new window.Event("blur"));
  assert.equal(field.getAttribute("aria-invalid"), "true");
  assert.equal(document.activeElement.id, "", "blur validation does not move focus");
  input(window, field, 80);
  field.dispatchEvent(new window.Event("blur"));
  assert.equal(field.hasAttribute("aria-invalid"), false);
  document.querySelector("#save").click();
  await settle();
  assert.equal(store.options.rules[0].threshold, 80);
});

test("discard restores the loaded draft without writing and clears removed state", async t => {
  const { document, window, store } = await page(t, { options: { rules: [smallRule] } });
  input(window, document.querySelector('[data-field="threshold"]'), 80);
  input(window, document.querySelector("#enabled"), false);
  document.querySelector('[data-action="remove"]').click();
  document.querySelector("#discard").click();
  assert.equal(store.saves, 0);
  assert.equal(document.querySelector('[data-field="threshold"]').value, "4");
  assert.equal(document.querySelector("#enabled").checked, true);
  assert.equal(document.querySelector("#undo-remove").hidden, true);
  assert.equal(document.querySelector("#save").disabled, true);
});

test("validation links reveal fields across both rule categories", async t => {
  const { document, window, store } = await page(t, { options: { rules: [smallRule,
    { ...smallRule, providerId: "group/route", mode: "native" }] } });
  input(window, document.querySelector('[data-provider-id="limited"] [data-field="threshold"]'), 0);
  document.querySelector("#routes-tab").click();
  input(window, document.querySelector('[data-provider-id="group/route"] [data-field="threshold"]'), 0);
  document.querySelector("#save").click();
  await settle();
  assert.equal(store.saves, 0);
  const links = document.querySelectorAll("#error-summary a");
  assert.equal(links.length, 2);
  links[0].click();
  assert.equal(document.querySelector('[data-provider-id="limited"]').hidden, false);
  assert.equal(document.activeElement.dataset.field, "threshold");
  links[1].click();
  assert.equal(document.querySelector('[data-provider-id="group/route"]').hidden, false);
  assert.equal(document.activeElement.closest("[data-provider-id]").dataset.providerId, "group/route");
});

test("a route ID entered under supplier scope explains how to correct the target", async t => {
  const { document, window } = await page(t);
  document.querySelector("#show-add").click();
  input(window, document.querySelector("#provider-picker"), "__manual__");
  input(window, document.querySelector("#manual-provider"), "group/route");
  document.querySelector("#add-rule").click();
  assert.ok(document.querySelector("#add-error").textContent.includes("作用范围"));
  assert.equal(document.querySelectorAll("[data-provider-id]").length, 0);
});

test("a loaded page enables save only after an edit", async t => {
  const { document, window } = await page(t, { options: { rules: [smallRule] } });
  assert.equal(document.querySelector("#save").disabled, true);
  input(window, document.querySelector('[data-field="threshold"]'), 80);
  assert.equal(document.querySelector("#save").disabled, false);
});

test("undo switches to the restored rule category before focusing it", async t => {
  const { document } = await page(t, { options: { rules: [smallRule,
    { ...smallRule, providerId: "group/route", mode: "native" }] } });
  document.querySelector("#routes-tab").click();
  document.querySelector('[data-provider-id="group/route"] [data-action="remove"]').click();
  document.querySelector("#suppliers-tab").click();
  document.querySelector("#undo-remove").click();
  assert.equal(document.querySelector('[data-provider-id="group/route"]').hidden, false);
  assert.equal(document.activeElement.closest("[data-provider-id]").dataset.providerId, "group/route");
});

test("adding a valid route preserves a hidden supplier error without blaming the route ID", async t => {
  const { document, window, store } = await page(t, { options: { rules: [smallRule] } });
  input(window, document.querySelector('[data-provider-id="limited"] [data-field="threshold"]'), 0);
  document.querySelector("#save").click();
  await settle();
  document.querySelector("#routes-tab").click();
  document.querySelector("#show-add").click();
  input(window, document.querySelector("#route-id"), "group/valid-route");
  document.querySelector("#add-rule").click();
  assert.ok(document.querySelector('[data-provider-id="group/valid-route"]'));
  assert.equal(document.querySelector("#route-id").hasAttribute("aria-invalid"), false);
  assert.equal(document.querySelector("#add-error").textContent, "");
  assert.equal(document.querySelector('[data-provider-id="limited"] [data-field="threshold"]').value, "0");
  document.querySelector("#save").click();
  await settle();
  assert.equal(store.saves, 0);
  document.querySelector("#error-summary a").click();
  assert.equal(document.querySelector('[data-provider-id="limited"]').hidden, false);
  assert.equal(document.activeElement.closest("[data-provider-id]").dataset.providerId, "limited");
});

test("adding a valid supplier preserves an invalid route draft", async t => {
  const { document, window, store } = await page(t, { options: { rules: [
    { ...smallRule, providerId: "group/route", mode: "native" },
  ] } });
  document.querySelector("#routes-tab").click();
  input(window, document.querySelector('[data-provider-id="group/route"] [data-field="threshold"]'), 0);
  document.querySelector("#suppliers-tab").click();
  document.querySelector("#show-add").click();
  input(window, document.querySelector("#provider-picker"), "limited");
  document.querySelector("#add-rule").click();
  assert.ok(document.querySelector('[data-provider-id="limited"]'));
  assert.equal(document.querySelector("#provider-picker").hasAttribute("aria-invalid"), false);
  document.querySelector("#save").click();
  await settle();
  assert.equal(store.saves, 0);
  document.querySelector("#error-summary a").click();
  assert.equal(document.activeElement.closest("[data-provider-id]").dataset.providerId, "group/route");
});
