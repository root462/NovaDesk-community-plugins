// Live probe: proves the minted session actually reaches the inference and
// quota endpoints.
//
//   bun tools/probe.mjs [<model>]        # reads .session.local.json
//
// Sends one tiny non-streaming chat completion, one tiny streaming one, and
// reads the quota snapshot. This is the "already verified API code" check
// before anything is wired into novadesk.

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { DEFAULT_MODEL, HOST, MODELS } from "../src/config.mjs";
import { fetchQuota, postJSON, withLLMQuery } from "../src/transport.mjs";

const SESSION = resolve(".session.local.json");
const green = (s) => `\x1b[32m${s}\x1b[0m`;
const red = (s) => `\x1b[31m${s}\x1b[0m`;
const dim = (s) => `\x1b[2m${s}\x1b[0m`;
const bold = (s) => `\x1b[1m${s}\x1b[0m`;

const body = (model, stream) =>
  JSON.stringify({
    model,
    stream,
    ...(stream ? { stream_options: { include_usage: true } } : {}),
    messages: [{ role: "user", content: "只回复两个字：收到" }],
  });

async function probeModels() {
  try {
    const res = await fetch(`${HOST}/osbot/pc/llm/v2/models`, { headers: {} });
    console.log(dim(`  upstream /models → ${res.status}`));
    await res.arrayBuffer().catch(() => {});
  } catch (e) {
    console.log(dim(`  upstream /models → ${e?.message ?? e}`));
  }
}

async function main() {
  const modelInput = process.argv[2] || DEFAULT_MODEL;
  const model = MODELS[modelInput]?.id || modelInput;
  const session = JSON.parse(readFileSync(SESSION, "utf8"));
  console.log(
    bold(
      `\n超级小爱 probe · model=${modelInput}${modelInput !== model ? ` (${model})` : ""}\n`,
    ),
  );

  // ---- non-streaming ----
  let t = Date.now();
  const plain = await postJSON(
    session,
    "/osbot/pc/llm/v2/chat/completions",
    body(model, false),
    AbortSignal.timeout(120_000),
  );
  const plainText = await plain.text();
  const ms = Date.now() - t;
  console.log(
    `${plain.ok ? green("✓") : red("✗")} chat (non-stream)  ${plain.status}  ${ms} ms  ${dim(new URL(plain.url).search)}`,
  );
  if (plain.ok) {
    try {
      const j = JSON.parse(plainText);
      const msg = j?.choices?.[0]?.message;
      console.log(
        dim(
          `  model=${j.model} content=${JSON.stringify(msg?.content ?? null)} reasoning=${JSON.stringify(
            msg?.reasoning_content ?? msg?.reasoning ?? null,
          ).slice(0, 80)} usage=${JSON.stringify(j.usage ?? null)}`,
        ),
      );
    } catch {
      console.log(dim(`  body: ${plainText.slice(0, 300)}`));
    }
  } else {
    console.log(red(`  body: ${plainText.slice(0, 500)}`));
  }

  // ---- streaming ----
  t = Date.now();
  const sse = await postJSON(
    session,
    "/osbot/pc/llm/v2/chat/completions",
    body(model, true),
    AbortSignal.timeout(120_000),
  );
  const sseText = await sse.text();
  const firstByteMs = Date.now() - t;
  console.log(
    `${sse.ok ? green("✓") : red("✗")} chat (stream)      ${sse.status}  ${firstByteMs} ms  ${dim(
      `ct=${sse.headers.get("content-type")} bytes=${sseText.length}`,
    )}`,
  );
  if (sse.ok) {
    const frames = sseText
      .split("\n\n")
      .filter((f) => f.trim().startsWith("data:"));
    const last = frames.slice(-1)[0] ?? "";
    console.log(dim(`  frames=${frames.length} last=${last.slice(0, 200)}`));
  } else {
    console.log(red(`  body: ${sseText.slice(0, 500)}`));
  }

  // ---- responses API ----
  t = Date.now();
  const resp = await postJSON(
    session,
    "/osbot/pc/llm/v2/responses",
    JSON.stringify({ model, input: "只回复两个字：收到", stream: false }),
    AbortSignal.timeout(120_000),
  );
  const respText = await resp.text();
  console.log(
    `${resp.ok ? green("✓") : red("✗")} /v2/responses      ${resp.status}  ${Date.now() - t} ms  ${dim(
      respText.slice(0, 160).replace(/\n/g, " "),
    )}`,
  );

  // ---- quota ----
  try {
    const q = await fetchQuota(session, AbortSignal.timeout(30_000));
    console.log(
      green("✓") +
        ` quota              level=${q.level} ${q.levelName ?? ""} ${dim(
          `used=${q.usedAmount}/${q.creditAmount} expire=${new Date(Number(q.creditExpireTime)).toISOString?.() ?? q.creditExpireTime}`,
        )}`,
    );
  } catch (e) {
    console.log(red(`✗ quota: ${e?.message ?? e}`));
  }

  await probeModels();
  console.log("");
}

main().catch((e) => {
  console.error(red(`\n✗ ${e?.message ?? e}`));
  process.exitCode = 1;
});
