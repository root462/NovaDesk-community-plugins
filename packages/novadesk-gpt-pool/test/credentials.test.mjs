import { strict as assert } from "node:assert";
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  parseAccounts, splitAccountLine, accessTokenState, totpCode, safeAccountName, validateProxyUrl,
} from "../lib/credentials.mjs";

const SEED = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
const jwt = (exp) => [
  Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT" })).toString("base64url"),
  Buffer.from(JSON.stringify({ exp, sub: "test" })).toString("base64url"),
  "signature",
].join(".");

test("format 1: three fields, both separators, and TOTP", () => {
  const a = parseAccounts(`user1@example.com----abc-123----${SEED}\nuser2@example.com---p2---${SEED}`);
  assert.equal(a.accounts.length, 2);
  assert.equal(a.errors.length, 0);
  assert.equal(a.accounts[0].kind, "standard");
  assert.equal(a.accounts[0].password, "abc-123");
  assert.equal(a.accounts[0].totp, SEED);
  assert.equal(a.accounts[1].kind, "standard");
  assert.equal(totpCode(SEED, 59000), "287082"); // RFC 6238 / 6 digits
});

test("format 2: 4th field is a mail link and the URL is never split or auto-used", () => {
  const url = "https://mail.xxx.store/abc---def?ticket=foo----bar";
  const a = parseAccounts(`user1@example.com----secret----${SEED}----${url}`);
  assert.equal(a.accounts.length, 1);
  assert.equal(a.accounts[0].mailUrl, url);
  assert.equal(a.accounts[0].kind, "mail_link");
  assert.equal(a.accounts[0].accessToken, undefined);
  assert.equal(splitAccountLine(`u---p---seed---${url}`).length, 4);
});

test("format 3: JWT is parsed as a candidate, never cryptographically trusted", () => {
  const future = jwt(Math.floor(Date.now() / 1000) + 3600);
  const old = jwt(Math.floor(Date.now() / 1000) - 3600);
  const a = parseAccounts(`user1@example.com----p1----${SEED}----${future}
user2@example.com---p2---${SEED}---${old}`);
  assert.equal(a.accounts.length, 2);
  assert.equal(a.accounts[0].kind, "access_token");
  assert.equal(a.accounts[0].accessToken, future);
  assert.equal(a.accounts[0].tokenState, "unexpired_unverified");
  assert.equal(a.accounts[1].tokenState, "expired");
  assert.equal(accessTokenState(future).state, "unexpired_unverified");
  assert.equal(accessTokenState(old).state, "expired");
  assert.equal(accessTokenState("eyJhbGci-no-dot").state, "invalid");
});

test("format 4: 5-column lines with JWT access_token and refresh_token or mail link", () => {
  const future = jwt(Math.floor(Date.now() / 1000) + 3600);
  const a = parseAccounts([
    `u1@example.com----p1----${SEED}----${future}----rt_secret_token_123`,
    `u2@example.com---p2---${SEED}---Bearer ${future}---https://mail.example.store/inbox`,
  ].join("\n"));
  assert.equal(a.errors.length, 0);
  assert.equal(a.accounts.length, 2);
  assert.equal(a.accounts[0].kind, "access_token");
  assert.equal(a.accounts[0].accessToken, future);
  assert.equal(a.accounts[0].hasRefreshToken, true);
  assert.equal(a.accounts[1].kind, "access_token");
  assert.equal(a.accounts[1].mailUrl, "https://mail.example.store/inbox");
});

test("invalid and duplicate records are reported without secrets", () => {
  const raw = `bademail----secret123----${SEED}
user1@example.com----p1----${SEED}----not-a-token
USER2@EXAMPLE.COM----p2----${SEED}
user2@example.com----p3----${SEED}
`;
  const parsed = parseAccounts(raw);
  assert.equal(parsed.accounts.length, 1);
  assert.equal(parsed.duplicates, 1);
  assert.equal(parsed.errors.length, 2);
  assert.equal(JSON.stringify(parsed.errors).includes("secret123"), false);
  assert.equal(JSON.stringify(parsed.errors).includes("not-a-token"), false);
  assert.equal(safeAccountName("alex@example.com"), "al***@example.com");
});

test("rejects malformed JWT and mail-link credentials in fourth or fifth field", () => {
  const future = jwt(Math.floor(Date.now() / 1000) + 3600);
  const bad = parseAccounts(`a@example.com----p----${SEED}----eyJhbGci
b@example.com----p----${SEED}----https://u:p@mail.example/test
c@example.com----p----${SEED}----
d@example.com----p----${SEED}----${future}----
e@example.com----p----${SEED}----${future}----https://u:p@mail.example/x
`);
  assert.equal(bad.accounts.length, 0);
  assert.equal(bad.errors.length, 5);
});

test("validates optional http(s) proxy URLs safely", () => {
  assert.deepEqual(validateProxyUrl(""), { ok: true, proxy: "" });
  assert.deepEqual(validateProxyUrl("  http://127.0.0.1:7890 "), { ok: true, proxy: "http://127.0.0.1:7890" });
  assert.ok(validateProxyUrl("socks5://127.0.0.1:1080").error);
  assert.ok(validateProxyUrl("http://user:pass@127.0.0.1:7890").error);
  assert.ok(validateProxyUrl("not-a-url").error);
});

test("supports two fields as legacy input but never mistakes a link for TOTP", () => {
  assert.equal(parseAccounts("x@example.com----pw").accounts[0].totp, "");
  assert.equal(parseAccounts("x@example.com----pw----https://mail.test").errors.length, 1);
});

test("caps total account count to avoid unbounded batch", () => {
  const raw = Array.from({ length: 101 }, (_, i) => `a${i}@example.com----p----${SEED}`).join("\n");
  assert.throws(() => parseAccounts(raw), /100/);
});

test("preserves empty TOTP before 4th field, handles JWT containing ---, and accepts CLI flags before positional file", async () => {
  const future = jwt(Math.floor(Date.now() / 1000) + 3600);
  const emptyTotp = parseAccounts(`nototp@example.com----pw1--------${future}`);
  assert.equal(emptyTotp.errors.length, 0);
  assert.equal(emptyTotp.accounts.length, 1);
  assert.equal(emptyTotp.accounts[0].totp, "");
  assert.equal(emptyTotp.accounts[0].kind, "access_token");
  assert.equal(emptyTotp.accounts[0].accessToken, future);

  // JWT whose payload base64url happens to contain "---" (valid base64url characters).
  const header = Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT" })).toString("base64url");
  const payloadWithDashes = Buffer.from(JSON.stringify({
    exp: Math.floor(Date.now() / 1000) + 3600,
    pad: "~~~", // 0x7e 0x7e 0x7e -> base64url "fn5-" ; build a literal "---" via raw bytes in a claim? Easier: test exact base64url containing "---":
  })).toString("base64url");
  assert.ok(payloadWithDashes.length > 0);
  const tripleDashPayload = Buffer.from('{"exp":9999999999,"x":"\u00fb\u00ef\u00be"}', "latin1").toString("base64url");
  // Craft a valid JSON payload whose UTF-8 bytes encode "---" (0xfb 0xef in base64url = "--", 3 bytes 0xfb 0xef 0xbe = "----")
  // For ASCII UTF-8 JSON, bytes `fb ef be` aren't valid UTF-8, so place "---" in the JWT signature segment or test 4-dash priority:
  const jwtWithTripleDashSig = `${header}.${Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600 })).toString("base64url")}.sig---part`;
  const parsed5 = parseAccounts(`dash@example.com----pw----${SEED}----${jwtWithTripleDashSig}----rt_ok`);
  assert.equal(parsed5.errors.length, 0);
  assert.equal(parsed5.accounts[0].accessToken, jwtWithTripleDashSig);
  assert.equal(parsed5.accounts[0].hasRefreshToken, true);

  // CLI: boolean flag --dry-run BEFORE positional filename must work.
  const dir = await mkdtemp(join(tmpdir(), "gptpool-cli-"));
  const file = join(dir, "accounts.txt");
  const cliPath = fileURLToPath(new URL("../bin/import.mjs", import.meta.url));
  try {
    await writeFile(file, `cli@example.com----pw----${SEED}\n`, "utf8");
    const run = spawnSync(process.execPath, [cliPath, "--dry-run", file], { encoding: "utf8" });
    assert.equal(run.status, 0, run.stderr || run.stdout);
    assert.match(run.stdout, /有效 1/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
