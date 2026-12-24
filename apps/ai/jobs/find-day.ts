import { parseCalendarDate, toCalendarDate } from "../shared/calendar-date.ts";
import { WEEKDAYS } from "./job.ts";

/**
 * Works out which day someone means, since the model gets that wrong. It knows "today", "tomorrow",
 * "Friday" (the first one coming up), "next Friday" (the one in next week, which starts on Monday) and
 * dates like "2027-01-15".
 *
 * @returns the date, like "2027-01-15", or null if it isn't clear
 */
export function findDay(text: string, now: Date): string | null {
  const words = text.trim().toLowerCase();
  if (parseCalendarDate(words)) return words;
  const addDays = (days: number) => toCalendarDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() + days));
  if (words === "today") return addDays(0);
  if (words === "tomorrow") return addDays(1);

  const [, next, dayName] = /^(?:(next)|this|on)?\s*([a-z]+)$/.exec(words) ?? [];
  const weekday = WEEKDAYS.findIndex((day) => day.toLowerCase() === dayName);
  if (weekday === -1) return null;
  if (!next) return addDays((weekday - now.getDay() + 7) % 7);
  const daysSinceMonday = (day: number) => (day + 6) % 7;
  return addDays(7 - daysSinceMonday(now.getDay()) + daysSinceMonday(weekday));
}
