import { spawn } from "node:child_process";
import { text } from "node:stream/consumers";

const GIT_TIMEOUT_MS = 60_000;

/**
 * Runs a git command. It runs apart from the terminal, so Ctrl+C can't cut it off halfway.
 *
 * @returns what it printed
 * @throws if it fails, or takes too long
 */
export async function runGit(folder: string, ...args: string[]): Promise<string> {
  const git = spawn("git", args, {
    cwd: folder,
    detached: true,
    timeout: GIT_TIMEOUT_MS,
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" }, // fail, and never wait for a password
  });
  const exited = new Promise<number | null>((resolve, reject) => {
    git.on("error", reject);
    git.on("close", resolve);
  });
  const [output, problem, exitCode] = await Promise.all([text(git.stdout), text(git.stderr), exited]);
  if (exitCode !== 0) throw new Error(`git ${args[0]} failed: ${problem.trim() || "it took too long"}`);
  return output.trim();
}
