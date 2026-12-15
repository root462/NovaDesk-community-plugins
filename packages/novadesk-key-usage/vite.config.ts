import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import type { Plugin } from "vite";

// The page is served from the plugin's own origin; inside NovaDesk's sandboxed
// frame its origin is opaque, where a `crossorigin` module script or
// stylesheet is fetched in CORS mode and refused. Same-origin loads need none.
const noCrossorigin = (): Plugin => ({
  name: "no-crossorigin",
  enforce: "post",
  transformIndexHtml: (html) => html.replace(/\s+crossorigin(=("[^"]*"|'[^']*'))?/g, ""),
});

// The page the plugin's local service serves (dist/ui). `base: "./"` keeps
// every asset relative, so the page works at 127.0.0.1:<port>/ and behind
// novadesk web's proxy prefix alike.
export default defineConfig({
  root: "web",
  base: "./",
  plugins: [react(), tailwindcss(), noCrossorigin()],
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./web/src", import.meta.url)),
      "@shared": fileURLToPath(new URL("./src/shared", import.meta.url)),
    },
  },
  build: {
    outDir: "../dist/ui",
    emptyOutDir: true,
    // one script and one stylesheet: a sandboxed frame with a strict CSP
    // loads fewer, larger files more reliably
    cssCodeSplit: false,
    chunkSizeWarningLimit: 1200,
    modulePreload: false,
    rollupOptions: { output: { manualChunks: undefined, entryFileNames: "assets/app.js", assetFileNames: "assets/[name][extname]" } },
  },
  server: { port: 5173 },
});
