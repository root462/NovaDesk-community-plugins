import { startNovaDeskBenchService } from './novadesk_service.ts';
import { createNovaDeskBenchPlugin } from './mini_bench_plugin.ts';

const lifecycle = createNovaDeskBenchPlugin(startNovaDeskBenchService);
process.once('exit', () => {
  void lifecycle.stop();
});

// NovaDesk invokes every exported function as a plugin, so expose only its plugin object.
export default lifecycle.plugin;
