import { existsSync, readlinkSync } from "node:fs";
import { basename, isAbsolute, join } from "node:path";

/** NovaDesk runs the plugin host with the settings directory as its working directory. */
export function novadeskDataDir(): string {
  return process.cwd();
}

export function stateDir(): string {
  return join(novadeskDataDir(), "oh-my-aihub");
}

export function statePath(...parts: string[]): string {
  return join(stateDir(), ...parts);
}

/** The plugin's own folder (the installed copy), used for the page snapshot. */
export function pluginRoot(): string {
  return join(import.meta.dir, "..");
}

export interface ResolveOptions {
  /** override, normally OH_MY_AIHUB_NOVADESK */
  env?: string | undefined;
  /** the NovaDesk that started this host */
  ppid?: number;
  platform?: NodeJS.Platform;
  exists?: (path: string) => boolean;
  /** Linux /proc/<pid>/exe reader; a symlink reader, never a file reader */
  readlink?: (path: string) => string;
  /** the parent's command line */
  parentCommand?: () => string;
  /** the parent's working directory, for a relative argv[0] such as ./NovaDesk.app/… */
  parentCwd?: () => string;
  /** `which novadesk` */
  which?: () => string;
}

function defaultParentCommand(ppid: number): string {
  return Bun.spawnSync(["ps", "-p", String(ppid), "-o", "command="]).stdout.toString().trim();
}

function defaultParentCwd(ppid: number): string {
  const out = Bun.spawnSync(["lsof", "-a", "-p", String(ppid), "-d", "cwd", "-Fn"]).stdout.toString();
  const line = out.split("\n").find((l) => l.startsWith("n"));
  return line ? line.slice(1) : "";
}

function defaultWhich(): string {
  return Bun.spawnSync(["which", "novadesk"]).stdout.toString().trim();
}

function looksLikeNovaDesk(path: string): boolean {
  return /^novadesk(\.exe)?$/i.test(basename(path));
}

/**
 * The novadesk binary running this host.
 *
 * The host is a child of the novadesk process, so the parent's executable is the
 * same binary with the same data directory (portable or installed). On Linux the
 * parent's path comes from `/proc/<pid>/exe`, which is a **symlink**: reading the
 * file itself would load a 60 MB executable into memory and return its bytes as
 * the path. A parent that is clearly a novadesk but cannot be resolved is an error,
 * not a reason to use some other installation.
 */
export function resolveNovaDeskBin(opts: ResolveOptions = {}): string {
  const platform = opts.platform ?? process.platform;
  const ppid = opts.ppid ?? process.ppid;
  const exists = opts.exists ?? existsSync;
  const readlink = opts.readlink ?? readlinkSync;
  const parentCommand = opts.parentCommand ?? (() => defaultParentCommand(ppid));
  const parentCwd = opts.parentCwd ?? (() => defaultParentCwd(ppid));
  const which = opts.which ?? defaultWhich;

  const override = opts.env ?? process.env.OH_MY_AIHUB_NOVADESK;
  if (override) {
    if (exists(override)) return override;
    // An explicit override that is gone must not silently become another NovaDesk.
    throw new Error(`OH_MY_AIHUB_NOVADESK is set to ${override}, which does not exist`);
  }

  let unresolvedNovaDesk: string | null = null;

  if (platform === "linux") {
    try {
      const target = readlink(`/proc/${ppid}/exe`).replace(/ \(deleted\)$/, "");
      // The parent is often a shell or a test runner: only a program named
      // novadesk is the NovaDesk that started this host.
      if (target && looksLikeNovaDesk(target)) {
        if (exists(target)) return target;
        unresolvedNovaDesk = target;
      }
    } catch {
      /* the parent is gone or /proc is not mounted */
    }
  }

  try {
    const cmd = parentCommand();
    const argv0 = cmd.split(/\s+/)[0] ?? "";
    if (argv0) {
      if (isAbsolute(argv0)) {
        if (looksLikeNovaDesk(argv0)) {
          if (exists(argv0)) return argv0;
          unresolvedNovaDesk = argv0;
        }
      } else {
        const cwd = parentCwd();
        if (cwd) {
          const candidate = join(cwd, argv0);
          if (looksLikeNovaDesk(argv0)) {
            if (exists(candidate)) return candidate;
            unresolvedNovaDesk = candidate;
          }
        }
      }
    }
  } catch {
    /* ps/lsof unavailable */
  }

  if (unresolvedNovaDesk) {
    throw new Error(
      `the novadesk running this plugin host (${unresolvedNovaDesk}) cannot be resolved; ` +
        `refusing to fall back to another installation. Set OH_MY_AIHUB_NOVADESK to its path.`,
    );
  }

  if (platform === "darwin") {
    const app = "/Applications/novadesk.app/Contents/MacOS/novadesk";
    if (exists(app)) return app;
  }
  const onPath = which();
  if (onPath && exists(onPath)) return onPath;
  throw new Error("cannot locate the novadesk binary (set OH_MY_AIHUB_NOVADESK to its path)");
}
