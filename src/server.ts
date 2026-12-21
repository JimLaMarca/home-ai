// Starts the home server: checks it's safe to open, starts the apps, and listens.
//
// By default it listens on 127.0.0.1, so only this machine can connect. HOME_AI_HOST=0.0.0.0 opens
// it to your network, and then it refuses to start without HTTPS and an account.

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { createAiApp } from "../apps/ai/index.ts";
import { Auth } from "./auth/auth.ts";
import { SessionStore } from "./auth/sessions.ts";
import { UserStore } from "./auth/users.ts";
import { config } from "./config.ts";
import { createHomeHandler } from "./home.ts";
import { getAllowedHostnames, getNetworkUrls, isLoopback } from "./http/hosts.ts";
import { createListener, listen, type TlsFiles } from "./http/listener.ts";

const { webHost: host, webPort: port } = config;

/**
 * Prints a startup problem and stops the server.
 */
function exitWithError(message: string): never {
  console.error(`[fatal] ${message}`);
  process.exit(1);
}

/**
 * Loads the HTTPS certificate.
 *
 * @returns the certificate and key, or null when HTTPS is off or `npm run cert` hasn't been run
 */
function loadTlsFiles(): TlsFiles | null {
  if (!config.tlsEnabled) return null;
  const filesExist = existsSync(config.tlsCertFile) && existsSync(config.tlsKeyFile);
  const filesWereChosen = process.env.HOME_AI_TLS_CERT || process.env.HOME_AI_TLS_KEY;
  if (filesWereChosen && !filesExist) exitWithError("HOME_AI_TLS_CERT / HOME_AI_TLS_KEY point at files that don't exist.");
  return filesExist ? { cert: readFileSync(config.tlsCertFile), key: readFileSync(config.tlsKeyFile) } : null;
}

const tls = loadTlsFiles();
const scheme = tls ? "https" : "http";
const users = new UserStore(path.join(config.dataDir, "users.json"));
const userCount = await users.count();

if (!isLoopback(host)) {
  // Never open the server to the network unencrypted or without accounts.
  if (!tls) {
    exitWithError(
      `HOME_AI_HOST=${host} opens the web UI to your network, which needs HTTPS so passwords\n` +
        "        can't be read off the Wi-Fi. Run `npm run cert` once, then start again.",
    );
  }
  if (userCount === 0) {
    exitWithError(
      `HOME_AI_HOST=${host} opens the web UI to your network, which needs an account.\n` +
        "        Create one: npm run user -- add <name>",
    );
  }
}

const auth = new Auth({
  users,
  sessions: new SessionStore(path.join(config.dataDir, "sessions.json")),
  alwaysRequired: !isLoopback(host),
});

const aiApp = createAiApp();
await aiApp.start();

const allowedHosts = getAllowedHostnames(config.webAllowedHosts);
const server = createListener({
  port,
  allowedHosts,
  tls,
  onRequest: createHomeHandler({ auth, users, aiApp, port, allowedHosts, secure: tls !== null, caFile: path.join(config.certDir, "ca.crt") }),
});

try {
  await listen(server, port, host);
} catch (error) {
  const portInUse = (error as NodeJS.ErrnoException).code === "EADDRINUSE";
  console.error(
    portInUse
      ? `[fatal] port ${port} is already in use. Is the web UI already running? Or set HOME_AI_PORT.`
      : `[fatal] could not start the web server: ${String(error)}`,
  );
  await aiApp.stop();
  process.exit(1);
}

console.log(`home-ai · ${scheme}://localhost:${port}`);
if (!isLoopback(host)) console.log(`  on your network: ${getNetworkUrls(port, scheme).join("  ")}`);
const loginRequired = await auth.required();
console.log(`  login: ${loginRequired ? `required · ${userCount} account${userCount === 1 ? "" : "s"}` : "off (local only, no accounts)"}`);
if (tls) console.log(`  HTTPS on · new devices: install ${scheme}://<this address>:${port}/ca.crt once`);
console.log(`  ${aiApp.describe()}`);

/**
 * Stops the server and the apps (so every conversation's log gets a run_end line).
 */
async function shutdown(): Promise<void> {
  server.close();
  await aiApp.stop();
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
