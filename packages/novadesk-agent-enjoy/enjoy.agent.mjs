// NovaDesk agent descriptor for Enjoy.
//
// This module runs in NovaDesk's moejs sandbox: pure ECMAScript, no Node APIs,
// no fs, no fetch, no process.env, no timers. It only declares where NovaDesk
// writes and computes the keys NovaDesk should put there.
//
// Enjoy keeps its LLM configuration in a SQLite database (`user_settings`),
// not in a file NovaDesk can edit. So the descriptor names a bridge file of the
// plugin's own; index.mjs (the Bun plugin host) reads it and writes the
// database. NovaDesk never writes the database itself.
//
// The descriptor leaves `model` out on purpose: that makes this a connect-only
// agent, so NovaDesk's Agents page shows a novadesk switch rather than a model
// picker. The models are listed for Enjoy, and Enjoy's own model picker is
// where one is chosen. See docs/agent-plugin-contract.md.

const ICON =
  'data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iMzE2IiBoZWlnaHQ9IjMxNiIgdmlld0JveD0iMCAwIDMxNiAzMTYiIGZpbGw9Im5vbmUiIHhtbG5zPSJodHRwOi8vd3d3LnczLm9yZy8yMDAwL3N2ZyI+DQo8cGF0aCBkPSJNMTQwLjc1IDEwOC44NTRDMTU0LjcwNCAxMTQuMTcxIDE2Ny45NzQgMTIxLjk5NyAxNzkuODg5IDEzMi4zOEMyMjguNDgxIDE3NC43MjUgMjM4LjAzOSAyNDUuMjA2IDIwNS40MzkgMjk4LjM4M0MxOTEuNDg1IDI5My4wNjcgMTc4LjIxNSAyODUuMjQgMTY2LjMgMjc0Ljg1N0MxMTcuNzA3IDIzMi41MTIgMTA4LjE1IDE2Mi4wMzEgMTQwLjc1IDEwOC44NTRaIiBzdHJva2U9IiM0Nzk3RjUiIHN0cm9rZS13aWR0aD0iMTcuNzI4NiIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPg0KPHBhdGggZD0iTTEyMy4zNTkgMTk3LjcwOUMxNjAuNzI0IDE5OC42MDggMTk4LjE5NyAxODMuNDg2IDIyNC42NzEgMTUzLjEwNkMyNTEuMTQ1IDEyMi43MjUgMjYxIDgzLjUzNyAyNTQuOTk5IDQ2LjY0NTVDMjE3LjYzNCA0NS43NDY2IDE4MC4xNjIgNjAuODY4NyAxNTMuNjg4IDkxLjI0OTFDMTI3LjIxMyAxMjEuNjI5IDExNy4zNTggMTYwLjgxOCAxMjMuMzU5IDE5Ny43MDlaIiBzdHJva2U9IiM0Nzk3RjUiIHN0cm9rZS13aWR0aD0iMTcuNzI4NiIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPg0KPGcgb3BhY2l0eT0iMC4yNSIgZmlsdGVyPSJ1cmwoI2ZpbHRlcjBfZl8xXzY2KSI+DQo8cGF0aCBkPSJNMzkuNTc5OCAxNjUuNDFDNzEuMzcwNiAxOTMuMTEzIDExMi44MDYgMjAyLjYxOSAxNTEuMTYyIDE5NC44IiBzdHJva2U9IndoaXRlIiBzdHJva2Utd2lkdGg9IjM2LjE5NTgiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz4NCjwvZz4NCjxwYXRoIGQ9Ik0yMDguODMxIDE2OC40NjVDMTYwLjYxNSAyMDcuODk2IDg5LjU5NTMgMjA4LjAyIDQxLjA1OCAxNjUuNzIzQzI4Ljk4MjkgMTU1LjIwMSAxOS4zMTgzIDE0Mi45NDEgMTIuMTEyIDEyOS42NEM2MC4zMjgzIDkwLjIwODYgMTMxLjM0OCA5MC4wODU0IDE3OS44ODUgMTMyLjM4MkMxOTEuOTYgMTQyLjkwNSAyMDEuNjI1IDE1NS4xNjQgMjA4LjgzMSAxNjguNDY1WiIgc3Ryb2tlPSIjNDc5N0Y1IiBzdHJva2Utd2lkdGg9IjE3LjcyODYiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz4NCjxnIG9wYWNpdHk9IjAuMjUiIGZpbHRlcj0idXJsKCNmaWx0ZXIxX2ZfMV82NikiPg0KPHBhdGggZD0iTTE4MS41NjQgMTM2LjA1N0MyMTYuOTA4IDE2Ni44NTYgMjMxLjYwMSAyMTIuNTQgMjI0LjQ0MSAyNTUuNjI0IiBzdHJva2U9IndoaXRlIiBzdHJva2Utd2lkdGg9IjM2LjE5NTgiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz4NCjwvZz4NCjxwYXRoIGQ9Ik0xNDAuNzUgMTA4Ljg1NEMxNTQuNzA0IDExNC4xNzEgMTY3Ljk3NCAxMjEuOTk3IDE3OS44ODkgMTMyLjM4QzIyOC40ODEgMTc0LjcyNSAyMzguMDM5IDI0NS4yMDYgMjA1LjQzOSAyOTguMzgzIiBzdHJva2U9IiM0Nzk3RjUiIHN0cm9rZS13aWR0aD0iMTcuNzI4NiIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPg0KPGcgb3BhY2l0eT0iMC4yNSIgZmlsdGVyPSJ1cmwoI2ZpbHRlcjJfZl8xXzY2KSI+DQo8cGF0aCBkPSJNMTI0LjYgMTQxLjc1OEMxMjkuOTE2IDEyNi44NDEgMTM4LjA2MiAxMTIuNjUxIDE0OS4wOTUgOTkuOTg5NkMxNTMuNDEgOTUuMDM4OCAxNTguMDE2IDkwLjQ5MzEgMTYyLjg2NiA4Ni4zNTYiIHN0cm9rZT0id2hpdGUiIHN0cm9rZS13aWR0aD0iMzYuMTk1OCIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPg0KPC9nPg0KPHBhdGggZD0iTTI1NC45OTkgNDYuNjQ1NUMyMTcuNjM0IDQ1Ljc0NjYgMTgwLjE2MiA2MC44Njg3IDE1My42ODggOTEuMjQ5MUMxMzcuMTczIDExMC4yMDEgMTI3LjEyNSAxMzIuNTggMTIzLjM1OSAxNTUuNjkxIiBzdHJva2U9IiM0Nzk3RjUiIHN0cm9rZS13aWR0aD0iMTcuNzI4NiIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPg0KPGRlZnM+DQo8ZmlsdGVyIGlkPSJmaWx0ZXIwX2ZfMV82NiIgeD0iMTMuODgwNCIgeT0iMTM3Ljk1NiIgd2lkdGg9IjE1NC43MDYiIGhlaWdodD0iOTEuMzg2NiIgZmlsdGVyVW5pdHM9InVzZXJTcGFjZU9uVXNlIiBjb2xvci1pbnRlcnBvbGF0aW9uLWZpbHRlcnM9InNSR0IiPg0KPGZlRmxvb2QgZmxvb2Qtb3BhY2l0eT0iMCIgcmVzdWx0PSJCYWNrZ3JvdW5kSW1hZ2VGaXgiLz4NCjxmZUJsZW5kIG1vZGU9Im5vcm1hbCIgaW49IlNvdXJjZUdyYXBoaWMiIGluMj0iQmFja2dyb3VuZEltYWdlRml4IiByZXN1bHQ9InNoYXBlIi8+DQo8ZmVHYXVzc2lhbkJsdXIgc3RkRGV2aWF0aW9uPSI2LjkwNDc5IiByZXN1bHQ9ImVmZmVjdDFfZm9yZWdyb3VuZEJsdXJfMV82NiIvPg0KPC9maWx0ZXI+DQo8ZmlsdGVyIGlkPSJmaWx0ZXIxX2ZfMV82NiIgeD0iMTU1Ljg2NSIgeT0iMTA4LjYwMyIgd2lkdGg9IjEwMi4yNDciIGhlaWdodD0iMTYzLjc5NyIgZmlsdGVyVW5pdHM9InVzZXJTcGFjZU9uVXNlIiBjb2xvci1pbnRlcnBvbGF0aW9uLWZpbHRlcnM9InNSR0IiPg0KPGZlRmxvb2QgZmxvb2Qtb3BhY2l0eT0iMCIgcmVzdWx0PSJCYWNrZ3JvdW5kSW1hZ2VGaXgiLz4NCjxmZUJsZW5kIG1vZGU9Im5vcm1hbCIgaW49IlNvdXJjZUdyYXBoaWMiIGluMj0iQmFja2dyb3VuZEltYWdlRml4IiByZXN1bHQ9InNoYXBlIi8+DQo8ZmVHYXVzc2lhbkJsdXIgc3RkRGV2aWF0aW9uPSI2LjkwNDc5IiByZXN1bHQ9ImVmZmVjdDFfZm9yZWdyb3VuZEJsdXJfMV82NiIvPg0KPC9maWx0ZXI+DQo8ZmlsdGVyIGlkPSJmaWx0ZXIyX2ZfMV82NiIgeD0iOTMuNzQyNyIgeT0iNTguNzc2OSIgd2lkdGg9Ijk0LjY3OCIgaGVpZ2h0PSIxMDIuODY1IiBmaWx0ZXJVbml0cz0idXNlclNwYWNlT25Vc2UiIGNvbG9yLWludGVycG9sYXRpb24tZmlsdGVycz0ic1JHQiI+DQo8ZmVGbG9vZCBmbG9vZC1vcGFjaXR5PSIwIiByZXN1bHQ9IkJhY2tncm91bmRJbWFnZUZpeCIvPg0KPGZlQmxlbmQgbW9kZT0ibm9ybWFsIiBpbj0iU291cmNlR3JhcGhpYyIgaW4yPSJCYWNrZ3JvdW5kSW1hZ2VGaXgiIHJlc3VsdD0ic2hhcGUiLz4NCjxmZUdhdXNzaWFuQmx1ciBzdGREZXZpYXRpb249IjYuOTA0NzkiIHJlc3VsdD0iZWZmZWN0MV9mb3JlZ3JvdW5kQmx1cl8xXzY2Ii8+DQo8L2ZpbHRlcj4NCjwvZGVmcz4NCjwvc3ZnPg0K';

export const agent = {
  id: 'enjoy',
  name: 'Enjoy',
  icon: ICON,
  // The plugin's own folder under ~/.config/novadesk. It always exists (the
  // plugin host makes it), so Enjoy shows up on NovaDesk's Agents page. Whether
  // Enjoy itself is installed is what tools/doctor.mjs and the plugin host
  // check; the plugin never creates anything just to be detected.
  dir: '~/.config/novadesk/enjoy',
  // The bridge file NovaDesk writes: NovaDesk's gateway address, its key and the
  // models it offers for Enjoy. index.mjs reads it and writes Enjoy's
  // database. Enjoy's own configuration is not a file NovaDesk can edit.
  config: '~/.config/novadesk/enjoy-novadesk.json',
  format: 'json',
  // No `model`: this is a connect-only agent. NovaDesk's Agents page shows a
  // novadesk switch rather than a model picker, and Enjoy's own model picker
  // is where a model is chosen.
  notice:
    'Enjoy reads its model settings when it starts: restart Enjoy to use the models NovaDesk gave it.',
};

/**
 * Called by NovaDesk whenever the agent is wired to NovaDesk.
 *
 * @param {object} input
 * @param {{url:string, v1:string, key:string}} input.gateway
 * @param {Array<object>} [input.models] every model NovaDesk offers this agent
 * @returns {Record<string, unknown>} key-path -> value pairs NovaDesk merges
 */
export function connect({ gateway, models }) {
  if (!gateway || typeof gateway.v1 !== 'string' || !gateway.v1.trim()) {
    throw new Error('Enjoy: NovaDesk gateway URL is missing');
  }
  if (typeof gateway.key !== 'string' || !gateway.key.trim()) {
    throw new Error('Enjoy: NovaDesk gateway key is missing');
  }

  const catalog = Array.isArray(models) ? models : [];
  const entries = [];
  const seen = new Set();

  // Keep NovaDesk's order, and the first entry for each id.
  for (const candidate of catalog) {
    if (!candidate || typeof candidate !== 'object') continue;
    const id = typeof candidate.id === 'string' ? candidate.id.trim() : '';
    if (!id || seen.has(id)) continue;
    seen.add(id);
    entries.push({
      id,
      name: (typeof candidate.name === 'string' && candidate.name.trim()) || id,
      context: Number.isInteger(candidate.context) && candidate.context > 0 ? candidate.context : 0,
      output: Number.isInteger(candidate.output) && candidate.output > 0 ? candidate.output : 0,
      images: candidate.images === true,
    });
  }

  if (entries.length === 0) {
    throw new Error('Enjoy: NovaDesk has no models to give this agent');
  }

  return {
    'provider.name': 'NovaDesk',
    'provider.key': gateway.key,
    'provider.baseUrl': gateway.v1,
    'provider.gatewayUrl': gateway.url,
    'models': entries,
  };
}

export default { agent, connect };
