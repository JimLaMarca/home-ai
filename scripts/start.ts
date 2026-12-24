// `npm start` and `npm run dev`: runs home-ai, Kitchen and Family Hub together, and stops them all on
// Ctrl+C. `npm start` also runs the Cloudflare Tunnel, if there is one.
//
// Kitchen and Family Hub need a container manager (OrbStack, Docker Desktop or Colima) that's already
// running. Without one, home-ai still starts, just without them.

import { spawn, type ChildProcess, type SpawnOptions } from "node:child_process";
import { existsSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import { describeApps } from "../src/apps.ts";
import { config, projectRoot } from "../src/config.ts";
import { startTunnel } from "./tunnel.ts";

const DOCKER_CHECK_MS = 10_000;
const isDevelopment = process.argv[2] === "dev";

type ContainerApp = { name: string; script: string; stopCommand: string };
// Only their names and scripts are used here. The apps themselves start in src/server.ts.
const containerApps: ContainerApp[] = describeApps().flatMap(({ id, name, kind, app }) =>
  kind === "external" && app.container
    ? [{ name, script: app.container.composeScript, stopCommand: `npm run ${id}:down` }]
    : [],
);

let isStopping = false;
let homeServer: ChildProcess | null = null;

/**
 * Waits for a program to finish.
 *
 * @returns its exit code, or 1 if it couldn't run or was stopped
 */
function waitForExit(child: ChildProcess): Promise<number> {
  return new Promise((resolve) => {
    child.on("error", () => resolve(1));
    child.on("exit", (code) => resolve(code ?? 1));
  });
}

function runNode(args: string[]): ChildProcess {
  return spawn(process.execPath, args, { cwd: projectRoot, stdio: "inherit" });
}

/**
 * Checks if something already answers on home-ai's port. Starting twice would end with the second
 * one stopping the first one's apps.
 */
function isAlreadyRunning(): Promise<boolean> {
  return new Promise((resolve) => {
    const connection = net.connect(config.webPort, "127.0.0.1");
    connection.on("connect", () => {
      connection.destroy();
      resolve(true);
    });
    connection.on("error", () => resolve(false));
  });
}

async function isDockerRunning(): Promise<boolean> {
  return (await waitForExit(spawn("docker", ["info"], { stdio: "ignore", timeout: DOCKER_CHECK_MS }))) === 0;
}

/**
 * Finds out what's missing for the apps in containers to run.
 *
 * @returns what to do about it, or null if they can start
 */
async function getContainerProblem(): Promise<string | null> {
  if (!config.behindProxy && !existsSync(path.join(config.certDir, "ca.crt")))
    return "They need HTTPS. Run `npm run cert` once, then start again.";
  if (!(await isDockerRunning()))
    return "Open OrbStack (or Docker Desktop), wait until it's running, then start again.";
  return null;
}

function runComposeScript(app: ContainerApp, action: "up" | "down", options: SpawnOptions): Promise<number> {
  return waitForExit(
    spawn(process.execPath, ["--env-file-if-exists=.env", app.script, action], { cwd: projectRoot, ...options }),
  );
}

/**
 * Starts the apps in containers and waits until they're ready. Any problem is printed, and home-ai
 * goes on without that app.
 *
 * @returns the apps to stop later
 */
async function startContainerApps(): Promise<ContainerApp[]> {
  const problem = await getContainerProblem();
  if (problem) {
    console.log(`\n${containerApps.map((app) => app.name).join(" and ")} are off. ${problem}\n`);
    return [];
  }
  const started: ContainerApp[] = [];
  for (const app of containerApps) {
    if (isStopping) break;
    console.log(`Starting ${app.name}…`);
    started.push(app); // even if it fails, since part of it may be running
    const exitCode = await runComposeScript(app, "up", { stdio: "inherit" });
    if (exitCode !== 0 && !isStopping)
      console.log(`\n${app.name} didn't start, see above. The rest of home-ai works without it.\n`);
  }
  return started;
}

/**
 * Stops the apps in containers. What's saved in them stays in data/. This runs apart from the
 * terminal, so a second Ctrl+C or a closed window can't cut it off halfway.
 */
async function stopContainerApps(started: ContainerApp[]): Promise<void> {
  console.log(`Stopping ${started.map((app) => app.name).join(" and ")}…`);
  const exitCodes = await Promise.all(
    started.map((app) => runComposeScript(app, "down", { stdio: "ignore", detached: true })),
  );
  const stillRunning = started.filter((_app, index) => exitCodes[index] !== 0);
  for (const app of stillRunning) console.log(`${app.name} didn't stop. Try \`${app.stopCommand}\`.`);
  if (stillRunning.length === 0) console.log("Everything is stopped.");
}

/**
 * Runs home-ai until it's stopped.
 *
 * @returns its exit code
 */
async function runHomeServer(): Promise<number> {
  // It reads .env again, since Kitchen's first start adds a secret there.
  homeServer = runNode(
    isDevelopment ? ["--env-file-if-exists=.env", "scripts/dev.ts"] : ["--env-file-if-exists=.env", "src/server.ts"],
  );
  return waitForExit(homeServer);
}

// Ctrl+C and closing the window reach home-ai by themselves. All that's left is to not quit
// before it has, and then stop the other apps.
for (const signal of ["SIGINT", "SIGHUP"] as const) {
  process.on(signal, () => {
    isStopping = true;
  });
}
process.on("SIGTERM", () => {
  isStopping = true;
  homeServer?.kill("SIGTERM");
});
// Printing to a window that's gone fails, and that shouldn't stop the cleanup.
process.stdout.on("error", () => {});
process.stderr.on("error", () => {});

if (await isAlreadyRunning()) {
  console.error(`Something is already using port ${config.webPort}. Is home-ai already running?`);
  process.exit(1);
}
if (!isDevelopment) {
  const buildExitCode = await waitForExit(
    spawn("npm", ["run", "build", "--silent"], { cwd: projectRoot, stdio: "inherit" }),
  );
  if (buildExitCode !== 0) process.exit(buildExitCode);
}
const startedApps = isStopping ? [] : await startContainerApps();
const tunnel = config.tunnelId && !isDevelopment && !isStopping ? startTunnel() : null;
const exitCode = isStopping ? 0 : await runHomeServer();
tunnel?.kill();
if (startedApps.length > 0) await stopContainerApps(startedApps);
process.exit(exitCode);
