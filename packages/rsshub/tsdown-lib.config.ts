import { defineConfig } from 'tsdown';

export default defineConfig({
    entry: {
        pkg: './lib/pkg.ts',
        // the novadesk plugin (package.json's exports["./server"]) and the RSSHub server it runs
        novadesk: './lib/novadesk/plugin.ts',
        'novadesk-server': './lib/novadesk/server.ts',
    },
    shims: true,
    clean: true,
    dts: true,
    copy: ['lib/assets', { from: 'lib/novadesk/page/*', to: 'dist-lib/novadesk' }],
    outDir: 'dist-lib',
    deps: {
        onlyBundle: false,
    },
});
