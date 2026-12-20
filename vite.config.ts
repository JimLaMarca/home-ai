// Vite builds the React app in web/ into web/dist, which src/web/server.ts serves.
//
// In development (`npm run dev`) Vite serves the app itself on :5173 with instant reloads and
// forwards /api requests to the Node server on :4321.

import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  root: "web",
  plugins: [react()],
  build: {
    outDir: "dist",
    emptyOutDir: true,
    // Vite warns above 500 kB, a limit meant for public sites on slow mobile networks. This app
    // is served over your home network, where React + MUI at ~515 kB (~160 kB gzipped) is fine.
    chunkSizeWarningLimit: 1024,
  },
  server: {
    host: "127.0.0.1", // local only, like the API server
    port: 5173,
    strictPort: true,
    proxy: {
      // changeOrigin sets the Host header to the API server's, which it requires.
      "/api": { target: "http://127.0.0.1:4321", changeOrigin: true },
    },
  },
});
