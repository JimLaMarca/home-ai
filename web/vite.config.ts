// Vite builds the home and login pages into dist/home, which src/home.ts serves.
//
// In development (`npm run dev`) open http://localhost:5173. This Vite server sends API calls to
// the Node server on :4321 and the AI's pages to its own Vite server on :5174.

import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { getBuildSettings, readableFolders, toHomeServer } from "./shared/vite-settings.ts";

export default defineConfig({
  root: import.meta.dirname,
  plugins: [react()],
  build: getBuildSettings("home"),
  server: {
    host: "127.0.0.1", // local only
    port: 5173,
    strictPort: true,
    fs: { allow: readableFolders },
    proxy: {
      "/api": toHomeServer,
      "/ai/api": toHomeServer, // before "/ai/", since the first match wins
      "/ai/": { target: "http://127.0.0.1:5174", ws: true },
    },
  },
});
