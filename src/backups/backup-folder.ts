import { copyFile, mkdir, open, readdir, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { BackupProblem } from "./backup-problem.ts";
import { hashFile } from "./lock-file.ts";

const KEEP_NIGHTS = 14;
const KEEP_MONTHS = 12;
const BACKUP_NAME = /^home-ai-\d{4}-\d{2}-\d{2}\.backup$/;

/**
 * A folder backups go to, on a drive or in one that syncs somewhere else, like iCloud Drive.
 */
export class BackupFolder {
  readonly folder: string;

  constructor(folder: string) {
    this.folder = folder;
  }

  /**
   * Makes sure backups can go here.
   *
   * @throws {BackupProblem} if the drive isn't plugged in, or iCloud Drive is off
   */
  async open(): Promise<void> {
    if (!(await isPluggedIn(this.folder))) throw new BackupProblem("The drive isn't plugged in.");
    // Never make the folder above it. That would hide that something is missing.
    if (!(await exists(path.dirname(this.folder))))
      throw new BackupProblem("The folder it goes in isn't there. If it's in iCloud Drive, is that on?");
    await mkdir(this.folder, { recursive: true, mode: 0o700 });
  }

  /**
   * Every backup in here, oldest first.
   */
  async list(): Promise<string[]> {
    const names = await readdir(this.folder);
    return names
      .filter((name) => BACKUP_NAME.test(name))
      .sort()
      .map((name) => path.join(this.folder, name));
  }

  async has(night: string): Promise<boolean> {
    return exists(this.#getFile(night));
  }

  /**
   * Saves a backup, checks it arrived whole, and removes the ones that are too old.
   *
   * @param night the day it's for, like "2027-01-31". A second one for the same day replaces the first.
   */
  async save(lockedArchive: string, night: string): Promise<void> {
    const file = this.#getFile(night);
    const unfinishedFile = `${file}.unfinished`;
    try {
      await copyFile(lockedArchive, unfinishedFile);
      await flushToDisk(unfinishedFile);
      if ((await hashFile(unfinishedFile)) !== (await hashFile(lockedArchive)))
        throw new BackupProblem("The copy came out different. The drive may be failing.");
      await rename(unfinishedFile, file);
    } finally {
      await rm(unfinishedFile, { force: true });
    }
    for (const oldFile of pickOldBackups(await this.list())) await rm(oldFile);
  }

  #getFile(night: string): string {
    return path.join(this.folder, `home-ai-${night}.backup`);
  }
}

/**
 * Picks what to remove: everything but the newest 14 and the first one of each of the last 12 months.
 *
 * @param files oldest first
 */
export function pickOldBackups(files: string[]): string[] {
  const getMonth = (file: string) => path.basename(file).slice(0, "home-ai-2027-01".length);
  const firstOfMonth = new Map<string, string>();
  for (const file of files) if (!firstOfMonth.has(getMonth(file))) firstOfMonth.set(getMonth(file), file);
  const kept = new Set([...files.slice(-KEEP_NIGHTS), ...[...firstOfMonth.values()].slice(-KEEP_MONTHS)]);
  return files.filter((file) => !kept.has(file));
}

/**
 * Waits until a file is really on the disk, since someone may pull the drive out.
 */
async function flushToDisk(file: string): Promise<void> {
  const handle = await open(file, "r+");
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

async function exists(file: string): Promise<boolean> {
  try {
    await stat(file);
    return true;
  } catch (error) {
    if (["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "")) return false;
    throw error;
  }
}

/**
 * Whether a folder's drive is there. When one gets pulled out, macOS can leave an empty folder with its name behind, and
 * backups in there would only be on this Mac.
 */
async function isPluggedIn(folder: string): Promise<boolean> {
  const [, volumes, name] = path.resolve(folder).split(path.sep);
  if (volumes !== "Volumes" || !name) return true;
  const drive = path.join("/Volumes", name);
  return (await exists(drive)) && (await stat(drive)).dev !== (await stat("/Volumes")).dev;
}
