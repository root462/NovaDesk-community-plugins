import { startMiniBenchService, type MiniBenchOptions } from '../benchmark/backend/mini_bench.ts';
import { NovaDeskBenchAdapter } from './novadesk_adapter.ts';
import { validateNovaDeskAccountBindings } from './novadesk_accounts.ts';

/** Assemble the host adapter and the generic service in NovaDesk's existing Bun process. */
export function startNovaDeskBenchService(options: MiniBenchOptions & { accounts?: unknown }) {
  const accounts = validateNovaDeskAccountBindings(options.accounts);
  return startMiniBenchService({
    ...options,
    adapter: options.adapter ?? new NovaDeskBenchAdapter(undefined, undefined, undefined, accounts)
  });
}
