import { formatClockTime } from "./wording.ts";

export type TimedEvent = { title: string; start: Date; end: Date };

/**
 * Events this long are usually a backdrop, like "No School 9 AM-4 PM", and would clash with
 * everything else that day.
 */
const BACKDROP_HOURS = 6;

/**
 * Finds events that overlap. One that starts right when another ends is fine.
 *
 * @param withDates adds the date to the day, for when the same weekday comes more than once
 * @returns a line for each pair, like "Wed: Dinner (5 PM-7 PM) and Swim (6 PM-6:30 PM)"
 */
export function findConflicts(events: TimedEvent[], withDates = false): string[] {
  const shortEvents = events
    .filter(({ start, end }) => end.getTime() - start.getTime() < BACKDROP_HOURS * 60 * 60 * 1000)
    .sort((first, second) => first.start.getTime() - second.start.getTime());
  return shortEvents.flatMap((event, index) =>
    shortEvents
      .slice(index + 1)
      .filter((later) => later.start < event.end && !isSameEvent(event, later))
      .map((later) => {
        const day = later.start.toLocaleDateString(
          "en-US",
          withDates ? { weekday: "short", month: "short", day: "numeric" } : { weekday: "short" },
        );
        return `${day}: ${describeEvent(event)} and ${describeEvent(later)}`;
      }),
  );
}

/**
 * The same event can be on the calendar twice, like when you both added it.
 */
function isSameEvent(first: TimedEvent, second: TimedEvent): boolean {
  return (
    first.title.trim().toLowerCase() === second.title.trim().toLowerCase() &&
    first.start.getTime() === second.start.getTime()
  );
}

function describeEvent({ title, start, end }: TimedEvent): string {
  return `${title} (${formatClockTime(start)}-${formatClockTime(end)})`;
}
