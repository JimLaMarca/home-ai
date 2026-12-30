import { existsSync } from "node:fs";
import { chmod, copyFile, mkdir, rename, rm, rmdir } from "node:fs/promises";
import path from "node:path";
import { ARCHIVE_DATA, ARCHIVE_SETTINGS, openLockedArchive } from "./archive.ts";

type RestoreTarget = { dataFolder: string; settingsFile: string };

/**
 * Puts a backup back. home-ai and its apps have to be off. What was there is moved aside, in case this was a mistake.
 *
 * @returns the folder with what was there before, or null if there was nothing
 * @throws if the backup doesn't open. Then nothing has changed.
 */
export async function restoreBackup(
  lockedArchive: string,
  key: string,
  { dataFolder, settingsFile }: RestoreTarget,
  now = new Date(),
): Promise<string | null> {
  // Next to the data, so everything can be moved instead of copied.
  const asideFolder = path.join(
    path.dirname(dataFolder),
    "before-restore",
    now.toISOString().replaceAll(":", "-").slice(0, 19),
  );
  const opened = path.join(asideFolder, "opened");
  await mkdir(asideFolder, { recursive: true, mode: 0o700 });
  try {
    await openLockedArchive(lockedArchive, key, opened);
  } catch (error) {
    await removeAsideFolder(asideFolder);
    throw error;
  }

  const hadSomething = existsSync(dataFolder) || existsSync(settingsFile);
  if (existsSync(dataFolder)) await rename(dataFolder, path.join(asideFolder, ARCHIVE_DATA));
  await rename(path.join(opened, ARCHIVE_DATA), dataFolder);
  const openedSettings = path.join(opened, ARCHIVE_SETTINGS);
  if (existsSync(openedSettings)) {
    if (existsSync(settingsFile)) await copyFile(settingsFile, path.join(asideFolder, ARCHIVE_SETTINGS));
    await copyFile(openedSettings, settingsFile);
    await chmod(settingsFile, 0o600);
  }
  await rm(opened, { recursive: true, force: true });
  await rm(`${opened}.tar.gz`, { force: true });
  if (hadSomething) return asideFolder;
  await removeAsideFolder(asideFolder);
  return null;
}

/**
 * Removes the folder of this restore, and the one it's in if there's nothing from an earlier one.
 */
async function removeAsideFolder(asideFolder: string): Promise<void> {
  await rm(asideFolder, { recursive: true, force: true });
  await rmdir(path.dirname(asideFolder)).catch(() => {});
}
