import { defineConfig } from "mygo-cli";

export default defineConfig({
  name: "NovaDesk Panel",
  slug: "novadesk-panel",
  identifier: "com.beeowo.novadeskpanel",
  version: "0.2.0",
  // `mygo dev` runs devCommand and loads devUrl; `mygo build` runs
  // buildCommand and embeds frontendDist into the app.
  devUrl: "http://localhost:5173",
  devCommand: "bun run dev:web",
  buildCommand: "bun run build:web",
  frontendDist: "dist",
  bindings: "src/mygo.ts",
  out: "build",
  linux: {
    command: "novadesk-panel",
  },
});
