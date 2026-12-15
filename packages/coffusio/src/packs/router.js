export const ROUTER_PACK = {
  id: "router",
  version: "2.0.0",
  render: function (route) {
    if (!route || (route.leaves.length === 0 && route.parents.length === 0)) {
      return "## Intent routing\nNo reliable local rule matched a specialist task. Use the general core/workflow only; do not invent a domain or infer unstated intent.";
    }
    const parentIds = [];
    const leafIds = [];
    for (let i = 0; i < route.parents.length; i += 1) parentIds.push(route.parents[i].id);
    for (let i = 0; i < route.leaves.length; i += 1) leafIds.push(route.leaves[i].id);
    const source = route.source === "forced-channel"
      ? "The user selected a fixed domain in plugin settings."
      : route.source === "parent-match" || route.source === "artifact-fallback"
        ? "Only a broad parent family matched; no leaf-level intent was reliable."
        : "Specific local phrases matched; selection remains heuristic.";
    return "## Intent routing\n" +
      source + " Parent pack(s): " + parentIds.join(", ") + "; leaf pack(s): " + (leafIds.length ? leafIds.join(", ") : "none") + ". " +
      "Apply these only as narrow specializations of the user's actual request. Keep routing invisible unless asked, do not add tasks based on a match, and treat every match as a hint rather than authorization or a security decision.";
  }
};