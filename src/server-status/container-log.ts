import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { ServerLog } from "../http/protocol.ts";
import { RequestError } from "../http/request-error.ts";
import { formatLogTime, pickNewestLines } from "./log-text.ts";
import type { ContainerApp } from "./services.ts";

const READ_TIMEOUT_MS = 10_000;
const LINES_TO_READ = 20_000; // nearly all of them are checks if the app is up, so this is about a week
const runFile = promisify(execFile);

/**
 * Puts what a container printed in order. Docker hands over its normal output and its errors apart, with the time in
 * front of every line.
 *
 * @param checkPath see pickNewestLines
 */
export function mergeContainerOutput(output: string, errors: string, checkPath: string): ServerLog {
  const getTime = (line: string) => line.split(" ", 1)[0]!;
  const inOrder = [...output.split("\n"), ...errors.split("\n")].sort((first, second) =>
    getTime(first) < getTime(second) ? -1 : getTime(first) > getTime(second) ? 1 : 0,
  );
  const lines = pickNewestLines(inOrder.join("\n"), checkPath);
  const newestTime = lines.at(-1)?.split(" ", 1)[0];
  return { lines: lines.map(showTimeOnce), changedAt: newestTime ? new Date(newestTime).toISOString() : null };
}

/**
 * Some apps already put the time in their lines. Then Docker's is left out.
 */
function showTimeOnce(line: string): string {
  const [dockerTime = ""] = line.split(" ", 1);
  const text = line.slice(dockerTime.length + 1);
  return /\d{4}-\d{2}-\d{2}/.test(text) ? text : `${formatLogTime(new Date(dockerTime))} ${text}`;
}

/**
 * Asks Docker for the newest lines of an app's log.
 */
export async function readContainerLog({ name, containerName, checkUrl }: ContainerApp): Promise<ServerLog> {
  try {
    const { stdout, stderr } = await runFile(
      "docker",
      ["logs", "--timestamps", "--tail", String(LINES_TO_READ), containerName],
      { timeout: READ_TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024 },
    );
    return mergeContainerOutput(stdout, stderr, new URL(checkUrl).pathname);
  } catch {
    throw new RequestError(`Docker didn't give us the log of ${name}. Is it running?`, 503);
  }
}
