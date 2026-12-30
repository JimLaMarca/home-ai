import { constants } from "node:fs";
import { copyFile, mkdir, open, readdir } from "node:fs/promises";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const DATABASE_START = "SQLite format 3\0";
/**
 * What SQLite keeps next to a database while it's in use.
 */
const DATABASE_LEFTOVERS = /-(wal|shm|journal)$/;
/**
 * How the names of the folders start that hold unlocked copies while a backup is being made.
 */
export const WORK_FOLDER_START = ".backup-work-";

/**
 * Whether a file is a SQLite database, whatever its name is.
 */
export async function isDatabase(file: string): Promise<boolean> {
  const handle = await open(file);
  try {
    const start = Buffer.alloc(DATABASE_START.length);
    await handle.read(start, 0, start.length, 0);
    return start.toString("latin1") === DATABASE_START;
  } finally {
    await handle.close();
  }
}

/**
 * Copies a folder that home-ai itself is using. SQLite writes the copies of the databases, since copying the files
 * could catch one halfway through a change.
 *
 * Never use it on the folder of an app in a container. The container can't see the locks this Mac takes on a database,
 * so both could write at once and break it.
 *
 * @param skip full paths to leave out
 */
export async function copyOwnData(source: string, target: string, skip: string[] = []): Promise<void> {
  await copyFolder(source, target, async (file, copy, isFolder) => {
    if (skip.includes(file) || path.basename(file).startsWith(WORK_FOLDER_START)) return false;
    if (isFolder) return true;
    if (file.endsWith(".tmp")) return false; // half of a file that's being saved
    const mainFile = file.replace(DATABASE_LEFTOVERS, "");
    if (mainFile !== file && (await isDatabase(mainFile).catch(() => false))) return false;
    if (!(await isDatabase(file))) return true;
    copyDatabase(file, copy);
    return false;
  });
}

/**
 * Copies a folder as it is. For the data of an app that's off.
 */
export async function copyUnusedData(source: string, target: string): Promise<void> {
  await copyFolder(source, target, async () => true);
}

/**
 * Checks every database in a copied folder, and puts changes in it that were still in a file next to it.
 *
 * @throws if one is damaged
 */
export async function checkDatabases(folder: string): Promise<void> {
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    const file = path.join(folder, entry.name);
    if (entry.isDirectory()) await checkDatabases(file);
    else if (entry.isFile() && !DATABASE_LEFTOVERS.test(file) && (await isDatabase(file))) checkDatabase(file);
  }
}

function copyDatabase(file: string, copy: string): void {
  const database = new DatabaseSync(file, { timeout: 5000 });
  try {
    database.prepare("VACUUM INTO ?").run(copy);
  } finally {
    database.close();
  }
}

function checkDatabase(file: string): void {
  const database = new DatabaseSync(file);
  try {
    const verdict = database.prepare("PRAGMA integrity_check").get() as { integrity_check: string };
    if (verdict.integrity_check !== "ok") throw new Error(`${file} is damaged: ${verdict.integrity_check}`);
  } finally {
    database.close();
  }
}

/**
 * Copies the files and folders in a folder. Links are left out, since they could point anywhere.
 *
 * @param shouldCopy says no to what should be left out, or was copied some other way
 */
async function copyFolder(
  source: string,
  target: string,
  shouldCopy: (file: string, copy: string, isFolder: boolean) => Promise<boolean>,
): Promise<void> {
  await mkdir(target, { recursive: true, mode: 0o700 });
  for (const entry of await readdir(source, { withFileTypes: true })) {
    const file = path.join(source, entry.name);
    const copy = path.join(target, entry.name);
    try {
      if (!entry.isDirectory() && !entry.isFile()) continue;
      if (!(await shouldCopy(file, copy, entry.isDirectory()))) continue;
      if (entry.isDirectory()) await copyFolder(file, copy, shouldCopy);
      else await copyFile(file, copy, constants.COPYFILE_FICLONE);
    } catch (error) {
      // Something else just removed it, like an invite that was used.
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
}
