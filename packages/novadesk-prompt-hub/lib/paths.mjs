// Where the plugin keeps its data and writes backups. Both can be moved
// for a test run without touching the user's own files. The default follows
// NovaDesk's own config folder: XDG_CONFIG_HOME, else ~/.config (also on
// Windows, where NovaDesk keeps C:\Users\<user>\.config\novadesk).
import os from "node:os";
import path from "node:path";

export function defaultDataDir(env = process.env, platform = process.platform, home = os.homedir()) {
  if (env.NOVADESK_PROMPT_HUB_DATA) return path.resolve(env.NOVADESK_PROMPT_HUB_DATA);
  const userHome = env.HOME || home;
  if (platform === "darwin") {
    return path.join(userHome, "Library", "Application Support", "novadesk-prompt-hub");
  }
  return path.join(env.XDG_CONFIG_HOME || path.join(userHome, ".config"), "novadesk-prompt-hub");
}

export function defaultDownloadsDir(env = process.env, home = os.homedir()) {
  if (env.NOVADESK_PROMPT_HUB_DOWNLOADS) return path.resolve(env.NOVADESK_PROMPT_HUB_DOWNLOADS);
  return path.join(env.HOME || home, "Downloads");
}
