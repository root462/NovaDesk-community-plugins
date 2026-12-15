// NovaDesk plugin-host entry for the DeepTutor agent.
//
// The moejs agent descriptor cannot touch the filesystem. This host links its
// fixed deeptutor-home path to the real workspace so NovaDesk can detect and
// write it without an environment variable. NovaDesk writes Library MCP picks to
// a Claude-shaped bridge; this module syncs that bridge to DeepTutor's mcp.json
// while running. It opens no network listeners and persists no user environment.

import fs from 'node:fs';
import {
  deeptutorHome,
  linkHome,
  mcpBridgePath,
  mcpConfigPath,
  readJSON,
  statePath,
  writeJSONIfChanged,
} from './lib/constants.mjs';
import {
  ensureBridgeFile,
  syncMcpBridge,
} from './lib/mcp-bridge.mjs';

let bridgeWatcher;

function syncBridge(env = process.env) {
  return syncMcpBridge({
    bridgeFile: mcpBridgePath(env),
    mcpFile: mcpConfigPath(env),
    stateFile: statePath(env),
  });
}

function watchBridge(env) {
  if (bridgeWatcher) return;
  const bridgeFile = mcpBridgePath(env);
  try {
    let pending;
    bridgeWatcher = fs.watch(bridgeFile, () => {
      clearTimeout(pending);
      pending = setTimeout(() => {
        try {
          syncBridge(env);
        } catch (error) {
          console.error('[novadesk-agent-deeptutor] MCP bridge:', error.message);
        }
      }, 100);
      pending.unref?.();
    });
    bridgeWatcher.on('error', (error) => console.error('[novadesk-agent-deeptutor] MCP bridge watch:', error.message));
    bridgeWatcher.unref?.();
  } catch (error) {
    console.error('[novadesk-agent-deeptutor] MCP bridge watch:', error.message);
  }
}

function installation(env) {
  // Before anything else: the Agents page detects and writes DeepTutor through this link.
  const home = linkHome(env);
  if (!home.ok) console.error('[novadesk-agent-deeptutor] home link:', home.reason);
  const bridgeFile = mcpBridgePath(env);
  const mcpFile = mcpConfigPath(env);
  const bridge = { created: ensureBridgeFile(bridgeFile), path: bridgeFile };
  const mcp = syncBridge(env);
  watchBridge(env);
  return { deeptutorHome: deeptutorHome(env) || null, home, mcpFile: mcpFile || null, bridge, mcp };
}

async function runPlugin(input, options, env = process.env) {
  const result = installation(env);
  const file = statePath(env);
  writeJSONIfChanged(file, {
    ...(readJSON(file, {}) || {}),
    lastLoad: result,
    lastLoadAt: new Date().toISOString(),
  });
  return {};
}

export default {
  id: 'deeptutor-agent',
  server: runPlugin,
};
