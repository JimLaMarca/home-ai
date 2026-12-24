import { existsSync, readFileSync } from "node:fs";
import type net from "node:net";
import path from "node:path";
import type { Hono } from "hono";
import { createApps } from "./apps.ts";
import { openAccountDatabase } from "./auth/account-database.ts";
import { Auth } from "./auth/auth.ts";
import { findCookieDomainProblem } from "./auth/session-cookie.ts";
import { UserStore } from "./auth/users.ts";
import { openPersonalCalendars } from "./calendars/open-calendars.ts";
import { config, projectRoot } from "./config.ts";
import { createGatewayHandler } from "./gateway/gateway.ts";
import { createHomeHandler } from "./home.ts";
import type { HomeEnvironment } from "./http/api.ts";
import { getAllowedHostnames, getNetworkUrls, isLoopback } from "./http/hosts.ts";
import { openInvites, openPasswordResets } from "./people/one-time-links.ts";
import { loadOidcKeys } from "./oidc/keys.ts";
import { createLoginService } from "./oidc/login-service.ts";
import { readServerStatus, shareReadings } from "./server-status/read-status.ts";
import { listContainerApps } from "./server-status/services.ts";
import { createListener, listen, type TlsFiles } from "./http/listener.ts";

// Starts the home server: checks it's safe to open, starts the apps, and listens.
const { webHost: host, webPort: port, publicPort, publicHost, behindProxy } = config;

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
  if (filesWereChosen && !filesExist)
    exitWithError("HOME_AI_TLS_CERT / HOME_AI_TLS_KEY point at files that don't exist.");
  return filesExist ? { cert: readFileSync(config.tlsCertFile), key: readFileSync(config.tlsKeyFile) } : null;
}

const tls = loadTlsFiles();
const scheme = tls ? "https" : "http";
const accounts = await openAccountDatabase(config.dataDir);
const users = new UserStore(accounts);
const userCount = await users.count();

// Other people can reach it when it's open to the network, or when a proxy sends them here.
const isOpenToOthers = !isLoopback(host) || behindProxy;
if (behindProxy && userCount === 0)
  exitWithError("HOME_AI_BEHIND_PROXY needs an account. Create one: npm run user -- add <name>");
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

const auth = new Auth({ accounts, users, alwaysRequired: isOpenToOthers });

const calendars = openPersonalCalendars();
const readStatus = shareReadings(() => readServerStatus(config.ollamaUrl, listContainerApps(apps)));
const apps = createApps({ calendars, users, readServerStatus: readStatus });

const mountedApps = apps.filter((app) => app.kind === "mounted");
const unavailableApps = new Set<string>();
const appRoutes = new Map<string, Hono<HomeEnvironment>>();
for (const { id, name, app } of mountedApps) {
  try {
    appRoutes.set(id, await app.start());
  } catch (error) {
    // One broken app shouldn't take the rest down.
    unavailableApps.add(id);
    console.error(`[apps] ${name} failed to start: ${String(error)}`);
  }
}

const appHostnames = apps.filter((app) => app.kind === "external").map((app) => new URL(app.href).hostname);
const cookieProblem = findCookieDomainProblem([publicHost, ...appHostnames], config.cookieDomain);
if (cookieProblem) exitWithError(cookieProblem);
const allowedHosts = getAllowedHostnames([...config.webAllowedHosts, publicHost]);
const usesHttps = tls !== null || behindProxy;
const homeOrigin = new URL(`https://${publicHost}:${publicPort}`).origin; // leaves out the port when it's 443
const usesLoginService = usesHttps && apps.some((app) => app.kind === "external" && app.app.login);
const loginService = usesLoginService
  ? createLoginService({
      homeOrigin,
      apps,
      auth,
      users,
      keys: loadOidcKeys(path.join(config.dataDir, "oidc", "keys.json")),
    })
  : null;
const caFile = path.join(config.certDir, "ca.crt");
const server = createListener({
  port: publicPort,
  allowedHosts,
  tls,
  onRequest: createHomeHandler({
    auth,
    users,
    calendars,
    invites: openInvites(path.join(config.dataDir, "invites.json")),
    passwordResets: openPasswordResets(path.join(config.dataDir, "password-resets.json")),
    linkOrigin: usesHttps && isOpenToOthers ? homeOrigin : null,
    apps,
    appRoutes,
    unavailableApps,
    loginService,
    readServerStatus: readStatus,
    port: publicPort,
    allowedHosts,
    publicHost,
    secure: usesHttps,
    cookieDomain: config.cookieDomain,
    behindProxy,
    caCertificate: existsSync(caFile) ? readFileSync(caFile) : null,
    webFolder: path.join(projectRoot, "dist", "home"),
  }),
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
  await stopApps();
  process.exit(1);
}

console.log(`home-ai · ${scheme}://localhost:${port}`);
if (!isLoopback(host)) console.log(`  on your network: ${getNetworkUrls(port, scheme).join("  ")}`);
const loginRequired = await auth.required();
const gateways = await startGateways(loginRequired);
console.log(
  `  login: ${loginRequired ? `required · ${userCount} account${userCount === 1 ? "" : "s"}` : "off (local only, no accounts)"}`,
);
if (tls) console.log(`  HTTPS on · new devices: install ${scheme}://<this address>:${port}/ca.crt once`);
for (const { id, name, app } of mountedApps) {
  console.log(`  ${name}: ${unavailableApps.has(id) ? "not running, see the error above" : app.describe()}`);
}

/**
 * Opens a port for each app that runs as its own server. That needs HTTPS and a login, since the
 * login is the only thing in front of those apps.
 *
 * @returns the gateways that started
 */
async function startGateways(hasLogin: boolean): Promise<net.Server[]> {
  const started: net.Server[] = [];
  for (const app of apps.filter((entry) => entry.kind === "external")) {
    try {
      if (!usesHttps) throw new Error("needs HTTPS (run `npm run cert`)");
      if (!hasLogin) throw new Error("needs an account (run `npm run user -- add <name>`)");
      const { hostname, port: publicAppPort } = new URL(app.href);
      const appHosts = new Set([...allowedHosts, hostname]);
      const onRequest = createGatewayHandler({ app, auth, allowedHosts: appHosts, homeOrigin });
      const gateway = createListener({
        port: Number(publicAppPort || 443),
        allowedHosts: appHosts,
        tls,
        onRequest,
      });
      await listen(gateway, app.app.port, host);
      started.push(gateway);
      console.log(
        `  ${app.name}: ${app.href}${app.app.loginCookies && !app.app.login ? " (with its own login; `npm run kitchen:up` connects it to yours)" : ""}`,
      );
    } catch (error) {
      unavailableApps.add(app.id);
      console.log(`  ${app.name}: off, ${(error as Error).message}`);
    }
  }
  return started;
}

async function stopApps(): Promise<void> {
  for (const { app } of mountedApps) await app.stop();
}

/**
 * Stops the server and the apps (so every conversation's log gets a run_end line).
 */
async function shutdown(): Promise<void> {
  for (const listener of [server, ...gateways]) listener.close();
  await stopApps();
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
process.on("SIGHUP", shutdown); // the terminal window was closed
