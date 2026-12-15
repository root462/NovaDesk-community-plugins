// Only operator-selected boolean recovery options cross the managed boundary.
// Never forward arbitrary environment names, credentials or legacy certificates.
const recoveryFlags = [
  'NOVADESK_CLAUDE_DURABLE_TOOL_JOURNAL',
  'NOVADESK_CLAUDE_AUTO_RECOVER_ORPHANS',
  'NOVADESK_CLAUDE_AUTO_RECOVER_RETRY',
  'NOVADESK_CLAUDE_NATIVE_TMUX_GUARD',
  'NOVADESK_CLAUDE_FIRST_TURN_ANCHOR',
  'NOVADESK_CLAUDE_AUTO_READONLY_HISTORY_DRIFT',
];

export function runtimeEnvironment(base, source) {
  const clean = { ...base };
  for (const name of recoveryFlags) {
    if (source[name] === '0' || source[name] === '1') clean[name] = source[name];
  }
  return clean;
}
