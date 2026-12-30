import path from "node:path";
import { config, projectRoot } from "../config.ts";
import type { AppEntry } from "../http/app-entry.ts";
import { listContainerData } from "./container-data.ts";
import { NightlyBackups } from "./nightly-backups.ts";

/**
 * The .env file. It has the settings and the secrets the apps share.
 */
export const settingsFile = path.join(projectRoot, ".env");

/**
 * Gets the nightly backups ready, with the folders from the settings.
 */
export function openNightlyBackups(apps: AppEntry[]): NightlyBackups {
  const places = [
    { name: "the drive", folder: config.driveBackupFolder },
    { name: "the cloud folder", folder: config.cloudBackupFolder },
  ].filter(({ folder }) => folder);
  const dataFolder = path.resolve(config.dataDir);
  return new NightlyBackups({ sources: { dataFolder, settingsFile, containers: listContainerData(apps) }, places });
}
