// Legacy NovaDesk plugin options may request a window action. Claude writes
// require a direct request from the HUD settings.
export const commands = ['open', 'close', 'settings', 'browser'];

// runCommand runs options.command when it is newer than what the state
// says already ran. floats is the panel ({ open(url, env), close(env) }),
// browser opens a URL, save writes the state, and save persists the command timestamp.
export async function runCommand({ env, options, state, floats, browser, save, url }) {
  const at = Number(options?.at) || 0;
  const command = typeof options?.command === 'string' ? options.command : '';
  if (!command || !at || at <= (Number(state?.lastCommandAt) || 0)) return { ran: false };
  if (!commands.includes(command)) return { ran: false, why: `unknown command ${command}` };

  switch (command) {
    case 'open': {
      const r = floats.open(url, env);
      save({ command, lastCommandAt: at, float: { open: true, pid: r.pid } }, env);
      return { ran: true, command, pid: r.pid };
    }
    case 'close':
      floats.close(env);
      save({ command, lastCommandAt: at, float: { open: false, pid: 0 } }, env);
      return { ran: true, command };
    case 'settings':
    case 'browser':
      browser(url);
      save({ command, lastCommandAt: at }, env);
      return { ran: true, command };

  }
  return { ran: false };
}
