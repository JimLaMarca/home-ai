import { formatClockTime, joinWords } from "./wording.ts";

export type ForecastDay = {
  /**
   * Like "2026-12-29"
   */
  date: string;
  isToday: boolean;
  conditions: string;
  high: number;
  low: number;
  /**
   * The chance of rain or snow, in percent, or null if it isn't known
   */
  chance: number | null;
  rainInches: number;
  snowInches: number;
  gusts: number;
  /**
   * The first and last hour with rain or snow, from 0 to 24, or null on a dry day
   */
  wetHours: { from: number; to: number } | null;
};
export type WeatherAlert = {
  event: string;
  effective: string | null;
  onset: string | null;
  ends: string | null;
  expires: string | null;
};

const STRONG_GUSTS_MPH = 35;

/**
 * Sums up the forecast, like "Rain today, Snow Sun (4 in). Highs 28 to 41, lows 12 to 30."
 *
 * @param days starting with today
 */
export function describeForecast(days: ForecastDay[]): string {
  const daysByWeather = new Map<string, string[]>();
  for (const day of days.filter(isWet)) {
    const snowAmount = day.snowInches >= 0.5 ? ` (${formatInches(day.snowInches)})` : "";
    const dayName = `${day.isToday ? "today" : formatDay(day.date, days.length > 7)}${snowAmount}`;
    daysByWeather.set(day.conditions, [...(daysByWeather.get(day.conditions) ?? []), dayName]);
  }
  const wetDays = [...daysByWeather].map(([weather, dayNames]) => `${weather} ${joinWords(dayNames)}`);
  const summary = wetDays.length > 0 ? wetDays.join(", ") : "No rain or snow in the forecast";
  return `${summary}. Highs ${describeRange(days.map((day) => day.high))}, lows ${describeRange(days.map((day) => day.low))}.`;
}

/**
 * Writes out one day, like "Tue, Dec 29: Snow, high 30, low 15. 4.5 in of snow, 80% chance, between 2 PM and 10 PM."
 */
export function describeDay(day: ForecastDay): string {
  const name = `${formatDay(day.date, true)}${day.isToday ? " (today)" : ""}`;
  const amounts = [
    ...(day.snowInches >= 0.1 ? [`${formatInches(day.snowInches)} of snow`] : []),
    ...(day.rainInches >= 0.01
      ? [day.rainInches < 0.05 ? "barely any rain" : `${formatInches(day.rainInches)} of rain`]
      : []),
  ];
  const hours = day.wetHours ? describeHours(day.wetHours) : "";
  const chance = day.chance === null ? "" : `, ${day.chance}% chance`;
  const wetPart = amounts.length > 0 ? ` ${amounts.join(" and ")}${chance}${hours}.` : " No rain or snow.";
  const wind = day.gusts >= STRONG_GUSTS_MPH ? ` Gusts up to ${Math.round(day.gusts)} mph.` : "";
  return `${name}: ${day.conditions}, high ${Math.round(day.high)}, low ${Math.round(day.low)}.${wetPart}${wind}`;
}

function describeHours({ from, to }: { from: number; to: number }): string {
  if (from === 0 && to === 24) return ", on and off all day";
  if (from === 0) return `, until ${formatHour(to)}`;
  return to === 24 ? `, from ${formatHour(from)} on` : `, between ${formatHour(from)} and ${formatHour(to)}`;
}

function isWet({ rainInches, snowInches }: ForecastDay): boolean {
  return rainInches >= 0.01 || snowInches >= 0.1;
}

function formatDay(date: string, withDate: boolean): string {
  const noon = new Date(`${date}T12:00:00`);
  return noon.toLocaleDateString(
    "en-US",
    withDate ? { weekday: "short", month: "short", day: "numeric" } : { weekday: "short" },
  );
}

function formatInches(inches: number): string {
  return `${inches >= 0.95 ? Number(inches.toFixed(1)) : Number(inches.toFixed(2))} in`;
}

function formatHour(hour: number): string {
  return formatClockTime(new Date(2000, 0, 1, hour));
}

/**
 * Writes an alert with its times, like "Flood Watch: Thu 7 AM to Fri 1 AM", or "until Fri 1 AM" once
 * it has started.
 */
export function describeAlert({ event, effective, onset, ends, expires }: WeatherAlert, now: Date): string {
  const start = readDate(onset ?? effective);
  const end = readDate(ends ?? expires); // "expires" is when the notice runs out, for alerts without an end
  const startText = start && start > now ? formatDayAndTime(start) : "";
  const endText = end ? formatDayAndTime(end) : "";
  if (start && end && startText) {
    const isSameDay = start.toDateString() === end.toDateString();
    return `${event}: ${startText} to ${isSameDay ? formatClockTime(end) : endText}`;
  }
  if (endText) return `${event}: until ${endText}`;
  return startText ? `${event}: from ${startText}` : event;
}

function readDate(text: string | null | undefined): Date | null {
  const date = new Date(text ?? "");
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * @returns like "Thu 1 PM" or "Thu 1:30 PM"
 */
function formatDayAndTime(date: Date): string {
  return `${date.toLocaleDateString("en-US", { weekday: "short" })} ${formatClockTime(date)}`;
}

function describeRange(temperatures: number[]): string {
  const lowest = Math.round(Math.min(...temperatures));
  const highest = Math.round(Math.max(...temperatures));
  return lowest === highest ? `${lowest}` : `${lowest} to ${highest}`;
}
