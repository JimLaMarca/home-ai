// Shows your jobs, or what one would say right now. It never sends anything:
//   npm run jobs
//   npm run jobs -- preview "weekly briefing"

import { openPersonalCalendars } from "../../../src/calendars/open-calendars.ts";
import { config as homeConfig } from "../../../src/config.ts";
import { readServerStatus } from "../../../src/server-status/read-status.ts";
import { config } from "../config.ts";
import { openAccountDatabase } from "../../../src/auth/account-database.ts";
import { UserStore } from "../../../src/auth/users.ts";
import { startToolServer } from "../harness/tool-server.ts";
import { createHomeTools } from "../tools/home-tools.ts";
import { JobEditor } from "./job-editor.ts";
import { createPeopleLister } from "./people.ts";
import { writeRealMessage } from "./index.ts";
import { dropUsedNotes, JobStore, ProgressStore } from "./job-files.ts";
import { describeJob } from "./job.ts";

const [action, ...nameWords] = process.argv.slice(2);
const store = new JobStore(config.jobsFolder);
const progress = new ProgressStore(config.jobsFolder);

if (action === "preview") {
  const name = nameWords.join(" ");
  const job = store.find(name);
  if (!job) {
    console.error(
      name ? `There's no job called "${name}".` : 'Which job? Use: npm run jobs -- preview "weekly briefing"',
    );
    process.exit(1);
  }
  const tools = await startToolServer(config);
  const listPeople = createPeopleLister(
    new UserStore(await openAccountDatabase(homeConfig.dataDir)),
    config.textPeople,
  );
  const homeTools = createHomeTools({
    readServerStatus: () => readServerStatus(homeConfig.ollamaUrl, []),
    jobEditor: new JobEditor({ folder: config.jobsFolder, listPeople }),
  });
  const { text } = await writeRealMessage(dropUsedNotes(job, progress.get(job.name)), {
    tools: tools.registry.with(homeTools),
    calendars: openPersonalCalendars(),
    config,
    listPeople,
  });
  console.log(`\n${text}\n`);
  await tools.close();
} else {
  const jobs = store.list().map((job) => describeJob(dropUsedNotes(job, progress.get(job.name))).join("\n"));
  console.log(jobs.length > 0 ? jobs.join("\n\n") : "No jobs yet.");
}
