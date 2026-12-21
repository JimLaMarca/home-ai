// Vite builds the AI's page into dist/ai, which apps/ai/index.ts serves under /ai/.
//
// In development, open it through the home page's Vite server: http://localhost:5173/ai/.

import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { buildConstants, getBuildSettings, readableFolders, toHomeServer } from "../../../web/shared/vite-settings.ts";

export default defineConfig({
  root: import.meta.dirname,
  base: "/ai/",
  plugins: [react()],
  define: buildConstants,
  build: getBuildSettings("ai"),
  server: {
    host: "127.0.0.1", // local only
    port: 5174,
    strictPort: true,
    fs: { allow: readableFolders },
    proxy: { "/api": toHomeServer, "/ai/api": toHomeServer },
  },
});
