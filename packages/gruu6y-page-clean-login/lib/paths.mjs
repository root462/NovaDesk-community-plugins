import { homedir } from "node:os";
import { join } from "node:path";

export function novadeskConfigDir(env = process.env) {
  if (env.NOVADESK_CONFIG_DIR) return env.NOVADESK_CONFIG_DIR;
  if (env.XDG_CONFIG_HOME) return join(env.XDG_CONFIG_HOME, "novadesk");
  return join(homedir(), ".config", "novadesk");
}

export function pluginDataDir(env = process.env) {
  return env.NOVADESK_CLEAN_LOGIN_DATA || join(novadeskConfigDir(env), "novadesk-clean-login");
}
