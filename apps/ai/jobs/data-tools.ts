import type { Tool, ToolResult } from "../harness/registry.ts";
import {
  CALENDAR_DESCRIPTION,
  CalendarReader,
  CONFLICTS_DESCRIPTION,
  MAX_CALENDAR_DAYS,
  SEARCH_DESCRIPTION,
  type PeopleOptions,
} from "../shared/calendar-reader.ts";
import { MAX_FORECAST_DAYS, type WeatherReader } from "../shared/weather-reader.ts";
import { ALERTS_DESCRIPTION, FORECAST_DESCRIPTION } from "../tools/weather.ts";

const REPLY_TIMEOUT_MS = 15_000;
const DEFAULT_DAYS = 7;

export type DataSources = {
  familyHubUrl: string;
  /**
   * the calendars people added, besides the family one
   */
  people?: PeopleOptions;
  weather: WeatherReader;
};

/**
 * The tools a job uses to look up the calendar, conflicts, to-dos and weather. Chats have their own versions.
 * These also keep track of what was found, to check that the message has it all.
 */
export class DataTools {
  readonly tools: Tool[];
  #sources: DataSources;
  #calendar: CalendarReader;
  #now: Date;
  #foundNames = new Set<string>();

  constructor(sources: DataSources, now: Date) {
    this.#sources = sources;
    this.#calendar = new CalendarReader(sources.familyHubUrl, sources.people);
    this.#now = now;
    const describeDays = (maximum: number) => ({
      type: "integer",
      minimum: 1,
      maximum,
      description: `How many days, starting with today. ${DEFAULT_DAYS} if you leave it out`,
    });
    const calendarDays = describeDays(MAX_CALENDAR_DAYS);
    const search = { type: "string", description: SEARCH_DESCRIPTION };
    const noInput = { type: "object", properties: {} };
    this.tools = [
      createTool(
        "read_calendar",
        CALENDAR_DESCRIPTION,
        { type: "object", properties: { days: calendarDays, search } },
        (args, signal) => this.#readCalendar(readDays(args, MAX_CALENDAR_DAYS), readSearch(args), signal),
      ),
      createTool(
        "find_calendar_conflicts",
        CONFLICTS_DESCRIPTION,
        { type: "object", properties: { days: calendarDays } },
        (args, signal) => this.#calendar.readConflicts(readDays(args, MAX_CALENDAR_DAYS), now, signal),
      ),
      createTool(
        "read_todos",
        "Read the family's open to-dos, with whose each one is in front. No name means it's for everyone.",
        { type: "object", properties: { search } },
        (args, signal) => this.#readTodos(readSearch(args), signal),
      ),
      createTool(
        "read_weather",
        FORECAST_DESCRIPTION,
        { type: "object", properties: { days: describeDays(MAX_FORECAST_DAYS) } },
        (args, signal) => sources.weather.readForecast(readDays(args, MAX_FORECAST_DAYS), signal),
      ),
      createTool("read_weather_alerts", ALERTS_DESCRIPTION, noInput, (_args, signal) =>
        this.#readWeatherAlerts(signal),
      ),
    ];
  }

  /**
   * Names of events, to-dos and alerts that were looked up but aren't in the message. The model
   * sometimes forgets some, like a whole to-do list.
   */
  findMissing(message: string): string[] {
    const simplify = (text: string) => text.toLowerCase().replace(/[’‘]/g, "'").replace(/\s+/g, " ").trim();
    const simpleMessage = simplify(message);
    return [...this.#foundNames].filter((name) => !simpleMessage.includes(simplify(name)));
  }

  /**
   * Calendars that couldn't be checked, while others could
   */
  listUncheckedCalendars(): string[] {
    return this.#calendar.uncheckedCalendars;
  }

  async #readCalendar(days: number, search: string, signal: AbortSignal): Promise<string> {
    const { names, text } = await this.#calendar.readEvents({ days, search }, this.#now, signal);
    for (const name of names) this.#foundNames.add(name);
    return text;
  }

  async #readTodos(search: string, signal: AbortSignal): Promise<string> {
    type Todo = { title: string; done_at: string | null };
    const { buckets } = await requestJson<{ buckets: Record<"now" | "soon" | "later", Todo[]> }>(
      `${this.#sources.familyHubUrl}/api/todos`,
      signal,
    );
    const listOpen = (todos: Todo[], when: string) =>
      todos
        .filter((todo) => todo.done_at === null && todo.title.toLowerCase().includes(search))
        .map(({ title }) => {
          this.#foundNames.add(removePersonName(title));
          return `${title}${when}`;
        });
    return listLines(
      [...listOpen(buckets.now, ""), ...listOpen(buckets.soon, " (soon)"), ...listOpen(buckets.later, " (later)")],
      `There are no open to-dos${search && ` with "${search}"`}.`,
    );
  }

  async #readWeatherAlerts(signal: AbortSignal): Promise<string> {
    const alerts = await this.#sources.weather.readAlerts(this.#now, signal);
    for (const { name } of alerts) this.#foundNames.add(name);
    return listLines(
      alerts.map(({ text }) => text),
      "There are no severe weather alerts.",
    );
  }
}

/**
 * Makes a tool that only reads. A failed lookup goes back to the model as a failed result.
 */
function createTool(
  name: string,
  description: string,
  inputSchema: Record<string, unknown>,
  read: (args: Record<string, unknown>, signal: AbortSignal) => Promise<string>,
): Tool {
  const call = async (args: Record<string, unknown>, signal: AbortSignal): Promise<ToolResult> => {
    try {
      return { ok: true, text: await read(args, signal) };
    } catch (error) {
      return { ok: false, text: `Couldn't look that up: ${(error as Error).message}` };
    }
  };
  return { name, description, inputSchema, needsApproval: false, call };
}

async function requestJson<Reply>(url: string, signal: AbortSignal): Promise<Reply> {
  const response = await fetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(REPLY_TIMEOUT_MS)]) });
  if (!response.ok) throw new Error(`Family Hub answered with an error (${response.status})`);
  return (await response.json()) as Reply;
}

function readDays({ days }: Record<string, unknown>, maximum: number): number {
  const wanted = Math.round(Number(days));
  return wanted >= 1 ? Math.min(wanted, maximum) : DEFAULT_DAYS;
}

/**
 * @returns the word to look for, in lowercase, or "" for everything
 */
function readSearch({ search }: Record<string, unknown>): string {
  return typeof search === "string" ? search.trim().toLowerCase() : "";
}

function listLines(lines: string[], emptyText: string): string {
  return lines.length > 0 ? lines.map((line) => `- ${line}`).join("\n") : emptyText;
}

/**
 * Takes the name off a to-do like "Jim: Wash the car", since the message may put it somewhere else.
 */
function removePersonName(title: string): string {
  return title.replace(/^[^:]{1,20}:\s*/, "");
}
