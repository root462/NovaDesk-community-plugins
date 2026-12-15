import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { inflateSync } from "node:zlib";
import { agent, connect } from "../agents/egent.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
// novadesk's own checks on a plugin agent's descriptor, as internal/agentplug
// enforces them: the identifiers, the formats, and the keys it writes.
const idPattern = /^[a-z0-9][a-z0-9._-]{0,63}$/u;
const formats = new Set(["json", "yaml", "toml", "env"]);
// the agent's fields novadesk owns: no setting may name one of these
const novadeskFields = ["model", "provider", "effort", "subagent"];

function readPngAlpha(png) {
  const chunks = [];
  for (let offset = 8; offset < png.length;) {
    const length = png.readUInt32BE(offset);
    const type = png.toString("ascii", offset + 4, offset + 8);
    if (type === "IDAT") chunks.push(png.subarray(offset + 8, offset + 8 + length));
    offset += length + 12;
  }
  const width = png.readUInt32BE(16);
  const height = png.readUInt32BE(20);
  assert.equal(png[24], 8, "the icon is 8-bit");
  assert.equal(png[25], 6, "the icon is RGBA");
  const bytesPerPixel = 4;
  const stride = width * bytesPerPixel;
  const raw = inflateSync(Buffer.concat(chunks));
  const pixels = Array.from({ length: height }, () => Buffer.alloc(stride));
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)];
    const source = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x += 1) {
      const left = x >= bytesPerPixel ? pixels[y][x - bytesPerPixel] : 0;
      const above = y ? pixels[y - 1][x] : 0;
      const upperLeft = y && x >= bytesPerPixel ? pixels[y - 1][x - bytesPerPixel] : 0;
      let predictor;
      if (filter === 0) predictor = 0;
      else if (filter === 1) predictor = left;
      else if (filter === 2) predictor = above;
      else if (filter === 3) predictor = Math.floor((left + above) / 2);
      else {
        const estimate = left + above - upperLeft;
        const leftDistance = Math.abs(estimate - left);
        const aboveDistance = Math.abs(estimate - above);
        const upperLeftDistance = Math.abs(estimate - upperLeft);
        predictor = leftDistance <= aboveDistance && leftDistance <= upperLeftDistance
          ? left
          : aboveDistance <= upperLeftDistance ? above : upperLeft;
      }
      pixels[y][x] = (source[x] + predictor) & 0xff;
    }
  }
  return {
    width,
    height,
    alphaAt: (x, y) => pixels[y][x * bytesPerPixel + 3]
  };
}

function dataUri(uri, type) {
  assert.ok(uri.startsWith(`data:${type};base64,`), `${uri.slice(0, 32)}… is ${type}`);
  return Buffer.from(uri.split(",", 2)[1], "base64");
}

test("the agent descriptor follows novadesk's agent plugin rules", () => {
  assert.match(agent.id, idPattern);
  assert.equal(agent.id, "egent");
  assert.equal(agent.name, "egent");
  assert.equal(agent.config, "~/.egent/config.json");
  assert.ok(formats.has(agent.format), `agent.format is one novadesk writes, not ${agent.format}`);
  assert.equal(agent.model, "llm.model");
  assert.equal(agent.dir, "~/.egent");
  assert.match(agent.bin, /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/u);
  assert.match(agent.notice, /restart egent/iu);
  // nothing here starts egent itself, so no launch, base or startup file
  for (const absent of ["launch", "base", "startup", "merge"]) {
    assert.equal(agent[absent], undefined, `agent.${absent}`);
  }
});

test("connect puts the gateway where egent reads it", () => {
  const out = connect({
    gateway: { url: "http://127.0.0.1:3425", v1: "http://127.0.0.1:3425/v1", key: "novadesk-egent" },
    model: { id: "codex/gpt-6.1-sol" },
    models: []
  });
  assert.deepEqual(out, {
    "llm.provider": "openai",
    "llm.base_url": "http://127.0.0.1:3425/v1",
    "llm.api_key": "novadesk-egent"
  });
  // egent appends /responses and /models to base_url itself, so the gateway's
  // /v1 is the address it takes, not the bare port
  assert.ok(out["llm.base_url"].endsWith("/v1"));
  for (const key of Object.keys(out)) {
    assert.ok(key.startsWith("llm."), `${key} is one of egent's llm keys`);
    assert.notEqual(key, agent.model);
    assert.notEqual(key, "llm.web_search");
  }
});

test("the settings are ones novadesk may show beside the model", () => {
  for (const setting of agent.settings ?? []) {
    assert.match(setting.key, idPattern);
    assert.ok(!novadeskFields.includes(setting.key), `${setting.key} is novadesk's own field`);
    assert.ok(setting.label, `${setting.key} has a label`);
    assert.equal(setting.type, "toggle");
    assert.equal(typeof setting.default, "boolean");
    assert.equal(setting.path, "llm.web_search");
    assert.equal(setting.file, undefined, `${setting.key} lives in agent.config`);
    assert.ok(!setting.path.startsWith(`${agent.model}.`));
    assert.ok(!agent.model.startsWith(`${setting.path}.`));
  }
});

test("the agents row icon is a rounded RGBA PNG novadesk keeps at once", () => {
  const png = dataUri(agent.icon, "image/png");
  assert.ok(png.length <= 1 << 20, "the icon is under novadesk's 1 MB");
  const { width, height, alphaAt } = readPngAlpha(png);
  assert.equal(width, height);
  for (const [x, y] of [[0, 0], [width - 1, 0], [0, height - 1], [width - 1, height - 1]]) {
    assert.equal(alphaAt(x, y), 0, `the corner ${x},${y} is transparent`);
  }
  assert.ok(alphaAt(Math.floor(width / 2), Math.floor(height / 4)) > 0, "the mark is drawn");
  // the picture shipped beside it is the same one, at the size it is drawn from
  const shipped = readPngAlpha(readFileSync(join(root, "assets", "egent.png")));
  assert.equal(shipped.width, 256);
  assert.equal(shipped.height, 256);
  assert.equal(shipped.alphaAt(0, 0), 0);
});

test("the card icon is a self-contained rounded SVG", () => {
  assert.match(pkg.novadesk.icon, /^data:image\/svg\+xml;base64,/u);
  // novadesk keeps a plugin's own icon under 1.5 MB, and this one arrives whole
  assert.ok(pkg.novadesk.icon.length <= 3 << 19);
  const svg = dataUri(pkg.novadesk.icon, "image/svg+xml").toString("utf8");
  assert.match(svg, /viewBox="0 0 24 24"/u);
  assert.match(svg, /<clipPath id="r"><rect width="24" height="24" rx="7\.636"\/><\/clipPath>/u);
  assert.match(svg, /clip-path="url\(#r\)"/u);
  assert.match(svg, /href="data:image\/png;base64,/u);
  // the xmlns is the only http in it: nothing in the card reaches elsewhere
  assert.doesNotMatch(
    svg.replace(/xmlns="http:\/\/www\.w3\.org\/2000\/svg"/u, ""),
    /https?:\/\//u,
    "the card icon reaches nothing over the network"
  );
});

test("the package is an agent plugin and nothing else", () => {
  assert.equal(pkg.name, "novadesk-agent-egent");
  assert.match(pkg.version, /^\d+\.\d+\.\d+$/u);
  assert.ok(pkg.keywords.includes("novadesk-plugin"));
  assert.equal(pkg.novadesk.agent, "./agents/egent.mjs");
  assert.ok(existsSync(join(root, pkg.novadesk.agent)));
  assert.equal(pkg.novadesk.name, "egent");
  assert.equal(pkg.novadesk.summary.zh.length > 0, true);
  assert.equal(pkg.novadesk.summary.en.length > 0, true);
  // no Bun module of its own: novadesk writes egent's config itself, so there
  // is nothing for the plugin's process to keep in sync
  assert.equal(pkg.main, undefined);
  assert.equal(pkg.exports, undefined);
  // and what the release ships
  for (const path of ["package.json", "agents/egent.mjs", "assets/egent.png", "README.md", "LICENSE"]) {
    assert.ok(existsSync(join(root, path)), `${path} is in the release`);
  }
});
