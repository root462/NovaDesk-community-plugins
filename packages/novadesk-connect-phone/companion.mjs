import { startHost } from './host.mjs';
import { parseRelayUrl } from './protocol.mjs';

const [directory, socket, relayUrl] = process.argv.slice(2);
if (!directory || !socket) process.exit(1);
process.umask(0o077);
startHost(directory, socket, { relay: parseRelayUrl(relayUrl) });
