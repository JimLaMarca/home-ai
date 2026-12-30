import { copyFile, mkdir, open, readdir, rename, rm, stat, utimes } from "node:fs/promises";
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
   * The names of the backups in here, oldest first. A folder that isn't there has none.
   */
  async list(): Promise<string[]> {
    if (!(await exists(this.folder))) return [];
    return (await readdir(this.folder)).filter((name) => BACKUP_NAME.test(name)).sort();
  }

  async has(name: string): Promise<boolean> {
    return exists(this.#getFile(name));
  }

  async getSavedAt(name: string): Promise<Date> {
    return (await stat(this.#getFile(name))).mtime;
  }

  /**
   * Saves a backup, checks it arrived whole, and removes the ones that are too old.
   *
   * @param name from getBackupName. A second one for the same day replaces the first.
   * @param savedAt when it was first saved, if that was somewhere else
   */
  async save(lockedArchive: string, name: string, savedAt = new Date()): Promise<void> {
    const file = this.#getFile(name);
    const unfinishedFile = `${file}.unfinished`;
    try {
      await copyFile(lockedArchive, unfinishedFile);
      await flushToDisk(unfinishedFile);
      if ((await hashFile(unfinishedFile)) !== (await hashFile(lockedArchive)))
        throw new BackupProblem("The copy came out different. The drive may be failing.");
      await utimes(unfinishedFile, savedAt, savedAt);
      await rename(unfinishedFile, file);
    } finally {
      await rm(unfinishedFile, { force: true });
    }
    for (const oldName of pickOldBackups(await this.list())) await rm(this.#getFile(oldName));
  }

  /**
   * Moves a backup in from another folder. It's only removed there once it's safely here.
   *
   * @throws if it doesn't arrive whole. Then it stays where it was.
   */
  async moveIn(name: string, from: BackupFolder): Promise<void> {
    const savedAt = await from.getSavedAt(name);
    const isHereAlready = (await this.has(name)) && (await this.getSavedAt(name)) >= savedAt;
    if (!isHereAlready) await this.save(from.#getFile(name), name, savedAt);
    await rm(from.#getFile(name));
  }

  #getFile(name: string): string {
    return path.join(this.folder, name);
  }
}

/**
 * @param night the day it's for, like "2027-01-31"
 */
export function getBackupName(night: string): string {
  return `home-ai-${night}.backup`;
}

/**
 * Picks what to remove: everything but the newest 14 and the first one of each of the last 12 months.
 *
 * @param names oldest first
 */
export function pickOldBackups(names: string[]): string[] {
  const getMonth = (name: string) => name.slice(0, getBackupName("2027-01").length - ".backup".length);
  const firstOfMonth = new Map<string, string>();
  for (const name of names) if (!firstOfMonth.has(getMonth(name))) firstOfMonth.set(getMonth(name), name);
  const kept = new Set([...names.slice(-KEEP_NIGHTS), ...[...firstOfMonth.values()].slice(-KEEP_MONTHS)]);
  return names.filter((name) => !kept.has(name));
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
