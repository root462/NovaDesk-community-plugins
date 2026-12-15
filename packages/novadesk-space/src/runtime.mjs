import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { connectAppServer } from "./app-server.mjs";
import { createSpaceCatalog } from "./catalog.mjs";
import { createPolicy, TOOL_CLASSIFICATIONS } from "./policy.mjs";

const execFileAsync = promisify(execFile);

function toolData(result) {
  if (result.structuredContent && typeof result.structuredContent === "object" && !Array.isArray(result.structuredContent)) {
    return result.structuredContent;
  }
  if (result.text) {
    try {
      return JSON.parse(result.text);
    } catch {
      throw new Error("ChatGPT Space returned text instead of the expected structured data");
    }
  }
  throw new Error("ChatGPT Space returned no structured data");
}

function assertSuccessful(result) {
  if (result.isError) {
    throw new Error(result.text || JSON.stringify(result.structuredContent) || "ChatGPT Space tool failed");
  }
  return result;
}

export class SpaceRuntime {
  constructor({ client, catalog, settings, settingsPath, cliVersion }) {
    this.client = client;
    this.catalog = catalog;
    this.settings = settings;
    this.settingsPath = settingsPath;
    this.cliVersion = cliVersion;
    this.spaces = [];
    this.spacesLoaded = false;
    this.#applyPolicy();
  }

  static async connect({ client, settings, settingsPath, clientOptions = {}, command = "codex" } = {}) {
    const ownedClient = client ?? await connectAppServer(clientOptions);
    try {
      const catalog = createSpaceCatalog(await ownedClient.discoverSpaceTools());
      let cliVersion = "unknown";
      if (!client) {
        const { stdout } = await execFileAsync(command, ["--version"], { timeout: 5000 });
        cliVersion = stdout.trim().replace(/^codex-cli\s*/, "");
      }
      return new SpaceRuntime({ client: ownedClient, catalog, settings, settingsPath, cliVersion });
    } catch (error) {
      if (!client) await ownedClient.close();
      throw error;
    }
  }

  #applyPolicy() {
    this.policy = createPolicy(this.catalog, { level: this.settings.access });
  }

  get exposedCatalog() {
    return this.catalog.filter((entry) => Object.hasOwn(TOOL_CLASSIFICATIONS, entry.key));
  }

  getStatus() {
    return {
      cliVersion: this.cliVersion,
      loggedIn: Boolean(this.client.threadId),
      authStatus: this.client.serverStatus?.authStatus ?? "unknown",
      toolCount: this.catalog.length,
      selectedSpaceId: this.settings.selectedSpaceId,
      ...this.policy.status(),
    };
  }

  async execute(key, args = {}) {
    this.policy.assertEnabled(key);
    const entry = this.catalog.find((candidate) => candidate.key === key);
    if (!entry) throw new Error(`ChatGPT Space tool is not in the discovered catalog: ${key}`);
    const forwarded = { ...args };
    if (entry.inputSchema.properties?.space_id && this.settings.selectedSpaceId) {
      const current = forwarded.space_id;
      if (current === undefined || current === null || current === "") {
        forwarded.space_id = this.settings.selectedSpaceId;
      }
    }
    return assertSuccessful(await this.client.callTool(entry.upstreamName, forwarded));
  }

  async #read(key, args = {}) {
    const entry = this.catalog.find((candidate) => candidate.key === key);
    if (!entry) throw new Error(`ChatGPT Space account does not provide ${key}`);
    return toolData(assertSuccessful(await this.client.callTool(entry.upstreamName, args)));
  }

  async refreshSpaces() {
    const spaces = [];
    const cursors = new Set();
    let cursor;
    for (let page = 0; page < 100; page += 1) {
      const data = await this.#read("list_spaces", { limit: 100, ...(cursor ? { cursor } : {}) });
      if (!Array.isArray(data.items)) throw new Error("list_spaces returned no items array");
      for (const space of data.items) {
        if (typeof space.id !== "string" || typeof space.name !== "string") {
          throw new Error("list_spaces returned an item without an id and name");
        }
        spaces.push({ id: space.id, name: space.name, rootPageId: space.root_page_id, canEdit: space.can_edit });
      }
      cursor = data.next_cursor;
      if (!cursor) {
        this.spaces = spaces;
        this.spacesLoaded = true;
        return this.#uiState();
      }
      if (cursors.has(cursor)) throw new Error("list_spaces repeated a pagination cursor");
      cursors.add(cursor);
    }
    throw new Error("list_spaces exceeded 100 pages");
  }

  #uiState() {
    return {
      cliVersion: this.cliVersion,
      loggedIn: Boolean(this.client.threadId),
      accountLabel: "Current Codex CLI account",
      toolCount: this.catalog.length,
      selectedSpaceId: this.settings.selectedSpaceId,
      access: this.settings.access,
      spaces: this.spaces.map((space) => ({ id: space.id, name: space.name })),
    };
  }

  async getUiState() {
    if (!this.spacesLoaded) await this.refreshSpaces();
    return this.#uiState();
  }

  async testConnection(spaceId) {
    if (typeof spaceId !== "string" || !spaceId) throw new Error("Select a Space to test");
    const data = await this.#read("get_space", { space_id: spaceId });
    return { ok: true, message: `Connected to ${data.name || spaceId}` };
  }

  async saveSelection({ spaceId, access }) {
    if (typeof spaceId !== "string") throw new Error("spaceId must be a string");
    if (spaceId) await this.testConnection(spaceId);
    const next = { selectedSpaceId: spaceId, access };
    const { saveSpaceSettings } = await import("./settings.mjs");
    this.settings = await saveSpaceSettings(this.settingsPath, next);
    this.#applyPolicy();
    return this.#uiState();
  }

  async close() {
    await this.client.close();
  }
}
