// Tests never read the user's own files: neither the config
// (~/.config/novadesk/portkey-azure/config.json) nor novadesk's plugin list
// (~/.config/novadesk/plugins.json). Both point at files that do not exist
// before index.ts loads.
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.PORTKEY_AZURE_CONFIG = join(tmpdir(), "portkey-azure-no-such-config.json");
process.env.PORTKEY_AZURE_PLUGINS = join(tmpdir(), "portkey-azure-no-such-plugins.json");
