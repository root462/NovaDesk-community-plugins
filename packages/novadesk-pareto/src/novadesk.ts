import { novadeskEnv } from "./config";

export interface ServiceOptions {
  port?: number;
  novadeskBin?: string;
  retry?: boolean;
  log?: boolean;
}

export function resolveNovaDeskBin(options: ServiceOptions = {}): string {
  if (options.novadeskBin) return options.novadeskBin;
  const found = Bun.which("novadesk");
  return found || "/Applications/novadesk.app/Contents/MacOS/novadesk";
}

export function shellQuote(value: string): string {
  return /^[A-Za-z0-9_./:=+,-]+$/.test(value) ? value : `'${value.replace(/'/g, `'\\''`)}'`;
}

export function commandLine(args: string[]): string {
  return ["novadesk", ...args.map(shellQuote)].join(" ");
}

export interface CommandResult {
  command: string;
  code: number;
  stdout: string;
  stderr: string;
}

export function cliEnv(): Record<string, string> {
  return { ...(process.env as Record<string, string>), ...novadeskEnv() };
}

export async function runNovaDesk(bin: string, args: string[]): Promise<CommandResult> {
  const command = commandLine(args);
  try {
    const proc = Bun.spawn([bin, ...args], { env: cliEnv(), stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, code] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    return { command, code, stdout, stderr };
  } catch (error: any) {
    return { command, code: -1, stdout: "", stderr: error?.message ?? String(error) };
  }
}
