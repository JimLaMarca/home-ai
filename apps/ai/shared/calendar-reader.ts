import { dropCopies, formatName, pickDays, type PersonCalendar } from "../../../src/calendars/calendar-event.ts";
import { toCalendarDate } from "./calendar-date.ts";
import { findConflicts } from "./find-conflicts.ts";
import { formatClockTime, joinWords } from "./wording.ts";

/**
 * How far ahead the calendar goes. Family Hub keeps a little more than a year.
 */
export const MAX_CALENDAR_DAYS = 365;
const MAX_LISTED_DAYS = 6;
const MAX_LISTED_EVENTS = 100;
const REPLY_TIMEOUT_MS = 10_000;

export const CALENDAR_DESCRIPTION =
  "Read the family calendar: the events coming up, with their days and times. " +
  `It goes up to ${MAX_CALENDAR_DAYS} days ahead. For "when is the next dentist appointment", search for "dentist" with all ${MAX_CALENDAR_DAYS}.`;
export const CONFLICTS_DESCRIPTION =
  "Find calendar events that overlap. Always use this for conflicts, and never compare the times yourself. " +
  "Back-to-back events, all-day events and ones of 6 hours or more don't count.";
export const SEARCH_DESCRIPTION =
  'Only the ones with this word in their name, like "Dani". Use it when you were asked about one person or one thing, and leave it out for everything';

type CalendarEvent = { title: string; start_ts: string; end_ts: string; all_day: number; location: string | null };

/**
 * @property owner whose calendar it's from, like "Dani's" or "holidays"; left out for the family calendar
 */
type ListedEvent = CalendarEvent & { owner?: string };

export type PeopleOptions = {
  /**
   * gets the calendars people added that this chat or job may use
   */
  readCalendars: () => Promise<PersonCalendar[]>;
  /**
   * whose own calendar is among them, if anyone's
   */
  username: string | null;
};

/**
 * Reads the family calendar from Family Hub, and the ones people added. Chats and jobs both use it. It can't change anything.
 */
export class CalendarReader {
  /**
   * Calendars the last lookup couldn't check, like "Dani's calendar", when it did have others to go by
   */
  uncheckedCalendars: string[] = [];
  #familyHubUrl: string;
  #people: PeopleOptions | null;

  constructor(familyHubUrl: string, people: PeopleOptions | null = null) {
    this.#familyHubUrl = familyHubUrl;
    this.#people = people;
  }

  /**
   * @param days how many days, starting with today
   * @param search only events with this in their name; "" for all
   * @returns the events' names, and all of them written out for the model
   */
  async readEvents(
    { days, search }: { days: number; search: string },
    now: Date,
    signal: AbortSignal,
  ): Promise<{ names: string[]; text: string }> {
    const wanted = search.trim().toLowerCase();
    const { events: allEvents, note } = await this.#listEvents(days, now, signal);
    const events = allEvents.filter((event) => event.title.toLowerCase().includes(wanted));
    if (events.length === 0)
      return {
        names: [],
        text: `Nothing on the calendar${wanted && ` with "${wanted}"`} for the next ${days} days.${note}`,
      };
    const lines = describeEvents(events, days > 7).map((line) => `- ${line}`);
    const hiddenCount = lines.length - MAX_LISTED_EVENTS;
    if (hiddenCount > 0)
      lines.splice(MAX_LISTED_EVENTS, hiddenCount, `(${hiddenCount} more. Ask for fewer days, or search for a word.)`);
    return { names: events.map(({ title }) => title), text: lines.join("\n") + note };
  }

  /**
   * @returns the events that overlap, written out for the model
   */
  async readConflicts(days: number, now: Date, signal: AbortSignal): Promise<string> {
    const { events: allEvents, note } = await this.#listEvents(days, now, signal);
    const events = allEvents.filter((event) => !event.all_day);
    const conflicts = findConflicts(
      events.map(({ title, owner, start_ts, end_ts }) => ({
        title: owner ? `${title} [${owner} calendar]` : title,
        start: new Date(start_ts),
        end: new Date(end_ts),
      })),
      days > 7,
    );
    return (
      (conflicts.length > 0
        ? conflicts.map((conflict) => `- ${conflict}`).join("\n")
        : `No conflicts in the next ${days} days.`) + note
    );
  }

  /**
   * The events that aren't over yet, in order.
   *
   * @returns them, and a note for the model when someone's calendar couldn't be checked
   */
  async #listEvents(days: number, now: Date, signal: AbortSignal): Promise<{ events: ListedEvent[]; note: string }> {
    const unchecked: string[] = [];
    const people = (await this.#people?.readCalendars()) ?? [];
    const familyEvents = await this.#fetchFamilyEvents(days, signal).catch((error: Error) => {
      if (people.length === 0) throw error;
      unchecked.push("the family calendar");
      return [];
    });
    const today = toCalendarDate(now);
    const lastDay = toCalendarDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() + days - 1));
    const events: ListedEvent[] = [...familyEvents];
    for (const { username, events: ownEvents, isBehind } of people) {
      const owner = this.#describeOwner(username);
      events.push(
        ...dropCopies<ListedEvent>(pickDays(ownEvents, today, lastDay), events).map((event) => ({ ...event, owner })),
      );
      if (isBehind) unchecked.push(`${owner} calendar`);
    }
    this.uncheckedCalendars = unchecked;
    return {
      events: events
        .filter((event) => (event.all_day ? event.end_ts.slice(0, 10) > today : new Date(event.end_ts) > now))
        .sort((first, second) => first.start_ts.localeCompare(second.start_ts)),
      note: unchecked.map((name) => `\n(Couldn't check ${name}, so events on it may be missing.)`).join(""),
    };
  }

  #describeOwner(username: string | null): string {
    if (username === null) return "holidays";
    return username === this.#people?.username ? "your own" : `${formatName(username)}'s`;
  }

  async #fetchFamilyEvents(days: number, signal: AbortSignal): Promise<CalendarEvent[]> {
    let response: Response;
    try {
      response = await fetch(`${this.#familyHubUrl}/api/calendar?days=${days - 1}&past=0`, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(REPLY_TIMEOUT_MS)]),
      });
    } catch {
      throw new Error("Family Hub isn't answering");
    }
    if (!response.ok) throw new Error(`Family Hub answered with an error (${response.status})`);
    const { events, status } = (await response.json()) as {
      events: CalendarEvent[];
      status: { ok: boolean; error?: string };
    };
    if (status.error === "not configured") return []; // there's no family calendar
    if (!status.ok) throw new Error("the calendar isn't updating");
    return events;
  }
}

/**
 * Writes out the events, like "Mon and Tue, 9 AM-4 PM: No School". One that's at the same time on several
 * days is written once.
 *
 * @param withDates adds the date to the day, for when the same weekday comes more than once
 */
function describeEvents(events: ListedEvent[], withDates: boolean): string[] {
  const formatDay = (date: Date) =>
    date.toLocaleDateString(
      "en-US",
      withDates ? { weekday: "short", month: "short", day: "numeric" } : { weekday: "short" },
    );
  const daysByEvent = new Map<string, string[]>();
  for (const event of events) {
    const place = event.location ? ` (at ${event.location.split("\n")[0]})` : "";
    const { day, time } = describeEventTime(event, formatDay);
    const eventText = `${time}: ${event.title}${place}${event.owner ? ` [${event.owner} calendar]` : ""}`;
    daysByEvent.set(eventText, [...new Set([...(daysByEvent.get(eventText) ?? []), day])]);
  }
  return [...daysByEvent].map(([eventText, days]) => `${listDays(days)}, ${eventText}`);
}

/**
 * Keeps it short for something that's on every week, like "Mon, Jan 4, Mon, Jan 11 and 40 more days".
 */
function listDays(days: string[]): string {
  if (days.length <= MAX_LISTED_DAYS) return joinWords(days);
  return joinWords([...days.slice(0, MAX_LISTED_DAYS), `${days.length - MAX_LISTED_DAYS} more days`]);
}

function describeEventTime(
  { start_ts, end_ts, all_day }: CalendarEvent,
  formatDay: (date: Date) => string,
): { day: string; time: string } {
  if (all_day) {
    // All-day events are plain dates, and end on the day after their last one. Noon keeps them on the right day.
    const firstDay = new Date(`${start_ts.slice(0, 10)}T12:00:00`);
    const lastDay = new Date(`${end_ts.slice(0, 10)}T12:00:00`);
    lastDay.setDate(lastDay.getDate() - 1);
    return {
      day: lastDay > firstDay ? `${formatDay(firstDay)} to ${formatDay(lastDay)}` : formatDay(firstDay),
      time: "all day",
    };
  }
  const start = new Date(start_ts);
  const end = new Date(end_ts);
  const endsSameDay = toCalendarDate(start) === toCalendarDate(end);
  return {
    day: formatDay(start),
    time: `${formatClockTime(start)}-${endsSameDay ? "" : `${formatDay(end)} `}${formatClockTime(end)}`,
  };
}
