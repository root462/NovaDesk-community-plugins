import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import os from "node:os";
import { novadeskBin } from "./lib/registry.mjs";
import { editroomAnswers } from "./lib/probe.mjs";
import { ensure } from "./lib/ensure.mjs";

const DEFAULTS = {
  ensure: true,
  agents: "",
  transport: "stdio",
  app: "/Applications/Editroom.app",
  port: 47920,
  callTimeout: 300,
};

/**
 * Puts Editroom into novadesk's Library, once. From there novadesk gives the video
 * editor's own MCP tools to every agent it configures — as Editroom serves them,
 * so a frame arrives as a picture and a long call is novadesk's to time out, not
 * a proxy's. It returns no hooks: one Library entry is the whole job.
 */
export default async function novadeskEditroom(_input, raw) {
  const options = { ...DEFAULTS, ...(raw && typeof raw === "object" ? raw : {}) };
  await ensure({
    env: process.env,
    homedir: os.homedir(),
    options,
    read: (file) => {
      try {
        return readFileSync(file, "utf8");
      } catch {
        return undefined;
      }
    },
    bin: novadeskBin({ env: process.env, exists: existsSync }),
    run: (bin, argv) => {
      const run = spawnSync(bin, argv, {
        encoding: "utf8",
        timeout: 120_000,
        env: { ...process.env, NOVADESK_EDITROOM_REGISTERING: "1" },
      });
      return {
        code: run.status ?? 1,
        output: `${run.stdout ?? ""}${run.stderr ?? ""}${run.error ? `: ${run.error.message}` : ""}`,
      };
    },
    answers: editroomAnswers,
    log: (line) => console.error(`novadesk-editroom: ${line}`),
  });
  return {};
}
