// What the home page's and the apps' Vite configs have in common.

import { existsSync } from "node:fs";
import path from "node:path";
import type { ProxyOptions } from "vite";

const projectRoot = path.resolve(import.meta.dirname, "../..");

// The server speaks HTTPS once `npm run cert` has made a certificate.
const usesHttps = existsSync(path.join(projectRoot, "certs", "server.crt")) && process.env.HOME_AI_TLS !== "off";

/**
 * In development, sends a path on to the Node server. changeOrigin sets the Host header to the
 * server's, which it requires. secure: false because Vite itself doesn't trust your local CA;
 * this hop never leaves this machine.
 */
export const toHomeServer: ProxyOptions = {
  target: `${usesHttps ? "https" : "http"}://127.0.0.1:4321`,
  changeOrigin: true,
  secure: false,
};

/**
 * The only folders the dev servers may read files from. Vite's default is the whole project,
 * which would include data/users.json.
 */
export const readableFolders = ["web", "apps/ai/web", "node_modules"].map((folder) => path.join(projectRoot, folder));

/**
 * @param appName the folder inside dist/, like "home"
 */
export function getBuildSettings(appName: string) {
  return {
    outDir: path.join(projectRoot, "dist", appName),
    emptyOutDir: true,
    // Vite warns above 500 kB, a limit meant for public sites on slow mobile networks. These
    // pages are served over your home network, where React + MUI is fine.
    chunkSizeWarningLimit: 1024,
  };
}
