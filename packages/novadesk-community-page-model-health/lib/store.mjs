import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { homedir } from "node:os";

export const DEFAULT_SETTINGS = Object.freeze({
  favorites: [],
  timeoutMs: 20_000,
  concurrency: 3,
  provider: "all",
  query: "",
});

export function cleanSettings(raw = {}) {
  const timeout = Number(raw.timeoutMs);
  const concurrency = Number(raw.concurrency);
  return {
    favorites: Array.isArray(raw.favorites) ? [...new Set(raw.favorites.map(String).filter(Boolean))].slice(0, 2000) : [],
    timeoutMs: Number.isFinite(timeout) ? Math.min(120_000, Math.max(3000, Math.round(timeout))) : DEFAULT_SETTINGS.timeoutMs,
    concurrency: Number.isInteger(concurrency) ? Math.min(8, Math.max(1, concurrency)) : DEFAULT_SETTINGS.concurrency,
    provider: String(raw.provider || "all").slice(0, 120),
    query: String(raw.query || "").slice(0, 200),
  };
}

function defaultConfigDir() {
  return process.env.XDG_CONFIG_HOME ? join(process.env.XDG_CONFIG_HOME, "novadesk") : join(homedir(), ".config", "novadesk");
}

export function createStore(configDir = defaultConfigDir()) {
  const directory = join(configDir, "novadesk-model-health");
  const settingsFile = join(directory, "settings.json");
  const historyFile = join(directory, "history.json");
  let queue = Promise.resolve();

  async function read(file, fallback) {
    try {
      const value = JSON.parse(await readFile(file, "utf8"));
      return value ?? fallback;
    } catch { return fallback; }
  }

  // 串行写 + 临时文件替换，避免连续点击时两个请求互相覆盖。
  function update(task) {
    const result = queue.then(task, task);
    queue = result.catch(() => {});
    return result;
  }

  async function atomicWrite(file, value) {
    const temporary = `${file}.${process.pid}.tmp`;
    await writeFile(temporary, JSON.stringify(value, null, 2));
    await rename(temporary, file);
  }

  return {
    directory,
    async settings() { return cleanSettings(await read(settingsFile, {})); },
    async saveSettings(patch) {
      return update(async () => {
        await mkdir(directory, { recursive: true });
        const next = cleanSettings({ ...await this.settings(), ...(patch || {}) });
        await atomicWrite(settingsFile, next);
        return next;
      });
    },
    async history() {
      const value = await read(historyFile, []);
      return Array.isArray(value) ? value.slice(0, 20) : [];
    },
    async saveRun(run) {
      return update(async () => {
        await mkdir(directory, { recursive: true });
        const history = [run, ...await this.history()].slice(0, 20);
        await atomicWrite(historyFile, history);
        return history;
      });
    },
  };
}
