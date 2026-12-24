import type { PersonalCalendars } from "../../../src/calendars/personal-calendars.ts";
import type { Config } from "../config.ts";
import { toLocalTool } from "../harness/define-tool.ts";
import type { ToolRegistry } from "../harness/registry.ts";
import { CalendarReader, type PeopleOptions } from "../shared/calendar-reader.ts";
import { createCalendarTools } from "../tools/calendar.ts";
import { JobStore, PageStore, ProgressStore } from "./job-files.ts";
import type { Job } from "./job.ts";
import { findPerson, type ListPeople, type Person } from "./people.ts";
import { Scheduler } from "./scheduler.ts";
import { sendWithMessages } from "./send-text.ts";
import { writeMessage, type WrittenMessage } from "./write-message.ts";

export type JobServices = { tools: ToolRegistry; calendars: PersonalCalendars; config: Config; listPeople: ListPeople };

/**
 * Writes a job's message with the real calendar, to-dos and weather, without sending it.
 */
export async function writeRealMessage(
  job: Job,
  { tools, calendars, config, listPeople }: JobServices,
): Promise<WrittenMessage> {
  const calendar = new CalendarReader(config.familyHubUrl, choosePeoplesCalendars(job, calendars, await listPeople()));
  // A search only covers the coming week here, unless the instructions ask for more.
  const calendarTools = createCalendarTools(calendar, { searchDays: 7 }).map(toLocalTool);
  const earlierPages = new PageStore(config.jobsFolder).get(job.name);
  return writeMessage(job, tools.with(calendarTools), config, { earlierPages });
}

/**
 * A text to one person can use the calendar they keep to themselves. One that goes to more people only gets
 * the shared ones, and so does one to someone without an account here.
 */
export function choosePeoplesCalendars(job: Job, calendars: PersonalCalendars, people: Person[]): PeopleOptions {
  const username = job.sendTo.length === 1 ? (findPerson(people, job.sendTo[0]!)?.username ?? null) : null;
  return { readCalendars: () => calendars.readVisibleTo(username), username };
}

/**
 * Starts sending jobs on their schedule.
 */
export function startJobs(services: JobServices): Scheduler {
  const { config, listPeople } = services;
  const jobs = new JobStore(config.jobsFolder);
  const scheduler = new Scheduler({
    jobs,
    progress: new ProgressStore(config.jobsFolder),
    pages: new PageStore(config.jobsFolder),
    listPeople,
    write: (job) => writeRealMessage(job, services),
    sendText: sendWithMessages,
  });
  scheduler.start();
  return scheduler;
}
