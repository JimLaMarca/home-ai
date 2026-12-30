// `npm run backup`: makes a backup now, to every place in the settings. home-ai can keep running.

import { describeApps } from "../src/apps.ts";
import { openNightlyBackups } from "../src/backups/open-backups.ts";

const backups = openNightlyBackups(describeApps());
if (backups.getStatus().length === 0) {
  console.error("There's no folder for backups yet. Set HOME_AI_DRIVE_BACKUPS or HOME_AI_CLOUD_BACKUPS in .env.");
  process.exit(1);
}
await backups.check(true);
const failed = backups.getStatus().filter(({ problem }) => problem);
for (const { name, problem } of failed) console.error(`The backup to ${name} didn't work. ${problem}`);
process.exit(failed.length > 0 ? 1 : 0);
