// Read-only path helpers for novadesk memory and local vector directories.

import { homedir } from "node:os";
import { join } from "node:path";

function configDir() {
  if (process.env.NOVADESK_CONFIG_DIR) return process.env.NOVADESK_CONFIG_DIR;
  if (process.env.XDG_CONFIG_HOME) return join(process.env.XDG_CONFIG_HOME, "novadesk");
  return join(homedir(), ".config", "novadesk");
}

export function memoryDir() {
  return join(configDir(), "memory");
}

export function dataDir() {
  return process.env.NOVADESK_MEMORY_GRAPH_DATA_DIR || join(configDir(), "memory-graph");
}

function cacheDir() {
  if (process.env.NOVADESK_CACHE_DIR) return process.env.NOVADESK_CACHE_DIR;
  if (process.env.XDG_CACHE_HOME) return join(process.env.XDG_CACHE_HOME, "novadesk");
  return join(homedir(), ".cache", "novadesk");
}

export function vectorsDir() {
  return process.env.NOVADESK_VECTORS_PATH || join(cacheDir(), "paraphrase-multilingual-MiniLM-L12-v2");
}
