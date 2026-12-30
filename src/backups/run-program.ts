import { execFile } from "node:child_process";
import { promisify } from "node:util";

const runFile = promisify(execFile);
const TIMEOUT_MS = 10 * 60_000;

/**
 * Runs a program and waits for it.
 *
 * @returns what it printed
 * @throws if it fails, or takes far too long
 */
export async function runProgram(program: string, args: string[], timeoutMs = TIMEOUT_MS): Promise<string> {
  // Otherwise the Mac's tar adds a second file next to each one, for things like Finder labels.
  const env = { ...process.env, COPYFILE_DISABLE: "1" };
  return (await runFile(program, args, { timeout: timeoutMs, env })).stdout;
}
