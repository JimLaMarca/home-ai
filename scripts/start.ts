// `npm start` and `npm run dev`: runs Kitchen and home-ai together, and stops both on Ctrl+C.
//
// Kitchen needs a container manager (OrbStack, Docker Desktop or Colima) that's already running.
// Without one, home-ai still starts, just without Kitchen.

import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import { config, projectRoot } from "../src/config.ts";

const DOCKER_CHECK_MS = 10_000;
const isDevelopment = process.argv[2] === "dev";
const kitchenScript = ["--env-file-if-exists=.env", "apps/kitchen/compose.ts"];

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
 * one stopping the first one's Kitchen.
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
 * Finds out what's missing for Kitchen to run.
 *
 * @returns what to do about it, or null if it can start
 */
async function getKitchenProblem(): Promise<string | null> {
  if (!existsSync(path.join(config.certDir, "ca.crt"))) return "It needs HTTPS. Run `npm run cert` once, then start again.";
  if (!(await isDockerRunning())) return "Open OrbStack (or Docker Desktop), wait until it's running, then start again.";
  return null;
}

/**
 * Starts Kitchen and waits until it's ready. Any problem is printed, and home-ai goes on without it.
 *
 * @returns true if there's something to stop later
 */
async function startKitchen(): Promise<boolean> {
  const problem = await getKitchenProblem();
  if (problem) {
    console.log(`\nKitchen is off. ${problem}\n`);
    return false;
  }
  console.log("Starting Kitchen…");
  const exitCode = await waitForExit(runNode([...kitchenScript, "up"]));
  if (exitCode !== 0 && !isStopping) console.log("\nKitchen didn't start, see above. The rest of home-ai works without it.\n");
  return true;
}

/**
 * Stops Kitchen. The recipes stay in data/kitchen. It runs apart from this terminal, so a second
 * Ctrl+C or a closed window can't cut it off halfway.
 */
async function stopKitchen(): Promise<void> {
  console.log("Stopping Kitchen…");
  const stopping = spawn(process.execPath, [...kitchenScript, "down"], { cwd: projectRoot, stdio: "ignore", detached: true });
  const exitCode = await waitForExit(stopping);
  console.log(exitCode === 0 ? "Everything is stopped." : "Kitchen didn't stop. Try `npm run kitchen:down`.");
}

/**
 * Runs home-ai until it's stopped.
 *
 * @returns its exit code
 */
async function runHomeServer(): Promise<number> {
  // It reads .env again, since Kitchen's first start adds a secret there.
  homeServer = runNode(isDevelopment ? ["--env-file-if-exists=.env", "scripts/dev.ts"] : ["--env-file-if-exists=.env", "src/server.ts"]);
  return waitForExit(homeServer);
}

// Ctrl+C and closing the window reach home-ai by themselves. All that's left is to not quit
// before it has, and then stop Kitchen.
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
  const buildExitCode = await waitForExit(spawn("npm", ["run", "build", "--silent"], { cwd: projectRoot, stdio: "inherit" }));
  if (buildExitCode !== 0) process.exit(buildExitCode);
}
const hasKitchen = isStopping ? false : await startKitchen();
const exitCode = isStopping ? 0 : await runHomeServer();
if (hasKitchen) await stopKitchen();
process.exit(exitCode);
