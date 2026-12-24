import ICAL from "ical.js";
import type { CalendarEvent } from "./calendar-event.ts";

/**
 * How many dates to work out for all repeating events together, so one calendar can't keep home-ai busy. That's
 * about a second of work, and enough for 40 events that repeated every day for 10 years.
 */
const MAX_REPEATS = 150_000;
const MAX_EVENTS = 10_000;

/**
 * Reads a calendar file (iCal format), and works out each date of the events that repeat.
 *
 * @param from,to the time to get events for
 * @throws if it isn't a calendar
 */
export function readIcs(text: string, from: Date, to: Date): CalendarEvent[] {
  const calendar = new ICAL.Component(ICAL.parse(text) as unknown[]);
  if (calendar.name !== "vcalendar") throw new Error("not a calendar");
  const ownerEmail = findOwnerEmail(calendar);
  const [mainEvents, changedDates] = splitEvents(calendar.getAllSubcomponents("vevent"));

  const events: CalendarEvent[] = [];
  const addEvent = (item: ICAL.Event, start: ICAL.Time, end: ICAL.Time) => {
    if (events.length >= MAX_EVENTS || end.toJSDate() < from || start.toJSDate() > to) return;
    if (!isCancelled(item.component) && !hasDeclined(item.component, ownerEmail))
      events.push(buildEvent(item, start, end));
  };

  let repeatsLeft = MAX_REPEATS;
  for (const component of mainEvents) {
    if (!component.hasProperty("dtstart")) continue;
    const uid = String(component.getFirstPropertyValue("uid") ?? "");
    const event = new ICAL.Event(component, { strictExceptions: false, exceptions: changedDates.get(uid) ?? [] });
    changedDates.delete(uid);
    if (!event.isRecurring()) {
      addEvent(event, event.startDate, event.endDate);
      continue;
    }
    if (repeatsTooOften(component)) continue;
    const dates = event.iterator();
    while (repeatsLeft-- > 0) {
      const date = dates.next();
      if (!date || date.toJSDate() > to) break;
      const { item, startDate, endDate } = event.getOccurrenceDetails(date);
      addEvent(item, startDate, endDate);
    }
  }
  // Someone invited to just one date of a repeating event only has that date.
  for (const component of [...changedDates.values()].flat()) {
    const event = new ICAL.Event(component, { strictExceptions: false, exceptions: [] });
    addEvent(event, event.startDate, event.endDate);
  }
  return events;
}

/**
 * Nobody has an event every second or minute. Only broken or harmful calendars do.
 */
function repeatsTooOften(component: ICAL.Component): boolean {
  return component.getAllProperties("rrule").some((rule) => {
    const { freq } = rule.getFirstValue() as ICAL.Recur;
    return freq === "SECONDLY" || freq === "MINUTELY";
  });
}

/**
 * @returns the calendar's own name, like "Work" or an email address; "" if it has none
 */
export function readCalendarName(text: string): string {
  const calendar = new ICAL.Component(ICAL.parse(text) as unknown[]);
  return String(calendar.getFirstPropertyValue("x-wr-calname") ?? "").trim();
}

/**
 * Splits off the changed dates of repeating events, like a practice that moved once.
 *
 * @returns the normal events, and the changed dates by their event's ID
 */
function splitEvents(components: ICAL.Component[]): [ICAL.Component[], Map<string, ICAL.Component[]>] {
  const changedDates = new Map<string, ICAL.Component[]>();
  const mainEvents = components.filter((component) => {
    if (!component.hasProperty("recurrence-id")) return true;
    const uid = String(component.getFirstPropertyValue("uid") ?? "");
    changedDates.set(uid, [...(changedDates.get(uid) ?? []), component]);
    return false;
  });
  return [mainEvents, changedDates];
}

/**
 * Google names someone's main calendar after their email address, which tells which invites are theirs.
 */
function findOwnerEmail(calendar: ICAL.Component): string | null {
  const name = String(calendar.getFirstPropertyValue("x-wr-calname") ?? "")
    .trim()
    .toLowerCase();
  return name.includes("@") ? name : null;
}

function isCancelled(component: ICAL.Component): boolean {
  return String(component.getFirstPropertyValue("status") ?? "").toUpperCase() === "CANCELLED";
}

function hasDeclined(component: ICAL.Component, ownerEmail: string | null): boolean {
  if (!ownerEmail) return false;
  return component.getAllProperties("attendee").some((attendee) => {
    const email = String(attendee.getFirstValue())
      .toLowerCase()
      .replace(/^mailto:/, "");
    return email === ownerEmail && String(attendee.getParameter("partstat") ?? "").toUpperCase() === "DECLINED";
  });
}

function buildEvent(item: ICAL.Event, start: ICAL.Time, end: ICAL.Time): CalendarEvent {
  const startText = formatTime(start);
  return {
    id: `own/${item.uid}/${startText}`,
    title: item.summary || "(no title)",
    start_ts: startText,
    end_ts: formatTime(end),
    all_day: start.isDate ? 1 : 0,
    location: item.location ?? "",
    description: item.description ?? "",
  };
}

/**
 * @returns local time with its offset, or just the date for an all-day event
 */
function formatTime(time: ICAL.Time): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  if (time.isDate) return `${time.year}-${pad(time.month)}-${pad(time.day)}`;
  const date = time.toJSDate();
  const offsetMinutes = -date.getTimezoneOffset();
  const offset = `${offsetMinutes < 0 ? "-" : "+"}${pad(Math.floor(Math.abs(offsetMinutes) / 60))}:${pad(Math.abs(offsetMinutes) % 60)}`;
  const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  return `${day}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}${offset}`;
}
