import { SandBaseError } from './errors.ts';

export const DEFAULT_BASE_URL = 'https://api.sandbase.ai';
const MAX_KEY_LENGTH = 4096;
const FORBIDDEN = /[\s\u0000-\u001f\u007f]/;

export type Environment = Record<string, string | undefined>;

export function normalizeApiKey(raw: string, source: string): string {
  const key = raw.trim();
  if (!key) {
    throw new SandBaseError('configuration', source + ' is empty. Create a key in SandBase Console > Developer > API Keys.');
  }
  if (key.length > MAX_KEY_LENGTH || FORBIDDEN.test(key)) {
    throw new SandBaseError('configuration', source + ' is malformed (too long, or contains whitespace or control characters).');
  }
  return key;
}

export function readEnv(input?: PluginInput): Environment {
  const fromInput = input?.novadesk?.env;
  if (fromInput && typeof fromInput === 'object') return fromInput as Environment;
  return {};
}

export function readBaseUrl(input?: PluginInput): string {
  const env = readEnv(input);
  const raw = env.SANDBASE_BASE_URL;
  const value = typeof raw === 'string' && raw.trim() ? raw.trim() : DEFAULT_BASE_URL;
  if (!/^https:\/\/[A-Za-z0-9.-]+(?::\d+)?$/.test(value)) {
    throw new SandBaseError('configuration', 'SANDBASE_BASE_URL must be an https origin without a path, such as https://api.sandbase.ai');
  }
  return value.replace(/\/+$/, '');
}

export interface PluginInput {
  novadesk?: {
    account?: (provider: string) => string;
    env?: Environment;
  };
  [key: string]: unknown;
}