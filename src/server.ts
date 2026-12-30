import { existsSync, readFileSync } from "node:fs";
import type net from "node:net";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import type { Hono } from "hono";
import { createApps } from "./apps.ts";
import { openAccountDatabase } from "./auth/account-database.ts";
import { Auth } from "./auth/auth.ts";
import { PasskeySetups } from "./auth/passkey-setups.ts";
import { Passkeys } from "./auth/passkeys.ts";
import { UserStore } from "./auth/users.ts";
import { startBackups } from "./backups/backups.ts";
import { openPersonalCalendars } from "./calendars/open-calendars.ts";
import { config, getHomeOrigin, projectRoot } from "./config.ts";
import { AppSignIns } from "./gateway/app-sign-ins.ts";
import { createGatewayHandler } from "./gateway/gateway.ts";
import { createHomeHandler, type HomeOptions } from "./home.ts";
import type { HomeEnvironment } from "./http/api.ts";
import { getAllowedHostnames, getLocalHostname, getNetworkUrls, isLoopback } from "./http/hosts.ts";
import { openInvites, openPasswordResets } from "./people/one-time-links.ts";
import { loadOidcKeys } from "./oidc/keys.ts";
import { createLoginService } from "./oidc/login-service.ts";
import { readAppLog } from "./server-status/find-log.ts";
import { keepLog } from "./server-status/keep-log.ts";
import { describeHomeServer, listBackupProgram, parseOtherApps } from "./server-status/other-apps.ts";
import { readServerStatus, shareReadings } from "./server-status/read-status.ts";
import { listContainerApps } from "./server-status/services.ts";
import { createListener, listen, type TlsFiles } from "./http/listener.ts";
import { type ReadyMessage, STOP_WHEN_FREE } from "./updates/messages.ts";

// Starts the home server: checks it's safe to open, starts the apps, and listens.
keepLog(config.serverLogFile);
const { webHost: host, webPort: port, publicPort, publicHost, behindProxy } = config;

const FREE_CHECK_MS = 2000;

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
 * @returns the certificate and key, or null when `npm run cert` hasn't been run
 */
function loadTlsFiles(): TlsFiles | null {
  const filesExist = existsSync(config.tlsCertFile) && existsSync(config.tlsKeyFile);
  const filesWereChosen = process.env.HOME_AI_TLS_CERT || process.env.HOME_AI_TLS_KEY;
  if (filesWereChosen && !filesExist)
    exitWithError("HOME_AI_TLS_CERT / HOME_AI_TLS_KEY point at files that don't exist.");
  return filesExist ? { cert: readFileSync(config.tlsCertFile), key: readFileSync(config.tlsKeyFile) } : null;
}

const tls = config.tlsEnabled ? loadTlsFiles() : null;
const scheme = tls ? "https" : "http";
const usesHttps = tls !== null || behindProxy;
const homeOrigin = getHomeOrigin();
const passkeyOptions = {
  origin: usesHttps ? homeOrigin : homeOrigin.replace("https:", "http:"),
  setups: new PasskeySetups(),
};
const accounts = await openAccountDatabase(config.dataDir, passkeyOptions);
const users = new UserStore(accounts);
const passkeys = new Passkeys({ accounts, users, ...passkeyOptions });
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
const otherApps = [
  describeHomeServer(config.serverLogFile),
  ...parseOtherApps(config.otherApps),
  ...listBackupProgram(config.backupProgramFolder),
];
const readStatus = shareReadings(async () =>
  readServerStatus(config.ollamaUrl, listContainerApps(apps), await backups.getStatus(), otherApps),
);
const apps = createApps({ calendars, users, readServerStatus: readStatus });

const backups = await startBackups(apps);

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

const allowedHosts = getAllowedHostnames([...config.webAllowedHosts, publicHost]);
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
const appSignIns = new AppSignIns();
const homeOptions: HomeOptions = {
  auth,
  users,
  passkeys,
  passwordsAllowed: config.passwordsAllowed,
  calendars,
  invites: openInvites(path.join(config.dataDir, "invites.json")),
  passwordResets: openPasswordResets(path.join(config.dataDir, "password-resets.json")),
  linkOrigin: usesHttps && isOpenToOthers ? homeOrigin : null,
  apps,
  appRoutes,
  unavailableApps,
  loginService,
  readServerStatus: readStatus,
  readServerLog: (name) => readAppLog(name, listContainerApps(apps), otherApps),
  port: publicPort,
  allowedHosts,
  publicHost,
  secure: usesHttps,
  appSignIns,
  behindProxy,
  caCertificate: existsSync(caFile) ? readFileSync(caFile) : null,
  webFolder: path.join(projectRoot, "dist", "home"),
};
const server = createListener({
  port: publicPort,
  allowedHosts,
  tls,
  behindProxy,
  onRequest: createHomeHandler(homeOptions),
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
if (behindProxy && config.localPort) gateways.push(...(await startLocalDoor(config.localPort)));
console.log(
  `  login: ${loginRequired ? `required · ${userCount} account${userCount === 1 ? "" : "s"}` : "off (local only, no accounts)"}`,
);
if (!config.passwordsAllowed)
  console.log("  passkeys only · to set up someone's first one: npm run user -- link <name>");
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
      const onRequest = createGatewayHandler({ app, auth, allowedHosts: appHosts, homeOrigin, appSignIns });
      const gateway = createListener({
        port: Number(publicAppPort || 443),
        allowedHosts: appHosts,
        tls,
        behindProxy,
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

/**
 * Opens home to your own network next to the proxy, so there's a way in when the internet is down. It has its own
 * port, which the proxy never sends anyone to, so passwords are fine there. Kitchen and Family Hub aren't on it.
 *
 * @returns the listener, or nothing if it couldn't start
 */
async function startLocalDoor(localPort: number): Promise<net.Server[]> {
  try {
    const localTls = loadTlsFiles();
    if (!localTls) throw new Error("needs HTTPS (run `npm run cert`)");
    const localHosts = getAllowedHostnames(config.webAllowedHosts);
    const onRequest = createHomeHandler({
      ...homeOptions,
      passwordsAllowed: true,
      behindProxy: false,
      loginService: null,
      port: localPort,
      allowedHosts: localHosts,
      publicHost: getLocalHostname(),
    });
    const door = createListener({ port: localPort, allowedHosts: localHosts, tls: localTls, onRequest });
    await listen(door, localPort, "0.0.0.0");
    console.log(`  at home, with a password: ${getNetworkUrls(localPort, "https").join("  ")}`);
    return [door];
  } catch (error) {
    console.log(`  at home, with a password: off, ${(error as Error).message}`);
    return [];
  }
}

async function stopApps(): Promise<void> {
  for (const { app } of mountedApps) await app.stop();
}

/**
 * Stops the server and the apps (so every conversation's log gets a run_end line).
 */
async function shutdown(): Promise<void> {
  backups.stop();
  for (const listener of [server, ...gateways]) listener.close();
  await stopApps();
  process.exit(0);
}

/**
 * Stops once nobody is using the apps, so an update never interrupts an answer or loses a chat.
 */
async function shutDownWhenFree(): Promise<void> {
  while (mountedApps.some(({ app }) => app.isBusy())) await wait(FREE_CHECK_MS);
  await shutdown();
}

// `npm start` runs this and listens. Started any other way, there's nobody to tell.
process.on("message", (message) => {
  if (message === STOP_WHEN_FREE) void shutDownWhenFree();
});
process.send?.({ ready: true, brokenApps: [...unavailableApps] } satisfies ReadyMessage);
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
process.on("SIGHUP", shutdown); // the terminal window was closed
