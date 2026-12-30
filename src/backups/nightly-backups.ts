import { mkdtemp, readdir, rm, stat } from "node:fs/promises";
import path from "node:path";
import type { BackupStatus } from "../http/protocol.ts";
import { buildLockedArchive, type BackupSources } from "./archive.ts";
import { BackupFolder } from "./backup-folder.ts";
import { BackupProblem, describeBackupProblem } from "./backup-problem.ts";
import { WORK_FOLDER_START } from "./copy-data.ts";
import { createKey, getKeyFile, readKey } from "./key.ts";

const CHECK_EVERY_MS = 10 * 60_000;
const BACKUP_HOUR = 3;
const WORK_FOLDER_MAX_AGE_MS = 60 * 60_000;

/**
 * @property name how it's called on the home page, like "the drive"
 */
type PlaceSettings = { name: string; folder: string };
type Place = { files: BackupFolder; status: BackupStatus };

export type NightlyBackupsOptions = {
  sources: BackupSources;
  places: PlaceSettings[];
  now?: () => Date;
};

/**
 * Backs up everything home-ai knows, every night at 3, to every place in the settings. If the Mac was off or a drive
 * wasn't plugged in, that happens as soon as it can.
 */
export class NightlyBackups {
  #sources: BackupSources;
  #places: Place[];
  #now: () => Date;
  #timer: NodeJS.Timeout | null = null;
  #running: Promise<void> | null = null;

  constructor({ sources, places, now = () => new Date() }: NightlyBackupsOptions) {
    this.#sources = sources;
    this.#now = now;
    this.#places = places.map(({ name, folder }) => ({
      files: new BackupFolder(folder),
      status: { name, savedAt: null, problem: null },
    }));
  }

  /**
   * How each place is doing. Empty when backups are off.
   */
  getStatus(): BackupStatus[] {
    return this.#places.map(({ status }) => status);
  }

  start(): void {
    if (this.#places.length === 0 || this.#timer) return;
    void this.check();
    this.#timer = setInterval(() => void this.check(), CHECK_EVERY_MS);
  }

  stop(): void {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
  }

  /**
   * Makes the backup if it's time for it. Never throws: a problem goes in the status, and it tries again next time.
   *
   * @param isForced true makes one now, even if tonight's is already there
   */
  check(isForced = false): Promise<void> {
    this.#running ??= this.#backUp(isForced).finally(() => {
      this.#running = null;
    });
    return this.#running;
  }

  async #backUp(isForced: boolean): Promise<void> {
    const night = getNight(this.#now());
    const waiting: Place[] = [];
    for (const place of this.#places) {
      try {
        await place.files.open();
        if (isForced || !(await place.files.has(night))) waiting.push(place);
        else await reportSuccess(place);
      } catch (error) {
        reportProblem(place, error);
      }
    }
    if (waiting.length === 0) return;

    let workFolder: string | null = null;
    try {
      const key = await this.#getKey();
      workFolder = await this.#makeWorkFolder();
      const lockedArchive = await buildLockedArchive(this.#sources, key, workFolder);
      for (const place of waiting) {
        try {
          await place.files.save(lockedArchive, night);
          await reportSuccess(place);
          console.log(`[backup] saved one in ${place.files.folder}`);
        } catch (error) {
          reportProblem(place, error); // the other places still get theirs
        }
      }
    } catch (error) {
      for (const place of waiting) reportProblem(place, error);
    } finally {
      if (workFolder) await rm(workFolder, { recursive: true, force: true });
    }
  }

  /**
   * The key, which gets made the first time. If it's gone while there are backups, a new one would quietly leave you
   * with a saved key that doesn't open the newer ones.
   */
  async #getKey(): Promise<string> {
    const { dataFolder } = this.#sources;
    const key = readKey(dataFolder);
    if (key) return key;
    for (const { files } of this.#places) {
      if ((await files.list().catch(() => [])).length > 0)
        throw new BackupProblem("The key for the backups is gone. Put it back in data/backup.key.");
    }
    const newKey = createKey(dataFolder);
    console.log(`[backup] made the key that opens the backups: ${getKeyFile(dataFolder)}`);
    console.log("  Save it in your password manager. Without it, nobody can open them.");
    return newKey;
  }

  /**
   * Makes a private folder for the unlocked copies. It's in the data folder, since that's just as private. One that's
   * left from a backup that got cut off is removed.
   */
  async #makeWorkFolder(): Promise<string> {
    const { dataFolder } = this.#sources;
    for (const name of await readdir(dataFolder)) {
      if (!name.startsWith(WORK_FOLDER_START)) continue;
      const leftover = path.join(dataFolder, name);
      const age = Date.now() - (await stat(leftover)).mtimeMs;
      if (age > WORK_FOLDER_MAX_AGE_MS) await rm(leftover, { recursive: true, force: true });
    }
    return mkdtemp(path.join(dataFolder, WORK_FOLDER_START));
  }
}

async function reportSuccess(place: Place): Promise<void> {
  const newest = (await place.files.list()).at(-1);
  const savedAt = newest ? (await stat(newest)).mtime.toISOString() : null;
  place.status = { ...place.status, savedAt, problem: null };
}

/**
 * Keeps what's wrong with a place, and prints it the first time.
 */
function reportProblem(place: Place, error: unknown): void {
  const problem = describeBackupProblem(error);
  if (place.status.problem !== problem)
    console.error(`[backup] ${place.status.name}: ${error instanceof BackupProblem ? problem : String(error)}`);
  place.status = { ...place.status, problem };
}

/**
 * Which night's backup it's time for, like "2027-01-31". Before 3, that's still the one of the day before.
 */
export function getNight(moment: Date): string {
  const night = new Date(moment);
  if (night.getHours() < BACKUP_HOUR) night.setDate(night.getDate() - 1);
  const twoDigits = (value: number) => String(value).padStart(2, "0");
  return `${night.getFullYear()}-${twoDigits(night.getMonth() + 1)}-${twoDigits(night.getDate())}`;
}
