import { z } from "zod";
import { defineTool, type ToolDefinition } from "../harness/define-tool.ts";
import { describeCalendarDate, toCalendarDate } from "../shared/calendar-date.ts";
import { MAX_CALENDAR_DAYS, type CalendarReader } from "../shared/calendar-reader.ts";

const DEFAULT_DAYS = 7;

/**
 * What both calendar tools have in common.
 */
const CALENDAR_TOOL = {
  access: { app: "family-hub" },
  haiku: "calendars" as const,
  changesThings: false,
  failure: "Couldn't read the calendar",
};

export type CalendarToolOptions = {
  /**
   * How far to look when the model searches without saying how many days
   */
  searchDays?: number;
  getNow?: () => Date;
};

/**
 * read_calendar and find_calendar_conflicts, for one person or one job. They run inside home-ai instead of in the
 * tool server, since it matters who's asking: people see their own calendar, and the ones others share.
 *
 * Events can come from other people, so one could have words in it meant to trick the model. What keeps
 * the calendar from ending up on a website is that every link you didn't type needs your OK (see
 * harness/known-links.ts).
 */
export function createCalendarTools(
  calendar: CalendarReader,
  { searchDays = MAX_CALENDAR_DAYS, getNow = () => new Date() }: CalendarToolOptions = {},
): ToolDefinition[] {
  const daysSchema = z.number().int().min(1).max(MAX_CALENDAR_DAYS).optional();
  const searchHint = searchDays === DEFAULT_DAYS ? "" : `, or all ${searchDays} with a search`;
  // The date goes first, so the model knows what "tomorrow" is.
  const addDate = (text: string, now: Date) => `Today is ${describeCalendarDate(toCalendarDate(now))}.\n${text}`;
  return [
    defineTool({
      ...CALENDAR_TOOL,
      name: "read_calendar",
      description:
        "Read the family calendar: the events coming up, with their days and times. " +
        `It goes up to ${MAX_CALENDAR_DAYS} days ahead. For "when is the next dentist appointment", search for "dentist" with all ${MAX_CALENDAR_DAYS}. ` +
        "It also has the user's own calendar if they added one, ones that others share, and holidays. Those events say whose calendar they're on.",
      jobLabel: "calendar",
      input: {
        days: daysSchema.describe(
          `How many days, starting with today. If you leave it out: ${DEFAULT_DAYS}${searchHint}`,
        ),
        search: z
          .string()
          .default("")
          .describe(
            'Only the ones with this word in their name, like "Dani". Use it when you were asked about one person or one thing, and leave it out for everything',
          ),
      },
      async run({ search, days = search.trim() ? searchDays : DEFAULT_DAYS }, signal) {
        const now = getNow();
        const { text, names, unchecked } = await calendar.readEvents({ days, search }, now, signal);
        return { text: addDate(text, now), found: names, unchecked };
      },
    }),
    defineTool({
      ...CALENDAR_TOOL,
      name: "find_calendar_conflicts",
      description:
        "Find calendar events that overlap. Always use this for conflicts, and never compare the times yourself. " +
        "Back-to-back events, all-day events and ones of 6 hours or more don't count.",
      jobLabel: "conflicts",
      input: { days: daysSchema.describe(`How many days, starting with today. ${DEFAULT_DAYS} if you leave it out`) },
      async run({ days = DEFAULT_DAYS }, signal) {
        const now = getNow();
        const { text, unchecked } = await calendar.readConflicts(days, now, signal);
        return { text: addDate(text, now), unchecked };
      },
    }),
  ];
}
