import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { ToolRegistry, ToolResult } from "../harness/registry.ts";
import { describeCalendarDate, toCalendarDate } from "../shared/calendar-date.ts";
import {
  CALENDAR_DESCRIPTION,
  CalendarReader,
  CONFLICTS_DESCRIPTION,
  MAX_CALENDAR_DAYS,
  SEARCH_DESCRIPTION,
} from "../shared/calendar-reader.ts";
import { FAMILY_HUB_TOOL } from "./shared/family-hub.ts";

const DEFAULT_DAYS = 7;
const daysSchema = z.number().int().min(1).max(MAX_CALENDAR_DAYS).optional();

const readInput = {
  days: daysSchema.describe(
    `How many days, starting with today. If you leave it out: ${DEFAULT_DAYS}, or all ${MAX_CALENDAR_DAYS} with a search`,
  ),
  search: z.string().default("").describe(SEARCH_DESCRIPTION),
};
const conflictsInput = {
  days: daysSchema.describe(`How many days, starting with today. ${DEFAULT_DAYS} if you leave it out`),
};

/**
 * read_calendar and find_calendar_conflicts: what's on the family calendar in Family Hub. Read-only. Someone
 * who's signed in gets people's own calendars too (see addPeoplesCalendars).
 *
 * Events can come from other people, so one could have words in it meant to trick the model. What keeps
 * the calendar from ending up on a website is that every link you didn't type needs your OK (see
 * harness/known-links.ts).
 *
 * @param server the MCP server to add the tools to
 * @param calendar where the events come from (tests pass a pretend one)
 */
export function registerCalendar(
  server: McpServer,
  calendar = new CalendarReader(process.env.HOME_AI_FAMILY_HUB_URL ?? "http://127.0.0.1:8137"),
): void {
  const readOnly = { annotations: { readOnlyHint: true }, _meta: FAMILY_HUB_TOOL };
  server.registerTool(
    "read_calendar",
    { description: CALENDAR_DESCRIPTION, ...readOnly, inputSchema: readInput },
    async (input, { signal }) => toMcpResult(await readCalendar(calendar, input, signal)),
  );
  server.registerTool(
    "find_calendar_conflicts",
    { description: CONFLICTS_DESCRIPTION, ...readOnly, inputSchema: conflictsInput },
    async (input, { signal }) => toMcpResult(await findCalendarConflicts(calendar, input, signal)),
  );
}

/**
 * Makes one person's calendar tools include the calendars they may see: their own, and the ones others share.
 * These run here instead of in the tool server, which doesn't know who's asking.
 *
 * @param tools that person's own set of tools
 */
export function addPeoplesCalendars(tools: ToolRegistry, calendar: CalendarReader): void {
  tools.replace("read_calendar", {
    description: `${CALENDAR_DESCRIPTION} It also has the user's own calendar if they added one, ones that others share, and holidays. Those events say whose calendar they're on.`,
    call: (input, signal) => readCalendar(calendar, input, signal),
  });
  tools.replace("find_calendar_conflicts", { call: (input, signal) => findCalendarConflicts(calendar, input, signal) });
}

function readCalendar(calendar: CalendarReader, input: unknown, signal: AbortSignal): Promise<ToolResult> {
  return respond(async (now) => {
    const { search, days = search.trim() ? MAX_CALENDAR_DAYS : DEFAULT_DAYS } = z.object(readInput).parse(input);
    return (await calendar.readEvents({ days, search }, now, signal)).text;
  });
}

function findCalendarConflicts(calendar: CalendarReader, input: unknown, signal: AbortSignal): Promise<ToolResult> {
  return respond((now) => {
    const { days = DEFAULT_DAYS } = z.object(conflictsInput).parse(input);
    return calendar.readConflicts(days, now, signal);
  });
}

/**
 * Runs a lookup and starts its answer with today's date, so the model knows what "tomorrow" is.
 */
async function respond(read: (now: Date) => Promise<string>): Promise<ToolResult> {
  const now = new Date();
  try {
    return { ok: true, text: `Today is ${describeCalendarDate(toCalendarDate(now))}.\n${await read(now)}` };
  } catch (error) {
    const reason = error instanceof z.ZodError ? z.prettifyError(error) : (error as Error).message;
    return { ok: false, text: `Couldn't read the calendar: ${reason}.` };
  }
}

function toMcpResult({ ok, text }: ToolResult) {
  return { content: [{ type: "text" as const, text }], ...(ok ? {} : { isError: true }) };
}
