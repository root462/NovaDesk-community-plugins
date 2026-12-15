import { fetchKeyInfo } from "../src/auth.mjs";
import { credentialsPath, readAccounts } from "../src/credentials.mjs";
import { fetchUsage, summarizeUsage } from "../src/usage.mjs";
import { formatUsd, maskKey } from "../src/util.mjs";

function flagValue(name) {
  const index = process.argv.indexOf(name);
  if (index < 0) return "";
  return String(process.argv[index + 1] ?? "").trim();
}

async function main() {
  const live = process.argv.includes("--live");
  const dataDir = flagValue("--dir");
  const path = credentialsPath({ explicitDir: dataDir });
  const read = readAccounts({ explicitDir: dataDir });

  console.log(`accounts file: ${path}`);
  if (!read.ok) {
    console.error(`cannot parse: ${read.reason}`);
    process.exitCode = 1;
    return;
  }

  const accounts = read.doc.accounts;
  console.log(`accounts: ${accounts.length}`);
  if (accounts.length === 0) {
    console.log("no accounts yet, run: novadesk plugin login ccode");
    return;
  }

  const current =
    accounts.find((account) => account.id === read.doc.defaultAccount) ??
    accounts[0];
  console.log(`default: ${current.label} (${current.id})`);
  console.log("");

  for (const account of accounts) {
    const marker = account.id === current.id ? "*" : " ";
    const prefix = account.keyPrefix || maskKey(account.apiKey);
    console.log(
      `${marker} ${account.label}  ${prefix}  ${account.plan || "unknown"}  added ${account.addedAt || "-"}`,
    );
    if (!live) continue;
    try {
      const info = await fetchKeyInfo("", account.apiKey);
      const series = await fetchUsage("", account.apiKey, { days: 30 }).catch(
        () => null,
      );
      const summary = summarizeUsage(series, { now: Date.now() });
      console.log(
        `    key ${info.id || "-"}  plan ${info.plan || "unknown"}  rpm ${info.rateLimits.requestsPerMinute ?? "-"}  concurrent ${info.rateLimits.concurrentRequests ?? "-"}`,
      );
      console.log(
        `    credits ${info.credits.remaining}/${info.credits.limit}  topup ${formatUsd(info.topup.remaining)}  month spend ${formatUsd(summary.month)}`,
      );
    } catch (err) {
      console.log(
        `    live check failed: ${err?.status ?? ""} ${err?.message ?? err}`,
      );
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
