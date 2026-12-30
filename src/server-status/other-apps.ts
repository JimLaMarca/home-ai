import net from "node:net";
import path from "node:path";
import type { ServiceStatus } from "../http/protocol.ts";

const REPLY_TIMEOUT_MS = 3000;

/**
 * A program on this computer that isn't part of home-ai. Admins see if it's running, and what's in its log.
 */
export type OtherApp = { name: string; logFile: string; isRunning: () => Promise<boolean> };

/**
 * Reads the list of other apps from the settings, like "My App | 4000 | /Users/me/my-app/app.log; Second App | …".
 *
 * @throws if an app is missing its name, port or log file
 */
export function parseOtherApps(setting: string): OtherApp[] {
  const descriptions = setting.split(";").filter((description) => description.trim());
  return descriptions.map((description) => {
    const [name = "", portText = "", logFile = ""] = description.split("|").map((part) => part.trim());
    const port = Number(portText);
    if (!name || !Number.isInteger(port) || port < 1 || port > 65_535 || !path.isAbsolute(logFile))
      throw new Error('HOME_AI_OTHER_APPS has to look like "My App | 4000 | /Users/me/my-app/app.log".');
    return { name, logFile, isRunning: () => canConnect({ host: "127.0.0.1", port }) };
  });
}

/**
 * The program that makes the backups (see src/backups/). It listens on a file instead of a port.
 *
 * @param programFolder where it is, or "" when backups are off
 */
export function listBackupProgram(programFolder: string): OtherApp[] {
  if (!programFolder) return [];
  const dataFolder = path.join(programFolder, "data");
  const isRunning = () => canConnect({ path: path.join(dataFolder, "backups.sock") });
  return [{ name: "Backup program", logFile: path.join(dataFolder, "backups.log"), isRunning }];
}

/**
 * home-ai itself, for its log. It's always running when someone can see this.
 */
export function describeHomeServer(logFile: string): OtherApp {
  return { name: "home-ai", logFile, isRunning: async () => true };
}

export async function readOtherApp({ name, isRunning }: OtherApp): Promise<ServiceStatus> {
  return { name, running: await isRunning(), memoryBytes: null, hasLog: true };
}

function canConnect(address: net.NetConnectOpts): Promise<boolean> {
  return new Promise((resolve) => {
    const connection = net.connect({ ...address, timeout: REPLY_TIMEOUT_MS });
    const finish = (isRunning: boolean) => {
      connection.destroy();
      resolve(isRunning);
    };
    connection.on("connect", () => finish(true));
    connection.on("timeout", () => finish(false));
    connection.on("error", () => finish(false));
  });
}
