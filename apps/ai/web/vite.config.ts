// Vite builds the AI app's web page into dist/ai, which apps/ai/index.ts serves.
//
// In development (`npm run dev`) Vite serves the app itself on :5173 with instant reloads and
// forwards /api requests to the Node server on :4321.

import react from "@vitejs/plugin-react";
import { existsSync } from "node:fs";
import { defineConfig } from "vite";

// The API server speaks HTTPS once `npm run cert` has made a certificate.
const apiScheme = existsSync("certs/server.crt") && process.env.HOME_AI_TLS !== "off" ? "https" : "http";

export default defineConfig({
  root: import.meta.dirname,
  plugins: [react()],
  build: {
    outDir: "../../../dist/ai",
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
      // changeOrigin sets the Host header to the API server's, which it requires. secure: false
      // because Vite itself doesn't trust your local CA; this hop never leaves this machine.
      "/api": { target: `${apiScheme}://127.0.0.1:4321`, changeOrigin: true, secure: false },
    },
  },
});
