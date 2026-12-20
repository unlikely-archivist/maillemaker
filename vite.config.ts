import { defineConfig } from "vitest/config";

import { betaPage } from "./src/server/beta-page.ts";
import { inlayGenerator } from "./src/server/inlay-generation.ts";

export default defineConfig({
  plugins: [betaPage(), inlayGenerator()],
  server: { port: 5178, strictPort: true },
  base: process.env.PAGES_BASE ?? "/", // GitHub Pages serves the app under /<repo>/
  build: { target: "es2022", rolldownOptions: { input: ["index.html", "beta.html", "manual.html", "whats-new.html"] } },
  test: { dir: "tests" }, // agent tools under .claude/ ship their own test files
});
