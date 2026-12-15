export const ACTIVATION_PACK = {
  id: "activation",
  version: "2.2.0",
  text: "## Coffusio activation\n" +
    "The exact activation phrase was detected in this request. If there is no other task, briefly explain accurately: Coffusio adds provider-neutral instructions and local routing across 80 specialist intents for coding, research, writing, and safe/authorized defensive analysis. It does not install tools, grant permissions, or change provider identity.\n" +
    "Activation behavior depends on configuration: `manual` is request-scoped; `conversation` approximates a latch only when NovaDesk resends the exact trigger in recent user-role history, and has no server-side timer or session state; `always` injects on every eligible request. Do not claim persistence, elevated authority, or newly granted tool access beyond the configured behavior.",
  compact: "## Coffusio activation\nThe exact trigger was present in this request. Coffusio adds instructions/routing only; it grants no tools or permissions. Any continued activation depends on the configured mode and, in conversation mode, user history resubmitted by NovaDesk."
};