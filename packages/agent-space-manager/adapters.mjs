// adapters.mjs
// Native-format component adapters & ownership manifest manager.
// Guarantees non-destructive syncs:
// 1. Creates a `.asm-bak` backup before modifying any existing user-owned config file.
// 2. Tracks every junction, file copy, JSON key, and Markdown/TOML block in `.asm-state/<id>.json`.
// 3. Only prunes items that Agent Space Manager itself created (or legacy junctions pointing inside hubRoot).

import fs from "node:fs";
import path from "node:path";
import {
  getHomeDir,
  resolveEffectiveAgentPaths,
  resolveEffectiveProjectPaths,
} from "./agents.mjs";

const BLOCK_START_MD = "<!-- agent-space-manager:start -->";
const BLOCK_END_MD = "<!-- agent-space-manager:end -->";
const BLOCK_START_TOML = "# >>> agent-space-manager";
const BLOCK_END_TOML = "# <<< agent-space-manager";

export function ensureDir(dirPath) {
  if (dirPath && !fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
  }
}

export function getStateDir() {
  const dir = path.join(getHomeDir(), ".agent-space-manager", "state");
  ensureDir(dir);
  return dir;
}

export function getStateFilePath(ownerId) {
  const safeId = String(ownerId || "default").replace(/[^a-zA-Z0-9_-]/g, "_");
  return path.join(getStateDir(), `${safeId}.json`);
}

export function loadOwnershipState(ownerId) {
  const file = getStateFilePath(ownerId);
  try {
    if (fs.existsSync(file)) {
      const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
      return {
        meta: parsed.meta && typeof parsed.meta === "object" ? parsed.meta : null,
        links: Array.isArray(parsed.links) ? parsed.links : [],
        files: Array.isArray(parsed.files) ? parsed.files : [],
        jsonKeys: parsed.jsonKeys && typeof parsed.jsonKeys === "object" ? parsed.jsonKeys : {},
        blocks: Array.isArray(parsed.blocks) ? parsed.blocks : [],
      };
    }
  } catch {}
  return { meta: null, links: [], files: [], jsonKeys: {}, blocks: [] };
}

export function saveOwnershipState(ownerId, state) {
  const file = getStateFilePath(ownerId);
  ensureDir(path.dirname(file));
  fs.writeFileSync(file, JSON.stringify(state, null, 2), "utf8");
}

export function deleteOwnershipState(ownerId) {
  const file = getStateFilePath(ownerId);
  try {
    if (fs.existsSync(file)) {
      fs.unlinkSync(file);
      return true;
    }
  } catch {}
  return false;
}

export function listAllOwnershipStates() {
  const dir = getStateDir();
  const results = [];
  try {
    if (fs.existsSync(dir)) {
      for (const name of fs.readdirSync(dir)) {
        if (name.endsWith(".json")) {
          const ownerId = name.slice(0, -5);
          const state = loadOwnershipState(ownerId);
          results.push({ ownerId, file: path.join(dir, name), ...state });
        }
      }
    }
  } catch {}
  return results;
}

export function ensureBackupOnce(filePath) {
  try {
    if (fs.existsSync(filePath)) {
      const bak = `${filePath}.asm-bak`;
      if (!fs.existsSync(bak)) {
        fs.copyFileSync(filePath, bak);
      }
    }
  } catch {}
}

/**
 * Extracts simple YAML frontmatter key/values (e.g. name, description) and Markdown body.
 */
export function parseMarkdownFrontmatter(raw = "") {
  const text = String(raw || "").replace(/^\uFEFF/, "");
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!m) {
    return { frontmatter: {}, body: text.trim() };
  }
  const yamlBlock = m[1];
  const body = m[2].trim();
  const fm = {};
  for (const line of yamlBlock.split(/\r?\n/)) {
    const kv = line.match(/^([a-zA-Z0-9_-]+)\s*:\s*(.+)$/);
    if (kv) {
      const key = kv[1];
      let val = kv[2].trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      fm[key] = val;
    }
  }
  return { frontmatter: fm, body };
}

/**
 * Checks whether a target path is located inside any known hub path or plugin source path.
 */
export function isTargetInsideHub(targetPath, activePlugins = [], hubRoot = "") {
  if (!targetPath) return false;
  const resolved = path.resolve(targetPath).toLowerCase();
  if (hubRoot) {
    const hubRes = path.resolve(hubRoot).toLowerCase();
    if (resolved.startsWith(hubRes)) return true;
  }
  for (const p of activePlugins) {
    if (p.path) {
      const pRes = path.resolve(p.path).toLowerCase();
      const parentRes = path.dirname(pRes).toLowerCase();
      if (resolved.startsWith(pRes) || resolved.startsWith(parentRes)) return true;
    }
  }
  if (resolved.includes("ai agent space") || resolved.includes("ai-agent-space")) {
    return true;
  }
  return false;
}

/**
 * Resolves relative command/script paths in a plugin's mcp_config.json against pluginPath
 * when the referenced file exists inside the plugin directory.
 */
export function resolvePluginMcpPaths(srvDef, pluginPath) {
  if (!srvDef || typeof srvDef !== "object" || !pluginPath) return srvDef;
  const resolved = { ...srvDef };
  if (typeof resolved.command === "string" && resolved.command.trim()) {
    const cmd = resolved.command.trim();
    if (!path.isAbsolute(cmd) && (cmd.includes("/") || cmd.includes("\\") || cmd.startsWith("."))) {
      const candidate = path.join(pluginPath, cmd);
      if (fs.existsSync(candidate)) {
        resolved.command = path.resolve(candidate);
      }
    }
  }
  if (Array.isArray(resolved.args)) {
    resolved.args = resolved.args.map((arg) => {
      if (typeof arg !== "string" || !arg.trim()) return arg;
      const trimmed = arg.trim();
      if (!path.isAbsolute(trimmed) && !trimmed.startsWith("-")) {
        const candidate = path.join(pluginPath, trimmed);
        if (fs.existsSync(candidate)) {
          return path.resolve(candidate);
        }
      }
      return arg;
    });
  }
  return resolved;
}

/**
 * Collects all enabled skills, MCP server configs, rules, subagents, and hooks from the active plugin list.
 */
export function collectEnabledComponents(allPlugins = [], enabledMap = {}) {
  const skills = []; // { name, sourceDir, pluginId }
  const seenSkills = new Set();
  const mcpServers = {}; // { [serverName]: serverDef }
  const mcpServerPlugins = {}; // { [serverName]: pluginId }
  const rules = []; // { name, sourceFile, pluginId }
  const seenRules = new Set();
  const agents = []; // { name, sourceFile, pluginId }
  const seenAgents = new Set();
  const hooks = []; // { id, def, pluginId }
  const seenHooks = new Set();
  const apps = []; // { id, name, sourceDir, pluginId, env, executable }
  const seenApps = new Set();
  const conflicts = [];

  for (const plugin of allPlugins) {
    const isEnabled = Boolean(
      enabledMap &&
      (enabledMap[plugin.id] === true ||
        (plugin.isRootSkills && enabledMap[plugin.id] !== false && Object.values(enabledMap).some((v) => v === true)))
    );
    if (!isEnabled || !plugin.path || !fs.existsSync(plugin.path)) continue;

    // 0. Apps (standalone <hubRoot>/app/<name> or plugin-bundled apps/)
    if (plugin.isApp) {
      const appName = plugin.appName || plugin.id;
      if (!seenApps.has(appName)) {
        seenApps.add(appName);
        apps.push({
          id: plugin.id,
          name: appName,
          sourceDir: plugin.path,
          pluginId: plugin.id,
          env: plugin.appEnv || null,
          executable: plugin.appExecutable || null,
        });
      }
    } else if (Array.isArray(plugin.apps) && plugin.apps.length > 0) {
      for (const aName of plugin.apps) {
        const appDirCandidates = [path.join(plugin.path, "apps", aName), path.join(plugin.path, "app", aName)];
        const appDir = appDirCandidates.find((d) => fs.existsSync(d));
        if (appDir && !seenApps.has(aName)) {
          seenApps.add(aName);
          apps.push({
            id: `${plugin.id}/${aName}`,
            name: aName,
            sourceDir: appDir,
            pluginId: plugin.id,
            env: null,
            executable: null,
          });
        }
      }
    }

    // 1. Skills
    for (const sName of plugin.skills || []) {
      const skillDir = plugin.isRootSkills
        ? path.join(plugin.path, sName)
        : path.join(plugin.path, "skills", sName);
      if (!fs.existsSync(skillDir)) continue;
      if (seenSkills.has(sName)) {
        conflicts.push({ type: "skill", name: sName, pluginId: plugin.id, reason: "duplicate skill name" });
        continue;
      }
      seenSkills.add(sName);
      skills.push({ name: sName, sourceDir: skillDir, pluginId: plugin.id });
    }

    // 2. MCP Servers
    const mcpFile = path.join(plugin.path, "mcp_config.json");
    if (plugin.hasMcp && fs.existsSync(mcpFile)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(mcpFile, "utf8"));
        const servers = parsed.mcpServers || parsed.servers || {};
        for (const [srvName, srvDef] of Object.entries(servers)) {
          if (srvDef && typeof srvDef === "object") {
            mcpServers[srvName] = resolvePluginMcpPaths(srvDef, plugin.path);
            mcpServerPlugins[srvName] = plugin.id;
          }
        }
      } catch {}
    }

    // 3. Rules
    const rulesDir = path.join(plugin.path, "rules");
    for (const rName of plugin.rules || []) {
      const ruleFile = path.join(rulesDir, rName);
      if (fs.existsSync(ruleFile) && !seenRules.has(rName)) {
        seenRules.add(rName);
        rules.push({ name: rName, sourceFile: ruleFile, pluginId: plugin.id });
      }
    }

    // 4. Subagents
    const agentsDir = path.join(plugin.path, "agents");
    for (const aName of plugin.agents || []) {
      const agentFile = path.join(agentsDir, aName);
      if (fs.existsSync(agentFile) && !seenAgents.has(aName)) {
        seenAgents.add(aName);
        agents.push({ name: aName, sourceFile: agentFile, pluginId: plugin.id });
      }
    }

    // 5. Hooks
    const hooksFile = path.join(plugin.path, "hooks.json");
    if (plugin.hasHooks && fs.existsSync(hooksFile)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(hooksFile, "utf8"));
        const list = Array.isArray(parsed) ? parsed : (parsed.hooks || []);
        for (const h of list) {
          const hId = typeof h === "string" ? h : (h.id || h.name);
          if (hId && !seenHooks.has(hId)) {
            seenHooks.add(hId);
            hooks.push({ id: hId, def: h, pluginId: plugin.id });
          }
        }
      } catch {}
    }
  }

  return { skills, mcpServers, mcpServerPlugins, rules, agents, hooks, apps, conflicts };
}

/**
 * Checks whether a directory is managed/owned by Agent Space Manager via .asm-owned.json
 */
export function isAsmOwnedDirectory(dirPath) {
  try {
    return fs.existsSync(path.join(dirPath, ".asm-owned.json"));
  } catch {
    return false;
  }
}

/**
 * Materializes a single skill directory with real top-level files (especially SKILL.md)
 * and child links for subfolders, bypassing Go os.ReadDir Windows junction issues.
 */
export function materializeSkillDir(sourceDir, destDir, ownerId = "asm", createJunctionFn = null) {
  try {
    ensureDir(destDir);
    const markerPath = path.join(destDir, ".asm-owned.json");
    fs.writeFileSync(
      markerPath,
      JSON.stringify({ owner: ownerId, source: sourceDir, type: "skill", updatedAt: Date.now() }, null, 2),
      "utf8"
    );

    const entries = fs.readdirSync(sourceDir, { withFileTypes: true });
    for (const ent of entries) {
      if (ent.name === ".asm-owned.json" || ent.name === ".git") continue;
      const srcChild = path.join(sourceDir, ent.name);
      const destChild = path.join(destDir, ent.name);
      if (ent.isFile()) {
        try {
          fs.copyFileSync(srcChild, destChild);
        } catch {}
      } else if (ent.isDirectory()) {
        if (createJunctionFn) {
          createJunctionFn(srcChild, destChild);
        } else {
          try {
            ensureDir(destChild);
          } catch {}
        }
      }
    }
    return { success: true };
  } catch (err) {
    return { success: false, error: err.message };
  }
}

/**
 * Materializes a plugin bundle into a real directory containing real top-level files,
 * real skills directory with materialized skill subfolders, and child junctions for subfolders.
 */
export function materializePluginBundle(sourceDir, destDir, ownerId = "asm", createJunctionFn = null) {
  try {
    ensureDir(destDir);
    const markerPath = path.join(destDir, ".asm-owned.json");
    fs.writeFileSync(
      markerPath,
      JSON.stringify({ owner: ownerId, source: sourceDir, type: "plugin", updatedAt: Date.now() }, null, 2),
      "utf8"
    );

    const entries = fs.readdirSync(sourceDir, { withFileTypes: true });
    for (const ent of entries) {
      if (ent.name === ".asm-owned.json" || ent.name === ".git") continue;
      const srcChild = path.join(sourceDir, ent.name);
      const destChild = path.join(destDir, ent.name);

      if (ent.isFile()) {
        try {
          fs.copyFileSync(srcChild, destChild);
        } catch {}
      } else if (ent.isDirectory()) {
        if (ent.name === "skills") {
          ensureDir(destChild);
          try {
            const subSkills = fs.readdirSync(srcChild, { withFileTypes: true });
            for (const sub of subSkills) {
              if (sub.isDirectory() || sub.isSymbolicLink()) {
                const subSrc = path.join(srcChild, sub.name);
                const subDest = path.join(destChild, sub.name);
                materializeSkillDir(subSrc, subDest, ownerId, createJunctionFn);
              }
            }
          } catch {}
        } else if (ent.name === "rules" || ent.name === "agents") {
          ensureDir(destChild);
          try {
            const subFiles = fs.readdirSync(srcChild, { withFileTypes: true });
            for (const sf of subFiles) {
              if (sf.isFile()) {
                fs.copyFileSync(path.join(srcChild, sf.name), path.join(destChild, sf.name));
              }
            }
          } catch {}
        } else {
          if (createJunctionFn) {
            createJunctionFn(srcChild, destChild);
          } else {
            ensureDir(destChild);
          }
        }
      }
    }
    return { success: true };
  } catch (err) {
    return { success: false, error: err.message };
  }
}

/**
 * Syncs plugin bundles into primaryDir (e.g. ~/.gemini/config/plugins) using real-directory
 * materialization on Windows with .asm-owned.json markers, while strictly preserving foreign symlinks and folders.
 */
export function syncPluginBundles(
  primaryDir,
  activePluginMap,
  prevLinks = [],
  createJunctionFn = null,
  removeJunctionFn = null,
  allPlugins = [],
  ownerId = "asm"
) {
  ensureDir(primaryDir);
  const bundleLinks = [];
  const results = [];
  const prevLinksSet = new Set((prevLinks || []).map((p) => path.resolve(p)));

  // 1. Prune stale owned junctions or ASM-owned directories
  try {
    const existingEntries = fs.readdirSync(primaryDir);
    for (const entryName of existingEntries) {
      const entryPath = path.join(primaryDir, entryName);
      const resolvedEntry = path.resolve(entryPath);
      try {
        const stat = fs.lstatSync(entryPath);
        if (stat.isSymbolicLink()) {
          let currentTarget = "";
          try {
            currentTarget = fs.readlinkSync(entryPath);
          } catch {}

          const isOwned = prevLinksSet.has(resolvedEntry) || isTargetInsideHub(currentTarget, allPlugins);
          if (!isOwned) continue; // Foreign user symlink — preserve!

          const activeTarget = activePluginMap.get(entryName);
          const targetMatches =
            activeTarget && currentTarget && path.resolve(currentTarget) === path.resolve(activeTarget);
          if (!targetMatches) {
            if (removeJunctionFn) removeJunctionFn(entryPath);
            else {
              try { fs.unlinkSync(entryPath); } catch {}
            }
            results.push({ plugin: entryName, action: "unlinked", success: true });
          }
        } else if (stat.isDirectory()) {
          const isAsmDir = isAsmOwnedDirectory(entryPath) || prevLinksSet.has(resolvedEntry) || isTargetInsideHub(entryPath, allPlugins, resolveHubRoot());
          const hasPluginJson = fs.existsSync(path.join(entryPath, "plugin.json"));
          if ((isAsmDir || !hasPluginJson) && !activePluginMap.has(entryName)) {
            try { fs.rmSync(entryPath, { recursive: true, force: true }); } catch {}
            results.push({ plugin: entryName, action: "unlinked", success: true });
          }
        }
      } catch {}
    }
  } catch {}

  // 2. Materialize or update active plugin bundles
  for (const [pluginId, sourcePath] of activePluginMap.entries()) {
    const linkPath = path.join(primaryDir, pluginId);
    let isSym = false;
    try {
      const st = fs.lstatSync(linkPath);
      isSym = st.isSymbolicLink();
    } catch {}

    if (isSym) {
      if (removeJunctionFn) removeJunctionFn(linkPath);
      else {
        try { fs.unlinkSync(linkPath); } catch {}
      }
    }

    const res = materializePluginBundle(sourcePath, linkPath, ownerId, createJunctionFn);
    if (res.success) {
      bundleLinks.push(path.resolve(linkPath));
    }
    results.push({ plugin: pluginId, action: "linked", ...res });
  }

  return { bundleLinks, results };
}

/**
 * Syncs individual skill directories (<skillsDir>/<skill-name> -> <plugin>/skills/<skill-name>)
 * while preserving user-created skills and non-owned symlinks.
 * Materializes real directories with .asm-owned.json so Go os.ReadDir never skips skills on Windows.
 */
export function syncFlattenedSkills(
  skills,
  skillsDir,
  prevLinks = [],
  createJunctionFn = null,
  removeJunctionFn = null,
  allPlugins = [],
  ownerId = "asm"
) {
  const nextLinks = [];
  const results = [];
  if (!skillsDir) return { nextLinks, results };

  try {
    const dirStat = fs.lstatSync(skillsDir);
    if (dirStat.isSymbolicLink()) {
      if (removeJunctionFn) removeJunctionFn(skillsDir);
      else {
        try { fs.unlinkSync(skillsDir); } catch {}
      }
    }
  } catch {}

  ensureDir(skillsDir);

  const desiredMap = new Map();
  for (const s of skills) {
    desiredMap.set(s.name, s.sourceDir);
  }

  const prevSet = new Set((prevLinks || []).map((p) => path.resolve(p)));

  // 1. Prune previously owned links or ASM-owned directories in skillsDir that are no longer desired
  try {
    const entries = fs.readdirSync(skillsDir);
    for (const entryName of entries) {
      const entryPath = path.join(skillsDir, entryName);
      const resolvedEntry = path.resolve(entryPath);
      try {
        const stat = fs.lstatSync(entryPath);
        if (stat.isSymbolicLink()) {
          let currentTarget = "";
          try {
            currentTarget = fs.readlinkSync(entryPath);
          } catch {}
          const isOwned = prevSet.has(resolvedEntry) || isTargetInsideHub(currentTarget, allPlugins);
          if (!isOwned) continue; // Foreign user symlink — never touch!

          const desiredTarget = desiredMap.get(entryName);
          const matchesDesired =
            desiredTarget && currentTarget && path.resolve(currentTarget) === path.resolve(desiredTarget);
          if (!matchesDesired) {
            if (removeJunctionFn) removeJunctionFn(entryPath);
            else {
              try { fs.unlinkSync(entryPath); } catch {}
            }
            results.push({ skill: entryName, action: "unlinked", success: true });
          }
        } else if (stat.isDirectory()) {
          const isAsmDir = isAsmOwnedDirectory(entryPath) || prevSet.has(resolvedEntry);
          if (isAsmDir && !desiredMap.has(entryName)) {
            fs.rmSync(entryPath, { recursive: true, force: true });
            results.push({ skill: entryName, action: "unlinked", success: true });
          }
        }
      } catch {}
    }
  } catch {}

  // Also clean any prevLinks that lived in a previous skillsDir if configPath changed
  for (const oldLink of prevLinks || []) {
    if (path.dirname(path.resolve(oldLink)) !== path.resolve(skillsDir)) {
      if (removeJunctionFn) removeJunctionFn(oldLink);
      else {
        try {
          if (fs.existsSync(oldLink)) {
            const st = fs.lstatSync(oldLink);
            if (st.isSymbolicLink()) fs.unlinkSync(oldLink);
            else if (isAsmOwnedDirectory(oldLink)) fs.rmSync(oldLink, { recursive: true, force: true });
          }
        } catch {}
      }
    }
  }

  // 2. Create or verify desired skill directories
  for (const [skillName, sourceDir] of desiredMap.entries()) {
    const linkPath = path.join(skillsDir, skillName);
    let isSym = false;
    try {
      const st = fs.lstatSync(linkPath);
      isSym = st.isSymbolicLink();
    } catch {}

    if (isSym) {
      if (removeJunctionFn) removeJunctionFn(linkPath);
      else {
        try { fs.unlinkSync(linkPath); } catch {}
      }
    }

    const res = materializeSkillDir(sourceDir, linkPath, ownerId, createJunctionFn);
    if (res.success) {
      nextLinks.push(path.resolve(linkPath));
    }
    results.push({ skill: skillName, action: "linked", ...res });
  }

  return { nextLinks, results };
}

/**
 * Syncs enabled App components (e.g. ms-playwright) into an agent's apps/ directory using directory junctions/symlinks.
 * Never duplicates large binary trees and strictly preserves foreign user directories and symlinks.
 */
export function syncApps(
  apps = [],
  appsDir,
  prevLinks = [],
  createJunctionFn = null,
  removeJunctionFn = null,
  allPlugins = [],
  ownerId = "asm"
) {
  const nextLinks = [];
  const results = [];
  if (!appsDir) return { nextLinks, results };

  const desiredMap = new Map();
  for (const a of apps || []) {
    if (a?.name && a?.sourceDir && fs.existsSync(a.sourceDir)) {
      desiredMap.set(a.name, a);
    }
  }

  const prevSet = new Set((prevLinks || []).map((p) => path.resolve(p)));
  const unlinkTarget = (targetPath) => {
    if (removeJunctionFn) {
      removeJunctionFn(targetPath);
    } else {
      try {
        const st = fs.lstatSync(targetPath);
        if (st.isSymbolicLink()) fs.unlinkSync(targetPath);
        else if (isAsmOwnedDirectory(targetPath)) fs.rmSync(targetPath, { recursive: true, force: true });
      } catch {}
    }
  };

  // 1. Prune obsolete ASM-owned links in appsDir
  if (fs.existsSync(appsDir)) {
    try {
      for (const entryName of fs.readdirSync(appsDir)) {
        const entryPath = path.join(appsDir, entryName);
        const resolvedEntry = path.resolve(entryPath);
        try {
          const stat = fs.lstatSync(entryPath);
          if (stat.isSymbolicLink()) {
            let currentTarget = "";
            try {
              currentTarget = fs.readlinkSync(entryPath);
            } catch {}
            const isOwned = prevSet.has(resolvedEntry) || isTargetInsideHub(currentTarget, allPlugins);
            if (!isOwned) continue;

            const desired = desiredMap.get(entryName);
            const matchesDesired =
              desired && currentTarget && path.resolve(currentTarget) === path.resolve(desired.sourceDir);
            if (!matchesDesired) {
              unlinkTarget(entryPath);
              results.push({ app: entryName, action: "unlinked", success: true });
            }
          } else if (stat.isDirectory() && isAsmOwnedDirectory(entryPath) && !desiredMap.has(entryName)) {
            fs.rmSync(entryPath, { recursive: true, force: true });
            results.push({ app: entryName, action: "unlinked", success: true });
          }
        } catch {}
      }
    } catch {}
  }

  // Clean any prevLinks from a previous appsDir
  for (const oldLink of prevLinks || []) {
    if (path.dirname(path.resolve(oldLink)) !== path.resolve(appsDir)) {
      unlinkTarget(oldLink);
    }
  }

  if (desiredMap.size === 0) {
    try {
      if (fs.existsSync(appsDir) && fs.readdirSync(appsDir).length === 0) {
        fs.rmSync(appsDir, { recursive: true, force: true });
      }
    } catch {}
    return { nextLinks, results };
  }

  ensureDir(appsDir);

  // 2. Link desired apps
  for (const [appName, appDef] of desiredMap.entries()) {
    const linkPath = path.join(appsDir, appName);
    const resolvedLink = path.resolve(linkPath);

    if (fs.existsSync(linkPath) || (() => { try { fs.lstatSync(linkPath); return true; } catch { return false; } })()) {
      try {
        const st = fs.lstatSync(linkPath);
        if (st.isSymbolicLink()) {
          let currentTarget = "";
          try {
            currentTarget = fs.readlinkSync(linkPath);
          } catch {}
          if (currentTarget && path.resolve(currentTarget) === path.resolve(appDef.sourceDir)) {
            nextLinks.push(resolvedLink);
            results.push({ app: appName, action: "linked", success: true });
            continue;
          }
          const isOwned = prevSet.has(resolvedLink) || isTargetInsideHub(currentTarget, allPlugins);
          if (!isOwned) {
            results.push({ app: appName, action: "conflict", success: false, error: "Foreign symlink exists" });
            continue;
          }
          unlinkTarget(linkPath);
        } else {
          results.push({ app: appName, action: "conflict", success: false, error: "User-owned directory exists" });
          continue;
        }
      } catch {}
    }

    let ok = false;
    if (createJunctionFn) {
      const res = createJunctionFn(appDef.sourceDir, linkPath);
      ok = Boolean(res === true || res?.success);
    } else {
      try {
        fs.symlinkSync(appDef.sourceDir, linkPath, process.platform === "win32" ? "junction" : "dir");
        ok = true;
      } catch {
        ok = false;
      }
    }
    if (ok) {
      nextLinks.push(resolvedLink);
      results.push({ app: appName, action: "linked", success: true });
    } else {
      results.push({ app: appName, action: "failed", success: false, error: `Failed to link ${appName}` });
    }
  }

  return { nextLinks, results };
}

/**
 * Generates `/` quick-action slash command files (in ~/.config/opencode/commands, ~/.claude/commands,
 * ~/.cursor/commands, ~/.codeium/windsurf/global_workflows, Code/User/prompts, ~/.gemini/commands, etc.)
 * so every enabled skill is immediately available in the agent's `/` autocomplete menu.
 */
export function syncSkillSlashCommands(skills = [], commandsSpec = null, prevOwnedFiles = []) {
  if (!commandsSpec) return { nextFiles: [] };
  const dir = typeof commandsSpec === "string" ? commandsSpec : commandsSpec.dir;
  const suffix = typeof commandsSpec === "object" && commandsSpec.suffix ? commandsSpec.suffix : ".md";
  const format = typeof commandsSpec === "object" && commandsSpec.format ? commandsSpec.format : "markdown-command";
  if (!dir) return { nextFiles: [] };

  const prevSet = new Set((prevOwnedFiles || []).map((f) => path.resolve(f)));
  const nextFiles = [];

  if ((!skills || skills.length === 0) && prevSet.size === 0) {
    return { nextFiles: [] };
  }

  ensureDir(dir);

  const desiredMap = new Map();
  for (const s of skills || []) {
    const destName = `${s.name}${suffix}`;
    const destPath = path.resolve(path.join(dir, destName));
    desiredMap.set(destPath, s);
  }

  // Prune previously owned command files that are no longer enabled
  for (const oldFile of prevSet) {
    if (!desiredMap.has(oldFile)) {
      try {
        if (fs.existsSync(oldFile)) fs.unlinkSync(oldFile);
      } catch {}
    }
  }

  // Write or update active slash command files
  for (const [destResolved, skill] of desiredMap.entries()) {
    if (fs.existsSync(destResolved) && !prevSet.has(destResolved)) {
      // Check if an existing file was previously generated by us via marker or skip user-owned file
      try {
        const existingContent = fs.readFileSync(destResolved, "utf8");
        if (!existingContent.includes("SKILL.md")) {
          continue; // Respect pre-existing user command file
        }
      } catch {
        continue;
      }
    }

    const skillMdPath = path.join(skill.sourceDir, "SKILL.md");
    let desc = `Execute the ${skill.name} skill`;
    if (fs.existsSync(skillMdPath)) {
      try {
        const raw = fs.readFileSync(skillMdPath, "utf8");
        const { frontmatter } = parseMarkdownFrontmatter(raw);
        if (frontmatter.description) {
          desc = frontmatter.description.replace(/\r?\n/g, " ").trim();
        }
      } catch {}
    }

    const posixSkillFile = skillMdPath.replace(/\\/g, "/");
    let content = "";
    if (format === "gemini-toml-command") {
      content = [
        `description = ${JSON.stringify(desc)}`,
        `prompt = ${JSON.stringify(`Read and follow the skill instructions in ${posixSkillFile} to complete the user's request.\n\n{{args}}`)}`,
        "",
      ].join("\n");
    } else {
      content = [
        "---",
        `description: ${JSON.stringify(desc)}`,
        "---",
        "",
        `Read and follow the skill instructions in \`${posixSkillFile}\` to complete the user's request.`,
        "",
        "$ARGUMENTS",
        "",
      ].join("\n");
    }

    try {
      let needsWrite = true;
      if (fs.existsSync(destResolved)) {
        try {
          if (fs.readFileSync(destResolved, "utf8") === content) {
            needsWrite = false;
          }
        } catch {}
      }
      if (needsWrite) {
        fs.writeFileSync(destResolved, content, "utf8");
      }
      nextFiles.push(destResolved);
    } catch {}
  }

  return { nextFiles };
}

/**
 * Transforms standard MCP server definition to OpenCode's `opencode.json` schema.
 * Supports remote servers (`url`, `serverUrl`, `httpUrl`) and local command servers.
 * Returns `null` if neither a remote URL nor a command is defined.
 */
export function toOpenCodeMcpEntry(def) {
  const remoteUrl = def.url || def.serverUrl || def.httpUrl;
  if (remoteUrl) {
    return {
      type: "remote",
      url: remoteUrl,
      enabled: true,
    };
  }
  const cmd = def.command ? [def.command, ...(Array.isArray(def.args) ? def.args : [])] : [];
  if (cmd.length === 0) {
    return null;
  }
  const entry = {
    type: "local",
    command: cmd,
    enabled: true,
  };
  if (def.env && Object.keys(def.env).length > 0) {
    entry.environment = { ...def.env };
  }
  return entry;
}

/**
 * Merges managed MCP servers into a native JSON file (e.g. ~/.claude.json, ~/.cursor/mcp.json,
 * Code/User/mcp.json, opencode.json) while preserving all user-defined keys and servers.
 */
export function syncJsonMcpServers(mcpSpec, mcpServers, prevOwnedKeys = []) {
  if (!mcpSpec || !mcpSpec.file) return { ownedKeys: [] };
  const filePath = mcpSpec.file;
  const rootKey = mcpSpec.key || "mcpServers";
  const isOpenCode = mcpSpec.format === "opencode-json";

  const desiredNames = Object.keys(mcpServers || {});
  if (desiredNames.length === 0 && (!prevOwnedKeys || prevOwnedKeys.length === 0) && !fs.existsSync(filePath)) {
    return { ownedKeys: [] };
  }

  ensureDir(path.dirname(filePath));
  ensureBackupOnce(filePath);

  let doc = {};
  if (fs.existsSync(filePath)) {
    try {
      doc = JSON.parse(fs.readFileSync(filePath, "utf8"));
      if (!doc || typeof doc !== "object" || Array.isArray(doc)) doc = {};
    } catch {
      doc = {};
    }
  }

  if (!doc[rootKey] || typeof doc[rootKey] !== "object" || Array.isArray(doc[rootKey])) {
    doc[rootKey] = {};
  }

  const container = doc[rootKey];
  const prevSet = new Set(prevOwnedKeys || []);

  // Remove previously owned keys that are no longer active
  for (const oldKey of prevSet) {
    if (!(oldKey in mcpServers)) {
      delete container[oldKey];
    }
  }

  // When unlinking all, ensure any server pointing to AI Agent Space or hub is cleaned
  if (desiredNames.length === 0) {
    for (const [k, v] of Object.entries(container)) {
      const vStr = JSON.stringify(v || "");
      if (vStr.includes("AI Agent Space") || vStr.includes("agent-space-manager")) {
        delete container[k];
      }
    }
  }

  const nextOwned = [];
  for (const [srvName, srvDef] of Object.entries(mcpServers)) {
    // Only overwrite if key doesn't exist OR was already owned by us
    if (!(srvName in container) || prevSet.has(srvName)) {
      if (isOpenCode) {
        const ocEntry = toOpenCodeMcpEntry(srvDef);
        if (!ocEntry) {
          delete container[srvName];
          continue;
        }
        container[srvName] = ocEntry;
      } else {
        const normalizedDef = { ...srvDef };
        if (!normalizedDef.url && (normalizedDef.serverUrl || normalizedDef.httpUrl)) {
          normalizedDef.url = normalizedDef.serverUrl || normalizedDef.httpUrl;
        }
        container[srvName] = normalizedDef;
      }
      nextOwned.push(srvName);
    }
  }

  fs.writeFileSync(filePath, JSON.stringify(doc, null, 2), "utf8");
  return { ownedKeys: nextOwned };
}

function normalizeMcpUrl(def) {
  const raw = def?.url || def?.serverUrl || def?.httpUrl || "";
  return String(raw).trim().replace(/\/+$/, "").toLowerCase();
}

function isRelativeScriptArg(arg) {
  if (typeof arg !== "string" || !arg.trim()) return false;
  const t = arg.trim();
  if (path.isAbsolute(t) || t.startsWith("-")) return false;
  return t.includes("/") || t.includes("\\") || /\.(m?js|cjs|py|ts|sh|exe)$/i.test(t);
}

function isEquivalentMcpEntry(standaloneName, standaloneDef, bundledName, bundledDef, pluginDirs = [], allPlugins = []) {
  if (!standaloneDef || typeof standaloneDef !== "object" || !bundledDef || typeof bundledDef !== "object") {
    return false;
  }
  const sUrl = normalizeMcpUrl(standaloneDef);
  const bUrl = normalizeMcpUrl(bundledDef);
  if (sUrl && bUrl && sUrl === bUrl) {
    return true;
  }

  const sCmd = String(standaloneDef.command || "").trim().toLowerCase();
  const bCmd = String(bundledDef.command || "").trim().toLowerCase();
  const sArgs = Array.isArray(standaloneDef.args) ? standaloneDef.args.map((a) => String(a).trim()) : [];
  const bArgs = Array.isArray(bundledDef.args) ? bundledDef.args.map((a) => String(a).trim()) : [];

  if (sCmd && bCmd && sCmd === bCmd && sArgs.length === bArgs.length) {
    const exactArgs = sArgs.every((a, i) => a.toLowerCase() === bArgs[i].toLowerCase());
    if (exactArgs) {
      if (standaloneName === bundledName) return true;
      if (sArgs.length > 0 && isRelativeScriptArg(sArgs[0])) return true;
    }

    if (standaloneName === bundledName) {
      const resolvedMatch = sArgs.every((sa, i) => {
        const ba = bArgs[i];
        if (sa.toLowerCase() === ba.toLowerCase()) return true;
        return pluginDirs.some((dir) => {
          const saRes = path.isAbsolute(sa) ? path.resolve(sa) : path.resolve(dir, sa);
          const baRes = path.isAbsolute(ba) ? path.resolve(ba) : path.resolve(dir, ba);
          return saRes.toLowerCase() === baRes.toLowerCase();
        });
      });
      if (resolvedMatch) return true;
    }
  }

  if (standaloneName === bundledName) {
    const sStr = JSON.stringify(standaloneDef);
    if (sStr.includes("AI Agent Space") || sStr.includes("agent-space-manager")) {
      return true;
    }
    if (standaloneDef.command && isTargetInsideHub(standaloneDef.command, allPlugins)) return true;
    if (sArgs.some((a) => isTargetInsideHub(a, allPlugins))) return true;
  }

  return false;
}

/**
 * Removes standalone MCP entries from ~/.gemini/config/mcp_config.json when they duplicate
 * an MCP server already provided by an installed plugin bundle in `bundleDir`.
 */
export function pruneDuplicateBundleMcpEntries(mcpSpec, bundleDir, allPlugins = [], activePluginMap = new Map()) {
  if (!mcpSpec?.file || !fs.existsSync(mcpSpec.file)) return [];
  const rootKey = mcpSpec.key || "mcpServers";

  let doc;
  try {
    doc = JSON.parse(fs.readFileSync(mcpSpec.file, "utf8"));
  } catch {
    return [];
  }
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) return [];
  const container = doc[rootKey];
  if (!container || typeof container !== "object" || Array.isArray(container)) return [];

  // Collect MCP definitions from installed bundles in bundleDir and active plugins in activePluginMap
  const bundledEntries = []; // { pluginId, pluginDirs, serverName, serverDef }
  const seenSources = new Set();

  const collectFromPluginDir = (pluginId, dirPath) => {
    if (!dirPath) return;
    const mcpFile = path.join(dirPath, "mcp_config.json");
    const normKey = `${pluginId}::${path.resolve(mcpFile).toLowerCase()}`;
    if (seenSources.has(normKey) || !fs.existsSync(mcpFile)) return;
    seenSources.add(normKey);
    try {
      const parsed = JSON.parse(fs.readFileSync(mcpFile, "utf8"));
      const servers = parsed.mcpServers || parsed.servers || {};
      const sourcePlugin = allPlugins.find((p) => p.id === pluginId);
      const dirs = [dirPath, sourcePlugin?.path].filter(Boolean);
      for (const [srvName, srvDef] of Object.entries(servers)) {
        if (srvDef && typeof srvDef === "object") {
          bundledEntries.push({ pluginId, pluginDirs: dirs, serverName: srvName, serverDef: srvDef });
        }
      }
    } catch {}
  };

  if (bundleDir && fs.existsSync(bundleDir)) {
    try {
      for (const ent of fs.readdirSync(bundleDir, { withFileTypes: true })) {
        const subDir = path.join(bundleDir, ent.name);
        let isDir = ent.isDirectory();
        if (!isDir && ent.isSymbolicLink()) {
          try { isDir = fs.statSync(subDir).isDirectory(); } catch {}
        }
        if (isDir) collectFromPluginDir(ent.name, subDir);
      }
    } catch {}
  }

  for (const [pluginId, sourcePath] of activePluginMap.entries()) {
    collectFromPluginDir(pluginId, sourcePath);
  }

  if (bundledEntries.length === 0) return [];

  const pruned = [];
  for (const [srvName, srvDef] of Object.entries(container)) {
    const match = bundledEntries.find((b) =>
      isEquivalentMcpEntry(srvName, srvDef, b.serverName, b.serverDef, b.pluginDirs, allPlugins)
    );
    if (match) {
      delete container[srvName];
      pruned.push({ name: srvName, pluginId: match.pluginId, bundledServer: match.serverName });
    }
  }

  if (pruned.length > 0) {
    ensureBackupOnce(mcpSpec.file);
    fs.writeFileSync(mcpSpec.file, JSON.stringify(doc, null, 2), "utf8");
  }

  return pruned;
}

/**
 * Formats a value as a TOML literal.
 */
function toTomlValue(val) {
  if (typeof val === "string") return JSON.stringify(val);
  if (typeof val === "number" || typeof val === "boolean") return String(val);
  if (Array.isArray(val)) return `[${val.map(toTomlValue).join(", ")}]`;
  return JSON.stringify(String(val));
}

/**
 * Syncs managed `[mcp_servers.<name>]` sections into Codex's `config.toml` between marker comments.
 */
export function syncTomlMcpServers(filePath, mcpServers, hadBlockBefore = false) {
  if (!filePath) return { hasBlock: false };
  const entries = Object.entries(mcpServers || {});
  if (entries.length === 0 && !hadBlockBefore && !fs.existsSync(filePath)) {
    return { hasBlock: false };
  }

  ensureDir(path.dirname(filePath));
  ensureBackupOnce(filePath);

  let existing = "";
  if (fs.existsSync(filePath)) {
    try {
      existing = fs.readFileSync(filePath, "utf8");
    } catch {}
  }

  const blockRegex = new RegExp(
    `${escapeRegExp(BLOCK_START_TOML)}[\\s\\S]*?${escapeRegExp(BLOCK_END_TOML)}\\r?\\n?`,
    "g"
  );
  let cleaned = existing.replace(blockRegex, "").trimEnd();

  if (entries.length === 0) {
    if (fs.existsSync(filePath)) {
      fs.writeFileSync(filePath, cleaned ? `${cleaned}\n` : "", "utf8");
    }
    return { hasBlock: false };
  }

  const lines = [BLOCK_START_TOML];
  for (const [rawName, def] of entries) {
    const safeKey = /^[A-Za-z0-9_-]+$/.test(rawName) ? rawName : JSON.stringify(rawName);
    lines.push(`[mcp_servers.${safeKey}]`);
    if (def.command) lines.push(`command = ${toTomlValue(def.command)}`);
    if (Array.isArray(def.args)) lines.push(`args = ${toTomlValue(def.args)}`);
    const remoteUrl = def.url || def.serverUrl || def.httpUrl;
    if (remoteUrl) lines.push(`url = ${toTomlValue(remoteUrl)}`);
    if (def.env && typeof def.env === "object" && Object.keys(def.env).length > 0) {
      lines.push(`[mcp_servers.${safeKey}.env]`);
      for (const [ek, ev] of Object.entries(def.env)) {
        const safeEnvKey = /^[A-Za-z0-9_-]+$/.test(ek) ? ek : JSON.stringify(ek);
        lines.push(`${safeEnvKey} = ${toTomlValue(ev)}`);
      }
    }
    lines.push("");
  }
  lines.push(BLOCK_END_TOML);

  const nextContent = (cleaned ? `${cleaned}\n\n` : "") + lines.join("\n") + "\n";
  fs.writeFileSync(filePath, nextContent, "utf8");
  return { hasBlock: true };
}

/**
 * Syncs a managed Markdown rules block into CLAUDE.md / AGENTS.md / GEMINI.md / global_rules.md.
 */
export function syncMarkdownRulesBlock(rulesSpec, rules, hadBlockBefore = false) {
  if (!rulesSpec || !rulesSpec.file) return { hasBlock: false };
  const filePath = rulesSpec.file;

  if ((!rules || rules.length === 0) && !hadBlockBefore && !fs.existsSync(filePath)) {
    return { hasBlock: false };
  }

  ensureDir(path.dirname(filePath));
  ensureBackupOnce(filePath);

  let existing = "";
  if (fs.existsSync(filePath)) {
    try {
      existing = fs.readFileSync(filePath, "utf8");
    } catch {}
  }

  const blockRegex = new RegExp(
    `${escapeRegExp(BLOCK_START_MD)}[\\s\\S]*?${escapeRegExp(BLOCK_END_MD)}\\r?\\n?`,
    "g"
  );
  const cleaned = existing.replace(blockRegex, "").trimEnd();

  if (!rules || rules.length === 0) {
    if (fs.existsSync(filePath)) {
      fs.writeFileSync(filePath, cleaned ? `${cleaned}\n` : "", "utf8");
    }
    return { hasBlock: false };
  }

  const lines = [BLOCK_START_MD];
  if (rulesSpec.format === "import-block") {
    for (const r of rules) {
      const posixPath = r.sourceFile.replace(/\\/g, "/");
      lines.push(`@${posixPath}`);
    }
  } else {
    for (const r of rules) {
      try {
        const body = fs.readFileSync(r.sourceFile, "utf8").trim();
        lines.push(`<!-- rule: ${r.name} -->\n${body}`);
      } catch {}
    }
  }
  lines.push(BLOCK_END_MD);

  const nextContent = (cleaned ? `${cleaned}\n\n` : "") + lines.join("\n\n") + "\n";
  fs.writeFileSync(filePath, nextContent, "utf8");
  return { hasBlock: true };
}

/**
 * Copies owned single-file components (subagents or directory-based rules) and removes stale owned copies.
 * Normalizes frontmatter when `targetDirSpec.format === "opencode-agent"` so OpenCode's Effect Schema never skips subagents.
 */
export function syncOwnedFiles(items, targetDirSpec, prevOwnedFiles = []) {
  if (!targetDirSpec) return { nextFiles: [] };
  const dir = typeof targetDirSpec === "string" ? targetDirSpec : targetDirSpec.dir;
  const suffix = typeof targetDirSpec === "object" && targetDirSpec.suffix ? targetDirSpec.suffix : ".md";
  const format = typeof targetDirSpec === "object" && targetDirSpec.format ? targetDirSpec.format : "raw";
  if (!dir) return { nextFiles: [] };

  const prevSet = new Set((prevOwnedFiles || []).map((f) => path.resolve(f)));
  const nextFiles = [];

  if ((!items || items.length === 0) && prevSet.size === 0) {
    return { nextFiles: [] };
  }

  ensureDir(dir);

  const desiredPaths = new Map();
  for (const item of items || []) {
    const baseNoExt = item.name.replace(/\.md$/i, "");
    const destName = `${baseNoExt}${suffix}`;
    const destPath = path.join(dir, destName);
    desiredPaths.set(path.resolve(destPath), item.sourceFile);
  }

  // Delete previously owned files that are no longer desired
  for (const oldFile of prevSet) {
    if (!desiredPaths.has(oldFile)) {
      try {
        if (fs.existsSync(oldFile)) fs.unlinkSync(oldFile);
      } catch {}
    }
  }

  // Copy active files (unless a non-owned user file already exists at that path)
  for (const [destResolved, srcFile] of desiredPaths.entries()) {
    if (fs.existsSync(destResolved) && !prevSet.has(destResolved)) {
      continue; // Respect pre-existing user file
    }
    try {
      if (format === "opencode-agent") {
        const raw = fs.readFileSync(srcFile, "utf8");
        const { frontmatter, body } = parseMarkdownFrontmatter(raw);
        const desc = (frontmatter.description || `Subagent ${path.basename(destResolved, suffix)}`)
          .replace(/\r?\n/g, " ")
          .trim();
        const formatted = [
          "---",
          `description: ${JSON.stringify(desc)}`,
          "mode: subagent",
          "---",
          "",
          body,
          "",
        ].join("\n");
        fs.writeFileSync(destResolved, formatted, "utf8");
      } else if (format === "antigravity-rule") {
        const raw = fs.readFileSync(srcFile, "utf8");
        const { frontmatter, body } = parseMarkdownFrontmatter(raw);
        const desc = (frontmatter.description || `Rule ${path.basename(destResolved, suffix)}`)
          .replace(/\r?\n/g, " ")
          .trim();
        const trigger = frontmatter.trigger || "always_on";
        const formatted = [
          "---",
          `description: ${JSON.stringify(desc)}`,
          `trigger: ${trigger}`,
          "---",
          "",
          body,
          "",
        ].join("\n");
        fs.writeFileSync(destResolved, formatted, "utf8");
      } else {
        fs.copyFileSync(srcFile, destResolved);
      }
      nextFiles.push(destResolved);
    } catch {}
  }

  return { nextFiles };
}

/**
 * Adds relative paths to `<repo>/.git/info/exclude` so synced workspace links/files are never committed.
 */
export function ensureGitInfoExclude(repoPath, relPaths = []) {
  if (!repoPath || !relPaths || relPaths.length === 0) return;
  const excludeFile = path.join(repoPath, ".git", "info", "exclude");
  if (!fs.existsSync(path.dirname(excludeFile))) return;
  try {
    let content = fs.existsSync(excludeFile) ? fs.readFileSync(excludeFile, "utf8") : "";
    let changed = false;
    for (const rel of relPaths) {
      const norm = rel.replace(/\\/g, "/");
      if (!content.split(/\r?\n/).some((line) => line.trim() === norm)) {
        if (content && !content.endsWith("\n")) content += "\n";
        content += `${norm}\n`;
        changed = true;
      }
    }
    if (changed) {
      fs.writeFileSync(excludeFile, content, "utf8");
    }
  } catch {}
}

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Syncs managed hooks into native hooks.json while preserving user-defined hooks.
 */
export function syncJsonHooks(hooksSpec, hooksList = [], prevOwnedKeys = []) {
  if (!hooksSpec || !hooksSpec.file) return { ownedKeys: [] };
  const filePath = hooksSpec.file;
  const desiredKeys = new Set(hooksList.map((h) => (typeof h === "string" ? h : h.id || h.name)));
  if (desiredKeys.size === 0 && (!prevOwnedKeys || prevOwnedKeys.length === 0) && !fs.existsSync(filePath)) {
    return { ownedKeys: [] };
  }

  ensureDir(path.dirname(filePath));
  ensureBackupOnce(filePath);

  let doc = { hooks: {} };
  if (fs.existsSync(filePath)) {
    try {
      doc = JSON.parse(fs.readFileSync(filePath, "utf8"));
      if (!doc || typeof doc !== "object") doc = { hooks: {} };
    } catch {
      doc = { hooks: {} };
    }
  }

  if (Array.isArray(doc)) {
    doc = { hooks: doc };
  } else if (!doc.hooks) {
    doc.hooks = {};
  }

  const prevSet = new Set(prevOwnedKeys || []);
  if (Array.isArray(doc.hooks)) {
    doc.hooks = doc.hooks.filter((h) => {
      const id = typeof h === "string" ? h : h.id || h.name;
      return !prevSet.has(id) || desiredKeys.has(id);
    });
    for (const h of hooksList) {
      const id = typeof h === "string" ? h : h.id || h.name;
      if (!doc.hooks.some((ex) => (typeof ex === "string" ? ex : ex.id || ex.name) === id)) {
        doc.hooks.push(h.def || h);
      }
    }
  } else {
    for (const oldKey of prevSet) {
      if (!desiredKeys.has(oldKey)) {
        delete doc.hooks[oldKey];
      }
    }
    for (const h of hooksList) {
      const id = typeof h === "string" ? h : h.id || h.name;
      doc.hooks[id] = h.def || h;
    }
  }

  fs.writeFileSync(filePath, JSON.stringify(doc, null, 2), "utf8");
  return { ownedKeys: Array.from(desiredKeys) };
}

/**
 * Generates and maintains live cross-agent communication files in D:\Software\AI Agent Space
 * (or effective hubRoot):
 * 1. agent-space-bridge.json: runtime status of all connected agents & projects
 * 2. shared/agent-connectors.json: cross-agent messaging, handoff inboxes, and discovery registry
 * 3. skills.json, plugins.json, mcp_config.json: consolidated catalogs
 */
export function writeHubCommunicationFiles(hubRoot, hubConfig, allPlugins = [], syncSummary = null) {
  if (!hubRoot) return false;
  try {
    ensureDir(hubRoot);
  } catch {
    return false;
  }

  const ides = Array.isArray(hubConfig?.ides) ? hubConfig.ides : [];
  const projects = Array.isArray(hubConfig?.projects) ? hubConfig.projects : [];

  const activeAgents = ides
    .filter((i) => i.enabled !== false)
    .map((ide) => {
      const effectivePaths = resolveEffectiveAgentPaths(ide);
      return {
        id: ide.id,
        name: ide.name,
        agentType: ide.agentType,
        exePath: ide.exePath || null,
        configPath: ide.configPath,
        componentPaths: ide.componentPaths || {},
        effectivePaths,
        status: "connected",
      };
    });

  const activeProjects = projects.map((proj) => {
    const parentIde = ides.find((i) => i.id === proj.ideId) || ides[0] || null;
    const effectivePaths = resolveEffectiveProjectPaths(proj, parentIde);
    return {
      id: proj.id,
      name: proj.name,
      repoPath: proj.repoPath,
      ideId: proj.ideId || null,
      componentPaths: proj.componentPaths || {},
      effectivePaths,
      status: "connected",
    };
  });

  const allSkills = [];
  const seenSkills = new Set();
  const allMcp = {};
  const allRules = [];
  const allAgents = [];
  const allHooks = [];
  const allApps = [];

  for (const p of allPlugins) {
    if (p.isApp) {
      allApps.push({
        id: p.id,
        name: p.name,
        version: p.version,
        description: p.description,
        path: p.path,
        upstream: p.upstream || null,
        env: p.appEnv || null,
      });
    } else if (Array.isArray(p.apps)) {
      for (const a of p.apps) {
        allApps.push({
          id: `${p.id}/${a}`,
          name: a,
          pluginId: p.id,
          path: path.join(p.path, fs.existsSync(path.join(p.path, "apps", a)) ? "apps" : "app", a),
        });
      }
    }
    for (const s of p.skills || []) {
      if (!seenSkills.has(s)) {
        seenSkills.add(s);
        allSkills.push({ name: s, pluginId: p.id, path: path.join(p.path, p.isRootSkills ? "" : "skills", s) });
      }
    }
    const mcpFile = path.join(p.path, "mcp_config.json");
    if (p.hasMcp && fs.existsSync(mcpFile)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(mcpFile, "utf8"));
        const srvs = parsed.mcpServers || parsed.servers || {};
        for (const [srvName, srvDef] of Object.entries(srvs)) {
          if (srvDef && typeof srvDef === "object") {
            allMcp[srvName] = resolvePluginMcpPaths(srvDef, p.path);
          }
        }
      } catch {}
    }
    for (const r of p.rules || []) {
      allRules.push({ name: r, pluginId: p.id });
    }
    for (const a of p.agents || []) {
      allAgents.push({ name: a, pluginId: p.id });
    }
    for (const h of p.hooks || []) {
      allHooks.push({ id: typeof h === "string" ? h : h.id, pluginId: p.id });
    }
  }

  // 1. <hubRoot>/agent-space-bridge.json
  const bridgePayload = {
    version: "1.0.0",
    bridgeProtocol: "novadesk-asm-v1",
    updatedAt: new Date().toISOString(),
    hubRoot,
    componentCounts: {
      plugins: allPlugins.length,
      skills: allSkills.length,
      mcpServers: Object.keys(allMcp).length,
      rules: allRules.length,
      agents: allAgents.length,
      hooks: allHooks.length,
      apps: allApps.length,
    },
    activeAgents,
    activeProjects,
    smartMiddleware: hubConfig?.smartMiddleware || { enabled: true, maxTools: 96 },
    syncSummary: syncSummary || null,
  };
  try {
    fs.writeFileSync(path.join(hubRoot, "agent-space-bridge.json"), JSON.stringify(bridgePayload, null, 2), "utf8");
  } catch {}

  // 2. <hubRoot>/shared/agent-connectors.json
  const sharedDir = path.join(hubRoot, "shared");
  ensureDir(sharedDir);
  const handoffDir = path.join(sharedDir, "handoff");
  ensureDir(handoffDir);

  const connectors = {};
  for (const a of activeAgents) {
    const aHandoff = path.join(handoffDir, a.id);
    ensureDir(aHandoff);
    connectors[a.id] = {
      name: a.name,
      agentType: a.agentType,
      cliCommand: a.exePath || a.agentType,
      configPath: a.configPath,
      skillsDirectory: a.effectivePaths?.skills || a.effectivePaths?.bundle || null,
      mcpConfigFile: a.effectivePaths?.mcp?.file || null,
      rulesFile: a.effectivePaths?.rules?.file || a.effectivePaths?.rulesDir?.dir || null,
      handoffInbox: aHandoff,
      capabilities: a.effectivePaths?.capabilities || {},
    };
  }

  try {
    fs.writeFileSync(
      path.join(sharedDir, "agent-connectors.json"),
      JSON.stringify(
        {
          version: "1.0.0",
          updatedAt: new Date().toISOString(),
          hubRoot,
          handoffRoot: handoffDir,
          connectors,
        },
        null,
        2
      ),
      "utf8"
    );
  } catch {}

  // 3. Consolidated root manifests
  try {
    fs.writeFileSync(path.join(hubRoot, "skills.json"), JSON.stringify({ skills: allSkills }, null, 2), "utf8");
    fs.writeFileSync(path.join(hubRoot, "apps.json"), JSON.stringify({ apps: allApps }, null, 2), "utf8");
    fs.writeFileSync(
      path.join(hubRoot, "plugins.json"),
      JSON.stringify(
        {
          plugins: allPlugins.map((p) => ({
            id: p.id,
            name: p.name,
            version: p.version,
            description: p.description,
            componentType: p.isApp ? "app" : "plugin",
            isApp: Boolean(p.isApp),
            skillsCount: p.skills?.length || 0,
            appsCount: p.isApp ? 1 : (p.apps?.length || 0),
            hasMcp: p.hasMcp,
            hasHooks: p.hasHooks,
            hasApp: Boolean(p.hasApp || p.isApp),
          })),
        },
        null,
        2
      ),
      "utf8"
    );
    if (Object.keys(allMcp).length > 0) {
      fs.writeFileSync(path.join(hubRoot, "mcp_config.json"), JSON.stringify({ mcpServers: allMcp }, null, 2), "utf8");
    }
  } catch {}

  return true;
}
