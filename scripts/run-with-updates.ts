import { setTimeout as wait } from "node:timers/promises";
import type { HomeServer } from "./home-server.ts";
import type { Updater } from "./updater.ts";

export type RunOptions = {
  startServer: () => HomeServer;
  /**
   * finds and installs new versions, or null to keep running this one
   */
  updater: Updater | null;
  /**
   * starts the apps in containers again, if any of these files are theirs
   */
  restartChangedApps: (changedFiles: string[]) => Promise<void>;
  /**
   * whether everything is being stopped, like after Ctrl+C
   */
  isStopping: () => boolean;
  /**
   * how long to wait between looking for updates
   */
  checkEveryMs: number;
  /**
   * how long a new version has to keep running before the old one is thrown away
   */
  trialMs: number;
};

/**
 * Runs the home server until it's stopped, and swaps in new versions along the way.
 *
 * @returns its exit code
 */
export async function runWithUpdates(options: RunOptions): Promise<number> {
  const { startServer, updater, isStopping } = options;
  let server = startServer();
  if (!updater) return server.exited;

  // Only a version that breaks something that worked before counts as broken.
  let brokenApps = await server.waitUntilReady().catch(() => []);
  while (!isStopping()) {
    const stopLooking = new AbortController();
    const found = await Promise.race([server.exited, prepareNextUpdate(updater, options, stopLooking.signal)]);
    stopLooking.abort();
    if (typeof found === "number") return found;

    const exitCode = await server.stopWhenFree();
    if (isStopping() || exitCode !== 0) return exitCode;
    ({ server, brokenApps } = await switchVersion(found.commit, updater, options, brokenApps));
  }
  return server.exited;
}

/**
 * Looks for a new version now and then, and builds the first one it finds. A problem is printed once, and it keeps
 * looking.
 */
async function prepareNextUpdate(
  updater: Updater,
  { checkEveryMs, isStopping }: RunOptions,
  signal: AbortSignal,
): Promise<{ commit: string }> {
  let lastProblem = "";
  while (true) {
    await wait(checkEveryMs, undefined, { ref: false });
    // The server stopped, so nobody is waiting for this anymore.
    if (signal.aborted || isStopping()) return new Promise(() => {});
    try {
      const commit = await updater.findUpdate();
      lastProblem = "";
      if (!commit) continue;
      console.log("[update] Getting a new version ready…");
      await updater.prepare(commit);
      console.log("[update] It's ready. It goes in once nobody is chatting with the AI.");
      return { commit };
    } catch (error) {
      const problem = (error as Error).message;
      if (problem !== lastProblem && !isStopping() && !signal.aborted) console.log(`[update] Can't update: ${problem}`);
      lastProblem = problem;
    }
  }
}

type Running = { server: HomeServer; brokenApps: string[] };

/**
 * Puts a prepared version in place and starts it. If it doesn't work, the old one comes back.
 *
 * @param brokenBefore the apps that already didn't start with the old version
 */
async function switchVersion(
  commit: string,
  updater: Updater,
  { startServer, restartChangedApps, isStopping, trialMs }: RunOptions,
  brokenBefore: string[],
): Promise<Running> {
  const changedFiles = await updater.listChangedFiles(commit).catch(() => []);
  let server: HomeServer | null = null;
  try {
    await updater.install(commit);
    await restartChangedApps(changedFiles);
    server = startServer();
    const brokenApps = await server.waitUntilReady();
    const newlyBroken = brokenApps.filter((name) => !brokenBefore.includes(name));
    if (newlyBroken.length > 0) throw new Error(`${newlyBroken.join(" and ")} didn't start`);
    await server.waitWhileUp(trialMs);
    await updater.keep(commit);
    console.log(`[update] Done: this is version ${commit.slice(0, 7)}.`);
    if (changedFiles.some((file) => file.startsWith("scripts/")))
      console.log("[update] This one also changed npm start itself. That part starts working after the next restart.");
    return { server, brokenApps };
  } catch (error) {
    if (server && isStopping()) return { server, brokenApps: brokenBefore }; // Ctrl+C, and not a broken version
    console.log(`[update] The new version didn't work: ${(error as Error).message}. Going back to the old one.`);
    await server?.stop();
    await updater.undo(commit);
    await restartChangedApps(changedFiles);
    server = startServer();
    await updater.cleanUp();
    return { server, brokenApps: brokenBefore };
  }
}
