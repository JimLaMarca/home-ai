import { z } from "zod";
import { defineTool, type ToolDefinition } from "../harness/define-tool.ts";
import {
  JobEditor,
  JobError,
  instructionsSchema,
  jobNameSchema,
  noteSchema,
  type JobEditorOptions,
} from "../jobs/job-editor.ts";
import { findDay } from "../jobs/find-day.ts";
import { listAddresses } from "../jobs/job-links.ts";
import { describeJob, timeSchema, WEEKDAYS, type Job } from "../jobs/job.ts";

/**
 * What every tool in this file has in common. Only admins get them. Each change asks, every time: a job opens the
 * links in its instructions without asking, so hidden text on a page must never be able to change one.
 */
const JOB_TOOL = { access: "admin" as const, failure: "The jobs couldn't be read or saved" };
const JOB_CHANGE = { ...JOB_TOOL, changesThings: true, askEveryTime: true };

const daysSchema = z
  .array(z.enum(WEEKDAYS))
  .describe("For a text that repeats: the days it goes out every week. All seven for every day");
const oneDateSchema = z
  .string()
  .describe(
    'For a one-time text: its day in the user\'s own words, like "tomorrow", "Friday" or "next Friday", or a date like 2027-01-15. Never work out the date yourself. Leave out days then',
  );

const addSchema = {
  name: jobNameSchema.describe('Short name, like "Weekend dinners"'),
  days: daysSchema.optional(),
  date: oneDateSchema.optional(),
  time: timeSchema.describe("24-hour time, like 07:00 or 18:30"),
  instructions: instructionsSchema.describe(
    "What the text should say, and in what order if the user said so. Write it as a request to an AI that can look up the calendar, calendar conflicts, to-dos, weather, " +
      "severe weather alerts, room temperatures, meal plan, recipes, grocery list and sheets, and open web pages. For a web page, put in the full address the user gave you, exactly as they wrote it: it can only open addresses that are in here. Stay close to the user's own words, and don't add things they didn't ask for",
  ),
  send_to: z.array(z.string()).min(1).describe("First names of who gets the text"),
};

const changeSchema = {
  job: jobNameSchema.describe("The name of the job to change"),
  instructions: instructionsSchema
    .optional()
    .describe(
      "The full new instructions. Get the current ones from list_jobs first, keep every line the user didn't mention exactly as it is, and change only what they asked for",
    ),
  add_next_time_only: z
    .array(noteSchema)
    .max(10)
    .optional()
    .describe('Things to include only once, in the next one. Use this for "next time, include…"'),
  remove_next_time_only: z
    .array(z.string())
    .optional()
    .describe("Next-time-only notes to take out, written exactly as list_jobs shows them"),
  days: daysSchema.optional(),
  date: oneDateSchema.optional(),
  time: timeSchema.optional().describe("24-hour time, like 07:00 or 18:30"),
  send_to: z.array(z.string()).min(1).optional().describe("The full new list of who gets it"),
  new_name: jobNameSchema.optional(),
};

/**
 * list_jobs, add_job, change_job, remove_job and send_job_now: texts that home-ai writes and sends
 * on a schedule. These only change the saved jobs. The web server does the sending (jobs/scheduler.ts).
 */
export function createJobTools(options: JobEditorOptions): ToolDefinition[] {
  const editor = new JobEditor(options);
  const jobOnlySchema = { job: jobNameSchema.describe("The name of the job") };

  return [
    defineTool({
      ...JOB_TOOL,
      name: "list_jobs",
      description:
        "Show the jobs: texts that home-ai writes and sends on a schedule, like the weekly briefing. Shows when each one goes out, who gets it and its instructions. " +
        "Always use it before changing a job's instructions.",
      changesThings: false,
      input: {},
      run: () => editor.list(),
    }),
    defineTool({
      ...JOB_CHANGE,
      name: "add_job",
      title: "Add this job?",
      description:
        'Add a new job: a text that home-ai writes and sends on a schedule, like "every Friday at 5, text me what\'s for dinner this weekend", or once, like "next Friday, text me my to-dos". ' +
        "The user approves it first, so call this directly instead of asking. If the user didn't say what time, ask.",
      input: addSchema,
      preview(input) {
        const job = editor.buildNew(readDate(input));
        return addLinkWarning(
          describeJob(job)
            .map((line) => `+ ${line}`)
            .join("\n"),
          job,
        );
      },
      run: (input) => editor.add(readDate(input)),
    }),
    defineTool({
      ...JOB_CHANGE,
      name: "change_job",
      title: "Change this job?",
      description:
        'Change a job: its instructions, when it goes out, who gets it, or its name. For "always include this" or "put the weather first", call list_jobs and then pass the new instructions. For "next time, include this", use add_next_time_only. ' +
        "Only pass what should change. The user approves it first, so call this directly instead of asking.",
      input: changeSchema,
      preview(input) {
        const { job, summary } = editor.describeChange(readDate(input));
        return addLinkWarning(summary, job, editor.get(input.job));
      },
      run: (input) => editor.change(readDate(input)),
    }),
    defineTool({
      ...JOB_CHANGE,
      name: "remove_job",
      title: "Delete this job?",
      description:
        "Delete a job for good, so it stops going out. The user approves it first, so call this directly instead of asking.",
      input: jobOnlySchema,
      preview: ({ job }) =>
        describeJob(editor.get(job))
          .map((line) => `- ${line}`)
          .join("\n"),
      run: ({ job }) => editor.remove(job),
    }),
    defineTool({
      ...JOB_CHANGE,
      name: "send_job_now",
      title: "Text this now?",
      description:
        "Send a job's text right away, besides its normal schedule. The user approves it first, so call this directly instead of asking.",
      input: jobOnlySchema,
      preview: ({ job }) =>
        `"${editor.get(job).name}" goes to ${editor.get(job).sendTo.join(" and ")} in the next minute or two.`,
      run: ({ job }) => editor.sendNow(job),
    }),
  ];
}

/**
 * Points out links that weren't in the job before, since the job will open them by itself.
 */
function addLinkWarning(summary: string, job: Job, jobBefore?: Job): string {
  const linksBefore = jobBefore ? listAddresses(jobBefore) : [];
  const newLinks = listAddresses(job).filter((link) => !linksBefore.includes(link));
  if (newLinks.length === 0) return summary;
  return `${summary}\n\n⚠️ New links. This job will open them every time, without asking:\n${newLinks.map((link) => `• ${link}`).join("\n")}`;
}

/**
 * Turns a day like "next Friday" into its date.
 *
 * @throws JobError if it isn't clear which day it is
 */
function readDate<Input extends { date?: string }>(input: Input): Input {
  if (!input.date) return input;
  const date = findDay(input.date, new Date());
  if (!date)
    throw new JobError(
      `It isn't clear which day "${input.date}" is. Use a weekday, "tomorrow", or a date like 2027-01-15.`,
    );
  return { ...input, date };
}
