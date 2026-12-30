import path from "node:path";
import { pathToFileURL } from "node:url";
import { config, projectRoot } from "../config.ts";
import type { AppEntry } from "../http/app-entry.ts";
import type { BackupStatus } from "../http/protocol.ts";

/**
 * What the backup program gets to know about home-ai. Its src/app-to-back-up.ts explains each part.
 */
type AppToBackUp = {
  id: string;
  name: string;
  dataFolder: string;
  settingsFile: string;
  port: number;
  containers: object[];
  ignoredRows: Record<string, Record<string, string>>;
  ignoredFiles: string[];
};
type Backups = { getStatus: () => Promise<BackupStatus[]>; stop: () => void };
type BackupProgram = { backUpApp: (app: AppToBackUp) => Backups };

/**
 * Has the backup program back up home-ai every night, and starts it if it isn't running. It's a separate program, since
 * it does this for other apps too (see "Backups" in the README).
 *
 * @param programFolder where that program is, or "" for no backups
 */
export async function startBackups(apps: AppEntry[], programFolder = config.backupProgramFolder): Promise<Backups> {
  if (!programFolder) return { getStatus: async () => [], stop: () => {} };
  try {
    const client = pathToFileURL(path.join(programFolder, "src", "client.ts")).href;
    const { backUpApp } = (await import(client)) as BackupProgram;
    return backUpApp(describeHomeAi(apps));
  } catch (error) {
    console.error(`[backup] ${String(error)}`);
    const problem = "The backup program isn't where HOME_AI_BACKUPS says.";
    return {
      getStatus: async () => [{ name: "the drive", savedAt: null, isUnchanged: false, problem }],
      stop: () => {},
    };
  }
}

export function describeHomeAi(apps: AppEntry[]): AppToBackUp {
  return {
    id: "home-ai",
    name: "home-ai",
    dataFolder: path.resolve(config.dataDir),
    settingsFile: path.join(projectRoot, ".env"),
    port: config.webPort,
    containers: apps.flatMap((entry) => {
      const container = entry.kind === "external" ? entry.app.container : undefined;
      return container ? [{ appName: entry.name, containerName: container.name, ...container.data }] : [];
    }),
    // Signing in is no reason for a new backup, and `npm start` writes the tunnel's settings again every time.
    ignoredRows: { "auth.db": { session: "1" } },
    ignoredFiles: ["tunnel.json"],
  };
}
