import { writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const [checkout, novadeskCheckout] = process.argv.slice(2);
if (!checkout || !novadeskCheckout) throw new Error("Usage: bun run build:vendor /path/to/pi /path/to/novadesk");

const scriptDir = dirname(fileURLToPath(import.meta.url));
const piAi = resolve(checkout, "packages/ai");
const piOAuthPage = join(piAi, "src/utils/oauth-page.ts");
const novadeskPi = resolve(novadeskCheckout, "internal/plugin/pi.js");
const novadeskSignInDir = resolve(novadeskCheckout, "internal/signinpage");
const vendorDir = resolve(scriptDir, "../vendor");
const googleSdkEntry = Bun.resolveSync("@google/genai/web", piAi);
const [signInSource, signInLogo, manifest] = await Promise.all([
  Bun.file(join(novadeskSignInDir, "signinpage.go")).text(),
  Bun.file(join(novadeskSignInDir, "novadesk.svg")).text(),
  Bun.file(resolve(scriptDir, "../package.json")).json(),
]);
const signInTemplate = signInSource.match(/`(<!doctype html>[\s\S]*?<\/html>)`/)?.[1];
const [successMark, failureMark] = [...signInSource.matchAll(/\bmark :?= `([^`]+)`/g)]
  .map(([, mark]) => mark);
if (!signInTemplate || !successMark || !failureMark) {
  throw new Error("Could not load the NovaDesk sign-in page template.");
}

function signInPage(title, escapedMessage, mark) {
  const escapedTitle = Bun.escapeHTML(title);
  const fields = [escapedTitle, escapedTitle, escapedMessage, mark, signInLogo.trim()];
  return signInTemplate.replace(/%%|%\[([1-5])\]s/g, (match, slot) => slot ? fields[Number(slot) - 1] : "%");
}

const successMessage = `${manifest.novadesk.name} is authorized. You can close this tab and return to NovaDesk.`;
const errorPlaceholder = "NOVADESK_SIGN_IN_ERROR";
const oauthPageModule = `
export function oauthSuccessHtml() {
  return ${JSON.stringify(signInPage("You're signed in", Bun.escapeHTML(successMessage), successMark))};
}
export function oauthErrorHtml(message, details) {
  const summary = message.replace(/^Google AI Ultra plan\\b/, ${JSON.stringify(manifest.novadesk.name)});
  return ${JSON.stringify(signInPage("Sign-in didn't finish", errorPlaceholder, failureMark))}
    .replace(${JSON.stringify(errorPlaceholder)}, () => Bun.escapeHTML(details ? summary + " " + details : summary));
}
`;

const result = await Bun.build({
  entrypoints: [join(scriptDir, "vendor-entry.ts")],
  target: "bun",
  format: "esm",
  outdir: vendorDir,
  naming: "pi-google-ai-plan.mjs",
  plugins: [{
    name: "vendor-sources",
    setup(build) {
      build.onResolve({ filter: /^pi-source\// }, ({ path }) => ({
        path: join(piAi, path.slice("pi-source/".length)),
      }));
      build.onResolve({ filter: /^@google\/genai$/ }, () => ({ path: googleSdkEntry }));
      build.onResolve({ filter: /^novadesk-source$/ }, () => ({ path: novadeskPi }));
      build.onLoad({ filter: /[/\\]utils[/\\]oauth-page\.ts$/ }, ({ path }) =>
        path === piOAuthPage ? { contents: oauthPageModule, loader: "js" } : undefined);
      build.onLoad({ filter: /[/\\]internal[/\\]plugin[/\\]pi\.js$/ }, async () => ({
        contents: `${await Bun.file(novadeskPi).text()}\nexport { answer, failure };\n`,
        loader: "js",
      }));
    },
  }],
});
if (!result.success) throw new AggregateError(result.logs, "Pi vendor build failed");

async function packageLicense(name, from, filename) {
  const entry = Bun.resolveSync(name, from);
  for (let directory = dirname(entry); directory !== dirname(directory); directory = dirname(directory)) {
    const file = Bun.file(join(directory, "package.json"));
    if (await file.exists()) {
      const manifest = await file.json();
      if (manifest.name === name) {
        const license = await Bun.file(join(directory, filename)).text();
        return `${name} ${manifest.version}\n\n${license.trim()}`;
      }
    }
  }
  throw new Error(`License for ${name} is missing`);
}

const googleDirectory = dirname(googleSdkEntry);
const retryDirectory = dirname(Bun.resolveSync("p-retry", googleDirectory));
const licenses = await Promise.all([
  packageLicense("@google/genai", piAi, "LICENSE"),
  packageLicense("partial-json", piAi, "LICENSE"),
  packageLicense("p-retry", googleDirectory, "license"),
  packageLicense("retry", retryDirectory, "License"),
]);
await writeFile(join(vendorDir, "PI-LICENSE.txt"), await Bun.file(resolve(checkout, "LICENSE")).text());
await writeFile(join(vendorDir, "NOVADESK-LICENSE.txt"), await Bun.file(resolve(novadeskCheckout, "LICENSE")).text());
await writeFile(join(vendorDir, "THIRD-PARTY-NOTICES.txt"), `${licenses.join("\n\n---\n\n")}\n`);
console.log(`Bundled Google AI Plan from ${piAi}`);
