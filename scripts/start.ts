// `npm start` and `npm run dev`: runs home-ai, Kitchen and Family Hub together, and stops them all on
// Ctrl+C. `npm start` also runs the Cloudflare Tunnel, if there is one, and installs updates if they're on.
//
// Kitchen and Family Hub need a container manager (OrbStack, Docker Desktop or Colima) that's already
// running. Without one, home-ai still starts, just without them.

import { spawn, type ChildProcess, type SpawnOptions } from "node:child_process";
import { existsSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import { describeApps } from "../src/apps.ts";
import { config, projectRoot } from "../src/config.ts";
import { keepLog } from "../src/server-status/keep-log.ts";
import { runGit } from "./git.ts";
import { getGitHubName, hasPassedChecks } from "./github-checks.ts";
import { HomeServer } from "./home-server.ts";
import { runWithUpdates } from "./run-with-updates.ts";
import { startTunnel } from "./tunnel.ts";
import { Updater } from "./updater.ts";

const DOCKER_CHECK_MS = 10_000;
const UPDATE_CHECK_MS = 5 * 60_000;
const UPDATE_TRIAL_MS = 60_000;
const isDevelopment = process.argv[2] === "dev";

keepLog(config.serverLogFile); // the same one as the server's, for the lines about updates

type ContainerApp = { name: string; script: string; stopCommand: string };
// Only their names and scripts are used here. The apps themselves start in src/server.ts.
const containerApps: ContainerApp[] = describeApps().flatMap(({ id, name, kind, app }) =>
  kind === "external" && app.container
    ? [{ name, script: app.container.composeScript, stopCommand: `npm run ${id}:down` }]
    : [],
);

let isStopping = false;
let homeServer: HomeServer | null = null;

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

/**
 * Runs an npm command, and shows what it prints.
 *
 * @throws if it fails
 */
async function runNpm(folder: string, ...args: string[]): Promise<void> {
  const exitCode = await waitForExit(spawn("npm", args, { cwd: folder, stdio: "inherit" }));
  if (exitCode !== 0) throw new Error(`npm ${args[0]} failed`);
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

function startHomeServer(): HomeServer {
  // It reads .env again, since Kitchen's first start adds a secret there.
  homeServer = new HomeServer(["--env-file-if-exists=.env", isDevelopment ? "scripts/dev.ts" : "src/server.ts"]);
  return homeServer;
}

/**
 * Starts the apps in containers again after an update, but only the ones it changed.
 */
async function restartChangedApps(changedFiles: string[]): Promise<void> {
  for (const app of startedApps) {
    const folders = [`${path.dirname(path.relative(projectRoot, app.script))}/`, "src/containers/"];
    if (isStopping || !changedFiles.some((file) => folders.some((folder) => file.startsWith(folder)))) continue;
    console.log(`[update] Restarting ${app.name}…`);
    await runComposeScript(app, "up", { stdio: "inherit" });
  }
}

/**
 * Gets ready to install updates, if that's turned on.
 *
 * @param runningCommit the version that was just built
 * @returns null when updates are off
 */
async function createUpdater(runningCommit: string | null): Promise<Updater | null> {
  if (!config.updatesEnabled || isDevelopment) return null;
  const githubName = getGitHubName(await runGit(projectRoot, "config", "--get", "remote.origin.url").catch(() => ""));
  if (!runningCommit || !githubName) {
    console.log("\nUpdates are off. They need this folder to be a git clone from GitHub.\n");
    return null;
  }
  const updater = new Updater(
    {
      folder: projectRoot,
      hasPassedChecks: (commit) => hasPassedChecks(githubName, commit),
      build: async (folder) => {
        await runNpm(folder, "ci", "--ignore-scripts", "--no-audit", "--no-fund", "--silent");
        await runNpm(folder, "run", "build", "--silent");
      },
    },
    runningCommit,
  );
  await updater.cleanUp().catch(() => {}); // in case the last run stopped halfway
  console.log("Updates are on: new versions install by themselves.");
  return updater;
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
  void homeServer?.stop();
});
// Printing to a window that's gone fails, and that shouldn't stop the cleanup.
process.stdout.on("error", () => {});
process.stderr.on("error", () => {});

if (await isAlreadyRunning()) {
  console.error(`Something is already using port ${config.webPort}. Is home-ai already running?`);
  process.exit(1);
}
const runningCommit = await runGit(projectRoot, "rev-parse", "HEAD").catch(() => null);
if (!isDevelopment) {
  const buildExitCode = await waitForExit(
    spawn("npm", ["run", "build", "--silent"], { cwd: projectRoot, stdio: "inherit" }),
  );
  if (buildExitCode !== 0) process.exit(buildExitCode);
}
const startedApps = isStopping ? [] : await startContainerApps();
const tunnel = config.tunnelId && !isDevelopment && !isStopping ? startTunnel() : null;
const updater = await createUpdater(runningCommit);
const exitCode = isStopping
  ? 0
  : await runWithUpdates({
      startServer: startHomeServer,
      updater,
      restartChangedApps,
      isStopping: () => isStopping,
      checkEveryMs: UPDATE_CHECK_MS,
      trialMs: UPDATE_TRIAL_MS,
    });
tunnel?.kill();
if (startedApps.length > 0) await stopContainerApps(startedApps);
process.exit(exitCode);
