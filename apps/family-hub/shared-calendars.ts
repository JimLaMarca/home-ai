import { dropCopies, formatName, pickDays, type CalendarEvent } from "../../src/calendars/calendar-event.ts";
import type { PersonalCalendars } from "../../src/calendars/personal-calendars.ts";

/**
 * One for each person, in order. The family calendar is blue.
 */
const COLORS = ["#B388FF", "#FFB74D", "#81C784", "#F06292", "#FFF176"];
const HOLIDAYS_COLOR = "#90A4AE";
const HOME_PAGE_DAYS = 14;
const MAX_DAYS = 400;

type CalendarBlock = { events: CalendarEvent[]; status: { ok: boolean; degraded?: boolean; error?: string } };

/**
 * The replies with a calendar in them: Family Hub's main page, and its calendar page.
 */
export const CALENDAR_PATHS = ["/api/hub", "/api/calendar"];

/**
 * Adds the calendars people chose to show, and the holidays, to one of Family Hub's replies, so turning one on or off works
 * right away, and its private link stays out of Family Hub.
 *
 * @param body Family Hub's reply
 * @param url what was asked for
 */
export async function addSharedCalendars(
  body: unknown,
  url: URL,
  calendars: PersonalCalendars,
  now = new Date(),
): Promise<unknown> {
  const shared = await calendars.readVisibleTo(null);
  if (shared.length === 0) return body;

  const isHomePage = url.pathname === "/api/hub";
  const block = (isHomePage ? (body as { calendar: CalendarBlock }).calendar : body) as CalendarBlock;
  const readDays = (name: string, fallback: number) => Number(url.searchParams.get(name) ?? fallback);
  const firstDay = getDay(now, isHomePage ? 0 : -readDays("past", 0));
  const lastDay = getDay(now, isHomePage ? HOME_PAGE_DAYS : readDays("days", MAX_DAYS));

  const events = [...block.events];
  for (const [index, { username, events: ownEvents }] of shared.entries()) {
    const owner =
      username === null
        ? { calendar_id: "holidays", label: "Holidays", color: HOLIDAYS_COLOR }
        : { calendar_id: `person:${username}`, label: formatName(username), color: COLORS[index % COLORS.length] };
    const look = { ...owner, color_id: null, event_color: null, updated: null };
    events.push(
      ...dropCopies(pickDays(ownEvents, firstDay, lastDay), events).map((event) => ({
        ...event,
        ...look,
        id: `${look.calendar_id}/${event.id}`,
      })),
    );
  }
  events.sort((first, second) => first.start_ts.localeCompare(second.start_ts));
  const changedBlock = {
    ...block,
    events,
    status: combineStatus(
      block.status,
      shared.some(({ isBehind }) => isBehind),
    ),
  };
  return isHomePage ? { ...(body as object), calendar: changedBlock } : changedBlock;
}

/**
 * Family Hub shows "degraded" as a note that a calendar may be behind.
 */
function combineStatus(status: CalendarBlock["status"], isBehind: boolean): CalendarBlock["status"] {
  if (isBehind) return status.ok ? { ...status, degraded: true } : status;
  return status.error === "not configured" ? { ok: true } : status;
}

function getDay(now: Date, daysFromNow: number): string {
  const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() + daysFromNow);
  return [day.getFullYear(), day.getMonth() + 1, day.getDate()].map((part) => String(part).padStart(2, "0")).join("-");
}
