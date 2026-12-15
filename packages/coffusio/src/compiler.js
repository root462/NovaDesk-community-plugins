import { CORE_PACK } from "./packs/core.js";
import { ACTIVATION_PACK } from "./packs/activation.js";
import { WORKFLOW_PACK } from "./packs/workflow.js";
import { ROUTER_PACK } from "./packs/router.js";
import { PARENTS } from "./packs/skills.js";
import { TOOLING_PACK } from "./packs/tooling.js";
import { OUTPUT_PACK } from "./packs/output.js";
import { SEAT_PACK } from "./packs/seats.js";

const SOFTWARE_VERSION = "0.4.0";

function contains(values, target) {
  for (let i = 0; i < values.length; i += 1) if (values[i] === target) return true;
  return false;
}

function parentFor(route, id) {
  for (let i = 0; i < route.parents.length; i += 1) {
    if (route.parents[i].id === id) return route.parents[i];
  }
  return null;
}

function makeSection(pack, text, order, unit, routeKind, routeId) {
  return {
    pack: pack,
    text: text,
    order: order,
    unit: unit || "",
    routeKind: routeKind || "",
    routeId: routeId || ""
  };
}

function selectedMetadata(selected) {
  const packs = [];
  const parents = [];
  const leaves = [];
  for (let i = 0; i < selected.length; i += 1) {
    const item = selected[i];
    const version = item.pack.id + "@" + item.pack.version;
    if (!contains(packs, version)) packs.push(version);
    if (item.routeKind === "parent" && !contains(parents, item.routeId)) parents.push(item.routeId);
    if (item.routeKind === "leaf" && !contains(leaves, item.routeId)) leaves.push(item.routeId);
  }
  return { packs: packs, parents: parents, leaves: leaves };
}

function compose(selected) {
  const ordered = selected.slice().sort(function (left, right) { return left.order - right.order; });
  const metadata = selectedMetadata(ordered);
  const marker = "<!-- COFFUSIO:BEGIN v=" + SOFTWARE_VERSION +
    " packs=" + metadata.packs.join(",") +
    " parents=" + metadata.parents.join(",") +
    " leaves=" + metadata.leaves.join(",") + " -->";
  const parts = [marker];
  for (let i = 0; i < ordered.length; i += 1) {
    const item = ordered[i];
    parts.push("<!-- COFFUSIO:PACK " + item.pack.id + "@" + item.pack.version +
      (item.unit ? " unit=" + item.unit : "") + " -->\n" + item.text);
  }
  parts.push("<!-- COFFUSIO:END -->");
  return parts.join("\n\n");
}

function packEnabled(options, id) {
  return contains(options.enabledPacks, id);
}

function withinBudget(selected, candidate, limit) {
  const proposed = selected.concat(candidate);
  return compose(proposed).length <= limit ? proposed : null;
}

export function compileInstruction(options, route, activated) {
  if (!options || options.enabled === false) return "";
  const basePacks = [
    { pack: CORE_PACK, enabled: packEnabled(options, "core"), text: CORE_PACK.render(options.profile), compact: CORE_PACK.compact(options.profile), order: 10 },
    { pack: WORKFLOW_PACK, enabled: packEnabled(options, "workflow"), text: WORKFLOW_PACK.render(options.workMode), compact: WORKFLOW_PACK.renderCompact(options.workMode), order: 30 },
    { pack: OUTPUT_PACK, enabled: packEnabled(options, "output"), text: OUTPUT_PACK.text, compact: OUTPUT_PACK.compact, order: 100 }
  ];
  let selected = [];
  for (let i = 0; i < basePacks.length; i += 1) {
    const base = basePacks[i];
    if (!base.enabled) continue;
    selected.push(makeSection(base.pack, base.text, base.order));
  }

  const limit = options.maxInstructionChars;
  if (compose(selected).length > limit) {
    selected = [];
    for (let i = 0; i < basePacks.length; i += 1) {
      const base = basePacks[i];
      if (!base.enabled) continue;
      selected.push(makeSection(base.pack, base.compact, base.order));
    }
  }
  if (compose(selected).length > limit) return "";

  if (options.seatId && packEnabled(options, "seats")) {
    const seatText = SEAT_PACK.render(options.seatId);
    if (seatText) {
      const proposed = withinBudget(selected, makeSection(SEAT_PACK, seatText, 15), limit);
      if (proposed) selected = proposed;
    }
  }

  if (activated && packEnabled(options, "activation")) {
    const activation = makeSection(ACTIVATION_PACK, ACTIVATION_PACK.text, 20);
    let proposed = withinBudget(selected, activation, limit);
    if (!proposed && ACTIVATION_PACK.compact) {
      proposed = withinBudget(selected, makeSection(ACTIVATION_PACK, ACTIVATION_PACK.compact, 20), limit);
    }
    if (proposed) selected = proposed;
  }

  const includedParents = [];
  const includedLeaves = [];
  if (packEnabled(options, "skills") && route && route.parents) {
    for (let i = 0; i < route.parents.length; i += 1) {
      const parent = route.parents[i];
      const parentText = "### " + parent.title + " (" + parent.id + ")\n" + parent.text;
      const parentSection = makeSection({ id: "skills", version: "2.0.0" }, parentText, 50 + i * 10, parent.id, "parent", parent.id);
      const proposedParent = withinBudget(selected, parentSection, limit);
      if (!proposedParent) continue;
      selected = proposedParent;
      includedParents.push(parent);

      for (let j = 0; route.leaves && j < route.leaves.length; j += 1) {
        const leaf = route.leaves[j];
        if (leaf.parent !== parent.id) continue;
        const leafText = "#### " + leaf.title + " (" + leaf.id + ")\n" + leaf.text;
        const leafSection = makeSection({ id: "skills", version: "2.0.0" }, leafText, 51 + i * 10 + (j + 1) / 100, leaf.id, "leaf", leaf.id);
        const proposedLeaf = withinBudget(selected, leafSection, limit);
        if (proposedLeaf) {
          selected = proposedLeaf;
          includedLeaves.push(leaf);
        }
      }
    }
  }

  if (packEnabled(options, "router") && includedParents.length) {
    const routerText = ROUTER_PACK.render({
      parents: includedParents,
      leaves: includedLeaves,
      source: route.source
    });
    const routerSection = makeSection(ROUTER_PACK, routerText, 40);
    const proposedRouter = withinBudget(selected, routerSection, limit);
    if (proposedRouter) selected = proposedRouter;
  }

  if (packEnabled(options, "tooling")) {
    const toolingSection = makeSection(TOOLING_PACK, TOOLING_PACK.text, 90);
    const proposedTooling = withinBudget(selected, toolingSection, limit);
    if (proposedTooling) selected = proposedTooling;
  }

  if (selected.length === 0) return "";
  return compose(selected);
}
