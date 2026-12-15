import { syncOhMyGameAgent } from "./lib/ohmygame-agent.mjs";
import { ensureOhMyGameConnection } from "./lib/ohmygame-connection-store.mjs";
import { novadeskGatewayUrl, novadeskMcpHubUrl, novadeskMcpServer, writeOhMyGameConnections } from "./lib/ohmygame-mcp.mjs";

// Best effort at load: OhMyGame's files are written again whenever NovaDesk picks
// a model for it, so a failure here is worth printing but never worth throwing.
// The plugin host sends console.error to stderr, which novadesk keeps in its log.
export default async function novadeskOhMyGame() {
  const result = await syncOhMyGameAgent().catch((error) => {
    console.error(`novadesk-oh-my-game: could not sync OhMyGame's model files: ${error?.message ?? error}`);
    return undefined;
  });
  if (result?.changed) console.error("novadesk-oh-my-game: rewrote OhMyGame's model files; restart OhMyGame");

  // NovaDesk's MCP reaches OhMyGame as one of its own connections, which is the
  // only MCP a session is given. It is written into OhMyGame's store when the
  // app is closed, and picked up as soon as it closes.
  const gateway = await novadeskGatewayUrl().catch(() => undefined);
  if (gateway) {
    const url = novadeskMcpHubUrl(gateway);
    const settled = await ensureOhMyGameConnection({ url, log: reportConnection }).catch((error) => {
      console.error(`novadesk-oh-my-game: could not add NovaDesk to OhMyGame's MCP connections: ${error?.message ?? error}`);
      return { status: "unwritable" };
    });
    // The store is OhMyGame's own private state, so anything it does not
    // recognize ends the automatic path; a snippet left where it is easy to
    // find does not.
    if (["absent", "unknown", "unwritable"].includes(settled?.status)) {
      const paste = await writeOhMyGameConnections([novadeskMcpServer({ gateway })]).catch(() => undefined);
      if (paste) {
        console.error(`novadesk-oh-my-game: paste ${paste.filePath} into OhMyGame's Settings › MCP connections instead`);
      }
    }
  }
  return {};
}

const SAYS = {
  installed: (result) => `added NovaDesk to OhMyGame's MCP connections (${result.connectionId}); start OhMyGame to use it`,
  updated: (result) => `updated NovaDesk's MCP connection in OhMyGame to NovaDesk's current address (${result.connectionId})`,
  running: () => "OhMyGame is open, so its MCP connection cannot be written yet: it keeps that store in memory and writes it back on any change.",
  // Said once per address, whatever reloads the plugin in between.
  waiting: () => "it will be added the next time OhMyGame is closed, without pasting anything",
  unknown: () => "OhMyGame's connection store is not a shape this knows, so nothing was written to it",
};

function reportConnection(result) {
  const said = SAYS[result.status]?.(result);
  if (said) console.error(`novadesk-oh-my-game: ${said}`);
}
