import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  JobEditor,
  JobError,
  instructionsSchema,
  jobNameSchema,
  noteSchema,
  type AddInput,
  type ChangeInput,
  type JobEditorOptions,
} from "../jobs/job-editor.ts";
import { findDay } from "../jobs/find-day.ts";
import { describeJob, timeSchema, WEEKDAYS } from "../jobs/job.ts";

/**
 * Every tool in this file has this, so only admins get them.
 */
const ADMIN_ONLY = { "home-ai/admin-only": true };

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
export function registerJobs(server: McpServer, options: JobEditorOptions = readOptions()): void {
  const editor = new JobEditor(options);
  const jobOnlySchema = { job: jobNameSchema.describe("The name of the job") };

  server.registerTool(
    "list_jobs",
    {
      description:
        "Show the jobs: texts that home-ai writes and sends on a schedule, like the weekly briefing. Shows when each one goes out, who gets it and its instructions. " +
        "Always use it before changing a job's instructions.",
      annotations: { readOnlyHint: true },
      _meta: ADMIN_ONLY,
      inputSchema: {},
    },
    async () => respond(() => editor.list()),
  );

  registerWithPreview(server, {
    name: "add_job",
    title: "Add this job?",
    description:
      'Add a new job: a text that home-ai writes and sends on a schedule, like "every Friday at 5, text me what\'s for dinner this weekend", or once, like "next Friday, text me my to-dos". ' +
      "The user approves it first, so call this directly instead of asking. If the user didn't say what time, ask.",
    inputSchema: addSchema,
    preview: (input: AddInput) =>
      describeJob(editor.buildNew(readDate(input)))
        .map((line) => `+ ${line}`)
        .join("\n"),
    run: (input: AddInput) => editor.add(readDate(input)),
  });

  registerWithPreview(server, {
    name: "change_job",
    title: "Change this job?",
    description:
      'Change a job: its instructions, when it goes out, who gets it, or its name. For "always include this" or "put the weather first", call list_jobs and then pass the new instructions. For "next time, include this", use add_next_time_only. ' +
      "Only pass what should change. The user approves it first, so call this directly instead of asking.",
    inputSchema: changeSchema,
    preview: (input: ChangeInput) => editor.describeChange(readDate(input)),
    run: (input: ChangeInput) => editor.change(readDate(input)),
  });

  registerWithPreview(server, {
    name: "remove_job",
    title: "Delete this job?",
    description:
      "Delete a job for good, so it stops going out. The user approves it first, so call this directly instead of asking.",
    inputSchema: jobOnlySchema,
    preview: ({ job }: { job: string }) =>
      describeJob(editor.get(job))
        .map((line) => `- ${line}`)
        .join("\n"),
    run: ({ job }: { job: string }) => editor.remove(job),
  });

  registerWithPreview(server, {
    name: "send_job_now",
    title: "Text this now?",
    description:
      "Send a job's text right away, besides its normal schedule. The user approves it first, so call this directly instead of asking.",
    inputSchema: jobOnlySchema,
    preview: ({ job }: { job: string }) =>
      `"${editor.get(job).name}" goes to ${editor.get(job).sendTo.join(" and ")} in the next minute or two.`,
    run: ({ job }: { job: string }) => editor.sendNow(job),
  });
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

/**
 * Registers a tool that changes something, together with the hidden one that fills in its approval card.
 */
function registerWithPreview<Input>(
  server: McpServer,
  tool: {
    name: string;
    title: string;
    description: string;
    inputSchema: z.ZodRawShape;
    preview: (input: Input) => string;
    run: (input: Input) => string;
  },
): void {
  const previewName = `preview_${tool.name}`;
  server.registerTool(
    previewName,
    {
      description: `Shows what ${tool.name} would do.`,
      annotations: { readOnlyHint: true },
      _meta: ADMIN_ONLY,
      inputSchema: tool.inputSchema,
    },
    async (input: unknown) => respond(() => tool.preview(input as Input)),
  );
  server.registerTool(
    tool.name,
    {
      title: tool.title,
      description: tool.description,
      _meta: { ...ADMIN_ONLY, "home-ai/preview-tool": previewName },
      inputSchema: tool.inputSchema,
    },
    async (input: unknown) => respond(() => tool.run(input as Input)),
  );
}

function readOptions(): JobEditorOptions {
  return {
    folder: process.env.HOME_AI_JOBS_FOLDER ?? "data",
    peopleNames: (process.env.HOME_AI_TEXT_NAMES ?? "").split(",").filter(Boolean),
  };
}

/**
 * Runs a tool's work and turns the result, or the failure, into an MCP reply.
 */
function respond(work: () => string) {
  try {
    return { content: [{ type: "text" as const, text: work() }] };
  } catch (error) {
    const message =
      error instanceof JobError ? error.message : `The jobs couldn't be read or saved: ${(error as Error).message}`;
    return { content: [{ type: "text" as const, text: message }], isError: true };
  }
}
