/**
 * One event on one date, in the same shape Family Hub uses. Something that repeats has one for each time.
 */
export type CalendarEvent = {
  id: string;
  title: string;
  /**
   * Local time with its offset, like "2026-12-24T14:00:00-05:00". An all-day event has just the date.
   */
  start_ts: string;
  /**
   * An all-day event ends on the day after its last one.
   */
  end_ts: string;
  all_day: 0 | 1;
  location: string;
  description: string;
};

/**
 * One person's calendar, or the holidays when username is null. isShared means they put it on Family Hub, where everyone sees it. isBehind means it
 * couldn't be updated, so some events may be missing or old.
 */
export type PersonCalendar = { username: string | null; isShared: boolean; events: CalendarEvent[]; isBehind: boolean };

/**
 * Usernames are lowercase, like "jim".
 */
export function formatName(username: string): string {
  return username.charAt(0).toUpperCase() + username.slice(1);
}

type EventTimes = Pick<CalendarEvent, "title" | "start_ts" | "end_ts"> & { all_day: number };

/**
 * Leaves out someone's own events that are on the family calendar too, like one they invited the family to.
 */
export function dropCopies<Event extends EventTimes>(ownEvents: Event[], familyEvents: EventTimes[]): Event[] {
  const describe = ({ title, start_ts, end_ts, all_day }: EventTimes) =>
    [
      title.trim().toLowerCase(),
      ...[start_ts, end_ts].map((time) => (all_day ? time.slice(0, 10) : new Date(time).getTime())),
    ].join("|");
  const familyKeys = new Set(familyEvents.map(describe));
  return ownEvents.filter((event) => !familyKeys.has(describe(event)));
}

/**
 * Picks the events that are on at some point between two days, like "2026-12-24", both included.
 */
export function pickDays<Event extends EventTimes>(events: Event[], firstDay: string, lastDay: string): Event[] {
  return events.filter(({ start_ts, end_ts, all_day }) => {
    // Ending at midnight means the day before was the last one.
    const endsAtMidnight = all_day === 1 || end_ts.slice(11, 16) === "00:00";
    const endDay = end_ts.slice(0, 10);
    const isOver = endsAtMidnight && endDay > start_ts.slice(0, 10) ? endDay <= firstDay : endDay < firstDay;
    return !isOver && start_ts.slice(0, 10) <= lastDay;
  });
}
