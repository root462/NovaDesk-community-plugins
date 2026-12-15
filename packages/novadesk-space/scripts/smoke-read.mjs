import { SpaceRuntime } from "../src/runtime.mjs";

const runtime = await SpaceRuntime.connect({
  settings: { selectedSpaceId: "", access: "read" },
  settingsPath: "/tmp/novadesk-space-smoke-read-only.json",
});

try {
  const state = await runtime.getUiState();
  const result = {
    cliVersion: state.cliVersion,
    loggedIn: state.loggedIn,
    toolCount: state.toolCount,
    access: state.access,
    spaceCount: state.spaces.length,
    firstSpace: state.spaces[0] ?? null,
    connection: null,
  };
  if (state.spaces[0]) result.connection = await runtime.testConnection(state.spaces[0].id);
  console.log(JSON.stringify(result, null, 2));
} finally {
  await runtime.close();
}
