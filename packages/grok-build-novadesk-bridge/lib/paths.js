import os from 'node:os';
import path from 'node:path';

// Names the user sees on disk: config root, release root, service unit and the
// native process. They follow the package name, not the Cursor app.
export const ROOT_DIR = 'grok-build-novadesk-bridge';
export const DATA_DIR = 'grok-build-novadesk-bridge';
export const LABEL = 'local.novadesk.grok-build-bridge';
export const BINARY = 'grok-build-novadesk-bridge';

// Names used before the 0.4.1 rename. setup() migrates them instead of leaving
// a second root, a second service unit and a second agent behind.
export const LEGACY_ROOT_DIR = 'novadesk-cursor-bridge';
export const LEGACY_DATA_DIR = 'novadesk-cursor-bridge';
export const LEGACY_LABEL = 'local.novadesk.cursor-bridge';
export const LEGACY_BINARY = 'cursor-novadesk-bridge';

export function binaryName(platform = process.platform) {
  return platform === 'win32' ? `${BINARY}.exe` : BINARY;
}

export function legacyBinaryName(platform = process.platform) {
  return platform === 'win32' ? `${LEGACY_BINARY}.exe` : LEGACY_BINARY;
}

// CURSOR_BRIDGE_ROOT stays supported: it is documented, and scripts and tests
// already depend on it. The prefixed name is preferred when both are set.
export function rootDir(home = os.homedir(), env = process.env) {
  return env.GROK_BUILD_BRIDGE_ROOT || env.CURSOR_BRIDGE_ROOT || path.join(home, '.config', ROOT_DIR);
}
