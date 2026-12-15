// Standalone sign-in driver: proves the whole Passport leg outside novadesk.
//
//   bun tools/login.mjs [--out <file>]
//
// Prompts for the Xiaomi account + password, walks the 2FA dance, mints the
// `sid=miclaw` serviceToken and writes the session JSON (default
// `.session.local.json`, gitignored) for tools/probe.mjs to reuse.
//
// Nothing here ships in the plugin; index.mjs implements the same flow through
// novadesk's `auth.methods[].authorize`.

import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { stdin, stdout } from "node:process";

import { Jar } from "../src/jar.mjs";
import {
  md5Upper,
  mintServiceToken,
  sendTicket,
  serviceLoginAuth2,
  verifyTicket,
} from "../src/passport.mjs";

const outArg = process.argv.indexOf("--out");
const OUT = resolve(
  outArg > 0 ? process.argv[outArg + 1] : ".session.local.json",
);

/**
 * Raw-mode line reader. readline can't be used here: with a piped stdin it
 * consumes the stream to EOF on the first `question`, so the second prompt
 * never resolves, and its echo hook is a private API. Raw mode reads line by
 * line on a TTY and still works when stdin is a pipe.
 */
const reader = (() => {
  let buf = "";
  let waiter = null;
  let echo = true;

  stdin.setEncoding("utf8");
  stdin.setRawMode?.(true);
  stdin.resume();
  stdin.on("data", (chunk) => {
    for (const ch of chunk) {
      if (ch === "\r" || ch === "\n") {
        stdout.write("\n");
        const done = waiter;
        waiter = null;
        done?.(buf);
        buf = "";
        continue;
      }
      if (ch === "\u0003") {
        stdout.write("\n");
        process.exit(130);
      }
      if (ch === "\u007f" || ch === "\b") {
        if (buf.length) {
          buf = buf.slice(0, -1);
          if (echo) stdout.write("\b \b");
        }
        continue;
      }
      buf += ch;
      if (echo) stdout.write(ch);
    }
  });

  return (prompt, { hidden = false } = {}) =>
    new Promise((done) => {
      echo = !hidden;
      buf = "";
      waiter = (value) => done(value.trim());
      stdout.write(prompt);
    });
})();

const ask = (q) => reader(q);
const askHidden = (q) => reader(q, { hidden: true });

const bold = (s) => `\x1b[1m${s}\x1b[0m`;
const dim = (s) => `\x1b[2m${s}\x1b[0m`;
const green = (s) => `\x1b[32m${s}\x1b[0m`;
const red = (s) => `\x1b[31m${s}\x1b[0m`;

async function main() {
  console.log(
    bold("\n超级小爱 · 小米账号登录") + dim("  (miclaw passport)\n"),
  );

  const account = await ask("小米账号（手机号 / 邮箱 / ID） › ");
  if (!account) throw new Error("账号不能为空");
  const password = await askHidden("密码 › ");
  if (!password) throw new Error("密码不能为空");

  const passwordHash = md5Upper(password);
  const jar = new Jar();
  let captcha;

  let first = await serviceLoginAuth2({ account, passwordHash, captcha }, jar);
  if (first.kind === "captcha") {
    console.log(dim(`\n小米要求图形验证码：${first.url}\n`));
    captcha = await ask("图形验证码 › ");
    first = await serviceLoginAuth2({ account, passwordHash, captcha }, jar);
  }

  let body;
  if (first.kind === "twofactor") {
    const options = first.options;
    const flag = options.includes(4) ? 4 : (options[0] ?? 8);
    const sent = await sendTicket({ flag, jar });
    console.log(
      green(`\n✓ 验证码已发送至你的${sent.channel}`) + dim(` (flag=${flag})`),
    );
    const ticket = await ask("验证码 › ");
    if (!ticket) throw new Error("验证码不能为空");
    body = await verifyTicket({ flag, ticket, account, passwordHash, jar });
    console.log(green("✓ 验证通过"));
  } else if (first.kind === "ok") {
    body = first.body;
    console.log(green("✓ 登录成功（无需两步验证）"));
  } else {
    throw new Error(`登录失败：code=${first.code} ${first.description}`);
  }

  const fields = {};
  for (const k of ["userId", "cUserId", "passToken", "ssecurity", "nick"]) {
    const v = body[k];
    if (typeof v === "string" && v) fields[k] = v;
    else if (typeof v === "number") fields[k] = String(v);
  }
  if (!fields.passToken) {
    throw new Error(
      `登录响应里没有 passToken（字段：${Object.keys(body).join(", ")}）`,
    );
  }

  console.log(dim("\n… 正在用 passToken 铸造 sid=miclaw serviceToken"));
  const session = await mintServiceToken(fields);

  writeFileSync(OUT, JSON.stringify(session, null, 2) + "\n", { mode: 0o600 });
  console.log(
    green("✓ serviceToken 已铸造") + dim(` len=${session.serviceToken.length}`),
  );
  console.log(
    [
      "",
      `  userId      ${session.userId ?? "-"}`,
      `  cUserId     ${session.cUserId ?? "-"}`,
      `  nick        ${session.nick ?? "-"}`,
      `  deviceId    ${session.deviceId ?? "-"}`,
      `  passToken   ${session.passToken ? session.passToken.slice(0, 12) + "…" : "-"}`,
      `  serviceTok  ${session.serviceToken.slice(0, 12)}…`,
      "",
      bold(`已写入 ${OUT}`),
      dim("  下一步： bun tools/probe.mjs"),
      "",
    ].join("\n"),
  );
}

main()
  .catch((e) => {
    console.error(red(`\n✗ ${e?.message ?? e}`));
    process.exitCode = 1;
  })
  .finally(() => {
    stdin.setRawMode?.(false);
    stdin.pause();
    process.exit(process.exitCode ?? 0);
  });
