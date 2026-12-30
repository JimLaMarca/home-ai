// `npm run restore -- <file>`: puts a backup back, on this computer or a new one. Stop home-ai first.

import path from "node:path";
import { describeApps } from "../src/apps.ts";
import { promptHidden } from "../src/auth/prompt-hidden.ts";
import { isContainerRunning, listContainerData } from "../src/backups/container-data.ts";
import { readKey } from "../src/backups/key.ts";
import { WrongKeyError } from "../src/backups/lock-file.ts";
import { settingsFile } from "../src/backups/open-backups.ts";
import { restoreBackup } from "../src/backups/restore.ts";
import { config } from "../src/config.ts";
import { isPortInUse } from "./port-check.ts";

/**
 * Finds out what's still running that uses the data.
 *
 * @returns the names, like ["home-ai", "Kitchen"]
 */
async function listRunningApps(): Promise<string[]> {
  const running = (await isPortInUse(config.webPort)) ? ["home-ai"] : [];
  for (const { appName, containerName } of listContainerData(describeApps()))
    if (await isContainerRunning(containerName)) running.push(appName);
  return running;
}

try {
  const file = process.argv[2];
  if (!file) throw new Error("Say which backup: npm run restore -- <file>");
  const running = await listRunningApps();
  if (running.length > 0) throw new Error(`Stop home-ai first. Still running: ${running.join(", ")}.`);
  const dataFolder = path.resolve(config.dataDir);
  const restore = (key: string) => restoreBackup(path.resolve(file), key, { dataFolder, settingsFile });
  const askForKey = () => promptHidden("The backup key, from your password manager: ");
  const savedKey = readKey(dataFolder);
  // A backup from another computer has another key than the one that's here.
  const asideFolder = savedKey
    ? await restore(savedKey).catch(async (error: unknown) => {
        if (!(error instanceof WrongKeyError)) throw error;
        return restore(await askForKey());
      })
    : await restore(await askForKey());
  console.log("The backup is back. Start home-ai with `npm start`.");
  if (asideFolder) console.log(`What was here before is in ${asideFolder}. Delete it once everything works.`);
} catch (error) {
  console.error((error as Error).message);
  process.exit(1);
}
