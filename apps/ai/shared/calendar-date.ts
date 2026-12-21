// Calendar dates like "2026-12-25", used by the tools, the approval card and the terminal chat.
// They're plain days with no time zone, so they're read as noon to stay on the same day anywhere.

/**
 * Reads a date like "2026-12-25".
 *
 * @returns noon on that day, or null if it isn't a real date
 */
export function parseCalendarDate(text: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!match) return null;
  const [year, month, day] = match.slice(1).map(Number) as [number, number, number];
  const date = new Date(year, month - 1, day, 12);
  const isRealDay = date.getMonth() === month - 1 && date.getDate() === day; // February 30 would roll over
  return isRealDay ? date : null;
}

/**
 * Writes a date with its weekday, like "Friday, December 25, 2026", so a wrong day is easy to spot.
 * Anything that isn't a date comes back unchanged.
 */
export function describeCalendarDate(text: string): string {
  const date = parseCalendarDate(text);
  if (!date) return text;
  return date.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" });
}

/**
 * The day a moment falls on here, like "2026-12-25".
 */
export function toCalendarDate(moment: Date): string {
  const month = String(moment.getMonth() + 1).padStart(2, "0");
  const day = String(moment.getDate()).padStart(2, "0");
  return `${moment.getFullYear()}-${month}-${day}`;
}
