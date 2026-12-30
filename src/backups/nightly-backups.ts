import { mkdtemp, readdir, rm, stat } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { JsonFile } from "../files/json-file.ts";
import type { BackupStatus } from "../http/protocol.ts";
import { buildLockedArchive, type BackupSources } from "./archive.ts";
import { BackupFolder, getBackupName } from "./backup-folder.ts";
import { BackupProblem, describeBackupProblem } from "./backup-problem.ts";
import { WORK_FOLDER_START } from "./copy-data.ts";
import { getFingerprint, STATE_FILE } from "./fingerprint.ts";
import { createKey, getKeyFile, readKey } from "./key.ts";

const CHECK_EVERY_MS = 10 * 60_000;
const BACKUP_HOUR = 3;
const WORK_FOLDER_MAX_AGE_MS = 60 * 60_000;

/**
 * What it remembers about the last backup.
 */
const stateSchema = z
  .object({
    night: z.string(), // the last one it was done with, also when nothing had changed
    backup: z.string(), // the name of the newest backup
    fingerprint: z.string(), // of what's in it
  })
  .nullable();
type BackupState = z.infer<typeof stateSchema>;

/**
 * @property name how it's called on the home page, like "the drive"
 */
type PlaceSettings = { name: string; folder: string };
type Place = { files: BackupFolder; status: BackupStatus };

export type NightlyBackupsOptions = {
  sources: BackupSources;
  /**
   * The first is where backups belong. The next one is only used while that one can't be.
   */
  places: PlaceSettings[];
  now?: () => Date;
};

/**
 * Something is wrong on this computer, so another place won't help. The cause says what.
 */
class SourceError extends Error {}

/**
 * Backs up everything home-ai knows, every night at 3, if anything changed. If the Mac was off, that happens as soon as
 * it's back. Backups that had to go somewhere else for a while are moved to where they belong once that's possible.
 */
export class NightlyBackups {
  #sources: BackupSources;
  #places: Place[];
  #now: () => Date;
  #stateFile: JsonFile<BackupState>;
  #timer: NodeJS.Timeout | null = null;
  #running: Promise<void> | null = null;

  constructor({ sources, places, now = () => new Date() }: NightlyBackupsOptions) {
    this.#sources = sources;
    this.#now = now;
    this.#stateFile = new JsonFile(path.join(sources.dataFolder, STATE_FILE), stateSchema, null);
    this.#places = places.map(({ name, folder }) => ({
      files: new BackupFolder(folder),
      status: { name, savedAt: null, isUnchanged: false, problem: null },
    }));
  }

  /**
   * How it's going. The second place is only in it when it has backups or a problem, since it's fine for it to be empty.
   * There's nothing in it when backups are off.
   */
  getStatus(): BackupStatus[] {
    return this.#places
      .map(({ status }) => status)
      .filter(({ savedAt, problem }, index) => index === 0 || savedAt || problem);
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
   * Does what there is to do now, which is usually nothing. Never throws: a problem goes in the status, and it tries
   * again next time.
   *
   * @param isForced true makes a backup now, even if nothing changed
   */
  check(isForced = false): Promise<void> {
    this.#running ??= this.#backUp(isForced).finally(() => {
      this.#running = null;
    });
    return this.#running;
  }

  async #backUp(isForced: boolean): Promise<void> {
    for (const [index, place] of this.#places.entries()) {
      try {
        await place.files.open();
        const isMoved = index > 0 || (await this.#moveBackupsTo(place));
        await this.#backUpTo(place, isForced);
        await this.#updateStatuses();
        if (isMoved) place.status = { ...place.status, problem: null };
        else
          reportProblem(place, new BackupProblem("Some older ones couldn't be moved to it, and are where they were."));
        return;
      } catch (error) {
        const nextPlace = error instanceof SourceError ? undefined : this.#places[index + 1];
        reportProblem(place, error, nextPlace?.status.name);
        if (!nextPlace) return;
      }
    }
  }

  /**
   * Moves the backups that went to another place over to where they belong.
   *
   * @returns false if some couldn't be moved. They stay where they are.
   */
  async #moveBackupsTo(target: Place): Promise<boolean> {
    let isMoved = true;
    for (const place of this.#places) {
      if (place === target) continue;
      try {
        for (const name of await place.files.list()) {
          await target.files.moveIn(name, place.files);
          console.log(`[backup] ${name} is on ${target.status.name} now, so it was removed from ${place.status.name}`);
        }
        place.status = { ...place.status, problem: null };
      } catch (error) {
        isMoved = false;
        console.error(`[backup] couldn't move a backup from ${place.status.name}: ${String(error)}`);
      }
    }
    return isMoved;
  }

  /**
   * Makes tonight's backup, unless that's done or nothing changed since the last one.
   */
  async #backUpTo(place: Place, isForced: boolean): Promise<void> {
    const night = getNight(this.#now());
    const state = this.#readState();
    if (!isForced && state?.night === night) return;

    const key = await blameSource(this.#getKey());
    // From before the copying starts, so a change halfway counts as new next time.
    const fingerprint = await blameSource(getFingerprint(this.#sources));
    if (!isForced && state?.fingerprint === fingerprint && (await place.files.has(state.backup))) {
      console.log(`[backup] nothing changed since ${state.backup}, so there's no new one`);
      this.#stateFile.save({ ...state, night });
      return;
    }

    const name = getBackupName(night);
    const workFolder = await blameSource(this.#makeWorkFolder());
    try {
      const lockedArchive = await blameSource(buildLockedArchive(this.#sources, key, workFolder));
      await place.files.save(lockedArchive, name);
    } finally {
      await rm(workFolder, { recursive: true, force: true });
    }
    this.#stateFile.save({ night, backup: name, fingerprint });
    console.log(`[backup] saved ${name} to ${place.status.name}`);
  }

  /**
   * Without a good file, it makes a new backup, which is always safe.
   */
  #readState(): BackupState {
    try {
      return this.#stateFile.read();
    } catch {
      return null;
    }
  }

  async #updateStatuses(): Promise<void> {
    const state = this.#readState();
    for (const place of this.#places) {
      const newest = (await place.files.list().catch(() => [])).at(-1);
      place.status = {
        ...place.status,
        savedAt: newest ? (await place.files.getSavedAt(newest)).toISOString() : null,
        isUnchanged: state !== null && newest === state.backup && newest !== getBackupName(state.night),
      };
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

/**
 * Marks what goes wrong in a step as a problem on this computer, not with the place the backup goes to.
 */
async function blameSource<Result>(step: Promise<Result>): Promise<Result> {
  try {
    return await step;
  } catch (error) {
    throw new SourceError("couldn't make the backup", { cause: error });
  }
}

/**
 * Keeps what's wrong with a place, and prints it when it's new.
 *
 * @param nextPlace where the backups go in the meantime, if there's another place
 */
function reportProblem(place: Place, thrown: unknown, nextPlace?: string): void {
  const error = thrown instanceof SourceError ? thrown.cause : thrown;
  const instead = nextPlace ? ` Until it works again, backups go to ${nextPlace}.` : "";
  const problem = `${describeBackupProblem(error)}${instead}`;
  if (place.status.problem !== problem) {
    const details = error instanceof BackupProblem ? "" : ` (${String(error)})`;
    console.error(`[backup] ${place.status.name}: ${problem}${details}`);
  }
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
