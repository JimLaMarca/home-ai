// Shows your jobs, or what one would say right now. It never sends anything:
//   npm run jobs
//   npm run jobs -- preview "weekly briefing"

import { openPersonalCalendars } from "../../../src/calendars/open-calendars.ts";
import { config as homeConfig } from "../../../src/config.ts";
import { readServerStatus } from "../../../src/server-status/read-status.ts";
import { config } from "../config.ts";
import { toLocalTool } from "../harness/define-tool.ts";
import { startToolServer } from "../harness/tool-server.ts";
import { createCheckServerTool } from "../tools/check-server.ts";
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
  const serverTool = toLocalTool(createCheckServerTool(() => readServerStatus(homeConfig.ollamaUrl, [])));
  const { text } = await writeRealMessage(dropUsedNotes(job, progress.get(job.name)), {
    tools: tools.registry.with([serverTool]),
    calendars: openPersonalCalendars(),
    config,
  });
  console.log(`\n${text}\n`);
  await tools.close();
} else {
  const jobs = store.list().map((job) => describeJob(dropUsedNotes(job, progress.get(job.name))).join("\n"));
  console.log(jobs.length > 0 ? jobs.join("\n\n") : "No jobs yet.");
}
