import { readdir, unlink } from "node:fs/promises";
import path from "node:path";
import { describeError } from "./logger.ts";

const DAY_MS = 24 * 60 * 60_000;
const CHECK_EVERY_MS = 60 * 60_000;

/**
 * The names Logger gives its files, like 2026-12-20T07-00-33-031Z-e896e094.jsonl. Nothing else
 * ever gets deleted, even if the logs folder is pointed at a folder with other files in it.
 */
const LOG_FILE_PATTERN = /^(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z-[0-9a-f]{8}\.jsonl$/;

/**
 * Reads when a run started from its log's file name.
 *
 * @returns the time in milliseconds, or null if the file isn't one of our logs
 */
function getRunStartTime(fileName: string): number | null {
  const match = LOG_FILE_PATTERN.exec(fileName);
  if (!match) return null;
  const [, date, hours, minutes, seconds, milliseconds] = match;
  const startTime = Date.parse(`${date}T${hours}:${minutes}:${seconds}.${milliseconds}Z`);
  return Number.isNaN(startTime) ? null : startTime;
}

/**
 * Deletes the logs of runs that started more than `keepDays` days ago, for good. The Changes tab
 * reads from the logs, so old changes go with them.
 *
 * @param now the current time in milliseconds (tests pass their own)
 * @returns how many logs were deleted
 */
export async function deleteOldLogs(logDir: string, keepDays: number, now = Date.now()): Promise<number> {
  let fileNames: string[];
  try {
    fileNames = await readdir(logDir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return 0; // no logs folder yet
    throw error;
  }

  const oldestToKeep = now - keepDays * DAY_MS;
  let deletedCount = 0;
  for (const fileName of fileNames) {
    const startTime = getRunStartTime(fileName);
    if (startTime === null || startTime >= oldestToKeep) continue;
    try {
      await unlink(path.join(logDir, fileName));
      deletedCount++;
    } catch (error) {
      // Someone may have just deleted it in the Logs tab, which is fine
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  return deletedCount;
}

/**
 * Cleans up old logs now, then checks again every hour while the app is running. A failed
 * cleanup is only printed, since it's no reason to stop the app.
 */
export function startLogCleanup(logDir: string, keepDays: number): void {
  const cleanUp = async () => {
    try {
      const deletedCount = await deleteOldLogs(logDir, keepDays);
      if (deletedCount > 0) console.log(`[logs] deleted ${deletedCount} older than ${keepDays} days`);
    } catch (error) {
      console.error(`[logs] couldn't delete old logs: ${describeError(error)}`);
    }
  };
  void cleanUp();
  setInterval(cleanUp, CHECK_EVERY_MS).unref(); // don't keep the process alive just for this timer
}
