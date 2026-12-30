import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ServerLog } from "../http/protocol.ts";
import { readContainerLog } from "./container-log.ts";
import type { OtherApp } from "./other-apps.ts";
import { readLog } from "./read-log.ts";
import { type ContainerApp, OLLAMA_CHECK_PATH, OLLAMA_NAME } from "./services.ts";

// Where the Mac app keeps it, and Homebrew.
const OLLAMA_LOGS = [
  path.join(os.homedir(), ".ollama", "logs", "server.log"),
  "/opt/homebrew/var/log/ollama.log",
  "/usr/local/var/log/ollama.log",
];

export function findOllamaLog(): string | null {
  return OLLAMA_LOGS.find((logFile) => existsSync(logFile)) ?? null;
}

/**
 * Reads the log of an app on the home page's list. Only names from that list work, so nobody can read other files.
 *
 * @returns null when there's no such app, or it has no log
 */
export async function readAppLog(
  name: string,
  containerApps: ContainerApp[],
  otherApps: OtherApp[],
): Promise<ServerLog | null> {
  const otherApp = otherApps.find((app) => app.name === name);
  if (otherApp) return readLog(otherApp.logFile);
  const containerApp = containerApps.find((app) => app.name === name);
  if (containerApp) return readContainerLog(containerApp);
  const ollamaLog = name === OLLAMA_NAME ? findOllamaLog() : null;
  return ollamaLog ? readLog(ollamaLog, OLLAMA_CHECK_PATH) : null;
}
