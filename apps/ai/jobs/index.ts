import type { PersonalCalendars } from "../../../src/calendars/personal-calendars.ts";
import type { Config } from "../config.ts";
import { toLocalTool } from "../harness/define-tool.ts";
import type { ToolRegistry } from "../harness/registry.ts";
import { CalendarReader, type PeopleOptions } from "../shared/calendar-reader.ts";
import { createCalendarTools } from "../tools/calendar.ts";
import { JobStore, PageStore, ProgressStore } from "./job-files.ts";
import type { Job } from "./job.ts";
import { readPeople } from "./people.ts";
import { Scheduler } from "./scheduler.ts";
import { sendWithMessages } from "./send-text.ts";
import { writeMessage, type WrittenMessage } from "./write-message.ts";

export type JobServices = { tools: ToolRegistry; calendars: PersonalCalendars; config: Config };

/**
 * Writes a job's message with the real calendar, to-dos and weather, without sending it.
 */
export function writeRealMessage(job: Job, { tools, calendars, config }: JobServices): Promise<WrittenMessage> {
  const calendar = new CalendarReader(config.familyHubUrl, choosePeoplesCalendars(job, calendars));
  // A search only covers the coming week here, unless the instructions ask for more.
  const calendarTools = createCalendarTools(calendar, { searchDays: 7 }).map(toLocalTool);
  const earlierPages = new PageStore(config.jobsFolder).get(job.name);
  return writeMessage(job, tools.with(calendarTools), config, { earlierPages });
}

/**
 * A text to one person can use the calendar they keep to themselves. One that goes to more people only gets
 * the shared ones. People are matched by name, so "Jim" in HOME_AI_TEXT_PEOPLE is the account "jim".
 */
export function choosePeoplesCalendars(job: Job, calendars: PersonalCalendars): PeopleOptions {
  const username = job.sendTo.length === 1 ? job.sendTo[0]!.toLowerCase() : null;
  return { readCalendars: () => calendars.readVisibleTo(username), username };
}

/**
 * Starts sending jobs on their schedule. Without anyone to text, there's nothing to start.
 */
export function startJobs(services: JobServices): Scheduler | null {
  const { config } = services;
  const people = readPeople(config.textPeople);
  if (people.length === 0) return null;
  const jobs = new JobStore(config.jobsFolder);
  const scheduler = new Scheduler({
    jobs,
    progress: new ProgressStore(config.jobsFolder),
    pages: new PageStore(config.jobsFolder),
    people,
    write: (job) => writeRealMessage(job, services),
    sendText: sendWithMessages,
  });
  scheduler.start();
  return scheduler;
}
