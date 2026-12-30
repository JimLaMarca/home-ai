import { existsSync } from "node:fs";
import { copyFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { type ContainerData, copyContainerData } from "./container-data.ts";
import { checkDatabases, copyOwnData } from "./copy-data.ts";
import { STATE_FILE } from "./fingerprint.ts";
import { hashFile, lockFile, unlockFile } from "./lock-file.ts";
import { runProgram } from "./run-program.ts";

/**
 * Where everything is, inside a backup.
 */
export const ARCHIVE_DATA = "data";
export const ARCHIVE_SETTINGS = "settings.env";

export type BackupSources = {
  dataFolder: string;
  /**
   * the .env file
   */
  settingsFile: string;
  containers: ContainerData[];
};

/**
 * Puts all of home-ai's data and its settings in one locked file, and opens it again to be sure that works.
 *
 * @param workFolder an empty folder for the unlocked copies. Whoever made it removes it.
 * @returns the locked file, in that folder
 * @throws if anything can't be copied, since half a backup looks just like a whole one
 */
export async function buildLockedArchive(sources: BackupSources, key: string, workFolder: string): Promise<string> {
  const { dataFolder, settingsFile, containers } = sources;
  const contents = path.join(workFolder, "contents");
  const dataCopy = path.join(contents, ARCHIVE_DATA);

  // Only what's in the data folder gets a copy, so an app that never ran here has nothing to back up.
  const containerFolders = containers.filter(({ folder }) => existsSync(folder));
  await copyOwnData(dataFolder, dataCopy, [
    path.join(dataFolder, STATE_FILE),
    ...containerFolders.map(({ folder }) => folder),
  ]);
  for (const container of containerFolders) {
    const target = path.join(dataCopy, path.relative(dataFolder, container.folder));
    await mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
    await copyContainerData(container, target);
  }
  await checkDatabases(dataCopy);
  if (existsSync(settingsFile)) await copyFile(settingsFile, path.join(contents, ARCHIVE_SETTINGS));

  const archive = path.join(workFolder, "home-ai.tar.gz");
  const lockedArchive = path.join(workFolder, "home-ai.backup");
  const openedArchive = path.join(workFolder, "opened.tar.gz");
  await runProgram("tar", ["-czf", archive, "-C", contents, "."]);
  await lockFile(archive, lockedArchive, key);
  await unlockFile(lockedArchive, openedArchive, key);
  if ((await hashFile(openedArchive)) !== (await hashFile(archive)))
    throw new Error("the new backup doesn't open right");
  return lockedArchive;
}

/**
 * Opens a backup into a folder.
 *
 * @throws if the key doesn't open it, or what's in it is damaged
 */
export async function openLockedArchive(lockedArchive: string, key: string, folder: string): Promise<void> {
  await mkdir(folder, { recursive: true, mode: 0o700 });
  const archive = `${folder}.tar.gz`;
  await unlockFile(lockedArchive, archive, key);
  await runProgram("tar", ["-xzf", archive, "-C", folder]);
  if (!existsSync(path.join(folder, ARCHIVE_DATA, "auth.db"))) throw new Error("That backup has no accounts in it.");
  await checkDatabases(path.join(folder, ARCHIVE_DATA));
}
