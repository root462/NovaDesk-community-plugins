// Stock Lucide icon nodes, bundled locally. License: ui/THIRD-PARTY-NOTICES.txt.
import { Archive, Minimize2, RotateCcw, Plus, Minus, Server, Workflow, Trash2, Info, Check, ChevronRight } from "lucide";

function escapeAttribute(value) {
  return String(value).replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");
}

// Serialize the library's unmodified icon nodes for static markup and the
// manifest icon. No browser-global document is required by this renderer.
function renderIcon(nodes) {
  const children = nodes.map(([tag, attributes]) => `<${tag} ${Object.entries(attributes)
    .map(([key, value]) => `${key}="${escapeAttribute(value)}"`).join(" ")}/>`).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${children}</svg>`;
}

export const icons = {
  compact: renderIcon(Minimize2),
  archive: renderIcon(Archive),
  native: renderIcon(RotateCcw),
  plus: renderIcon(Plus),
  minus: renderIcon(Minus),
  provider: renderIcon(Server),
  route: renderIcon(Workflow),
  trash: renderIcon(Trash2),
  info: renderIcon(Info),
  check: renderIcon(Check),
  chevron: renderIcon(ChevronRight),
};
