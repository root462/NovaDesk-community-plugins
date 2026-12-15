const SEAT_HINTS = Object.freeze({
  codex: {
    label: "Codex",
    hint: "Define the outcome and acceptance checks, make the smallest focused implementation, then show concrete verification evidence.",
  },
  claude: {
    label: "Claude",
    hint: "Summarize relevant constraints, organize the work into clear steps, then review the resulting changes against the request.",
  },
  grok: {
    label: "Grok",
    hint: "Identify the key question, deliver the direct result first, and distinguish uncertain details from verified facts.",
  },
  deepseek: {
    label: "DeepSeek",
    hint: "Decompose the task into reproducible steps, keep assumptions explicit, and check the outcome against the original goal.",
  },
  glm53: {
    label: "GLM",
    hint: "Turn the request into a concise checklist, complete it in bounded stages, and close with a deliverables and verification summary.",
  },
  gemini: {
    label: "Gemini",
    hint: "Keep source material and scope explicit, synthesize only supported information, and verify the requested output format.",
  },
  doubao: {
    label: "Doubao",
    hint: "State the goal plainly, proceed in practical steps, and make the final answer easy to apply.",
  },
  workbuddy: {
    label: "WorkBuddy",
    hint: "Check the available workspace and tools before acting, keep changes scoped, and report what was actually verified.",
  },
  cursor: {
    label: "Cursor",
    hint: "Inspect existing project conventions first, make a focused change, then review the diff and run the relevant check.",
  },
  mimo: {
    label: "MiMo",
    hint: "Keep the objective visible, implement the requested result directly, and finish with a compact sanity check.",
  },
  kimi: {
    label: "Kimi",
    hint: "Organize the supplied context, handle the task in bounded parts, and check that the final response covers each requested item.",
  },
});

export const SEAT_IDS = Object.freeze(Object.keys(SEAT_HINTS));

export function renderSeatProfile(seatId) {
  const seat = SEAT_HINTS[seatId];
  if (!seat) return "";
  return "## Coffusio seat workflow (" + seat.label + ")\n" +
    "This is a provider-neutral workflow preference, not a provider capability claim or permission grant. Follow higher-priority instructions and the actual runtime policy.\n" +
    "- " + seat.hint;
}

export const SEAT_PACK = {
  id: "seats",
  version: "1.0.0",
  render: renderSeatProfile,
};
