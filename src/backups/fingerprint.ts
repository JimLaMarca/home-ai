import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import path from "node:path";
import type { BackupSources } from "./archive.ts";
import { readContainerFingerprint } from "./container-data.ts";
import { WORK_FOLDER_START } from "./copy-data.ts";

export const STATE_FILE = "backup-state.json";

/**
 * Files that change without anything worth a new backup: this one, logs, what SQLite and saving leave behind for a
 * moment, and the tunnel's settings, which `npm start` writes again every time.
 */
const IGNORED_FILES = /^(backup-state\.json|tunnel\.json)$|\.log(\.\d+)?$|\.tmp$|-(shm|journal)$/;

/**
 * Boils everything in a backup down to a short text, to see if anything changed since the last one. It's quick: on this
 * computer it only looks at the sizes and times of files, and the apps in containers look through their own data.
 */
export async function getFingerprint({ dataFolder, settingsFile, containers }: BackupSources): Promise<string> {
  const running: string[] = [];
  const watchedByApp: string[] = [];
  for (const container of containers) {
    const fingerprint = existsSync(container.folder) ? await readContainerFingerprint(container) : null;
    if (!fingerprint) continue; // it's off, so its files are as they are
    running.push(`${container.appName} ${fingerprint}`);
    watchedByApp.push(container.folder);
  }
  const files = await describeFiles(dataFolder, watchedByApp);
  if (existsSync(settingsFile)) files.push(await describeFile(settingsFile));
  return createHash("sha256")
    .update([...running, ...files.sort()].join("\n"))
    .digest("hex");
}

async function describeFiles(folder: string, skip: string[]): Promise<string[]> {
  const descriptions: string[] = [];
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    const file = path.join(folder, entry.name);
    if (skip.includes(file) || entry.name.startsWith(WORK_FOLDER_START)) continue;
    if (entry.isDirectory()) descriptions.push(...(await describeFiles(file, skip)));
    else if (entry.isFile() && !IGNORED_FILES.test(entry.name)) descriptions.push(await describeFile(file));
  }
  return descriptions;
}

async function describeFile(file: string): Promise<string> {
  try {
    const { size, mtimeMs } = await stat(file);
    return `${file} ${size} ${mtimeMs}`;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return `${file} is gone`; // just now
    throw error;
  }
}
