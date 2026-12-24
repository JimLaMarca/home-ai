import { z } from "zod";
import { describeCalendarDate, parseCalendarDate } from "../shared/calendar-date.ts";

export const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;
export type Weekday = (typeof WEEKDAYS)[number];

/**
 * Something that home-ai writes and texts on a schedule, like the weekly briefing.
 */
export type Job = {
  /**
   * Also how people refer to it. No two jobs have the same one.
   */
  name: string;
  /**
   * The days it goes out every week. Empty for a one-time text, which has a date instead.
   */
  days: Weekday[];
  /**
   * The day a one-time text goes out, like "2027-01-01"
   */
  date?: string;
  /**
   * When to send it, like "07:00"
   */
  time: string;
  /**
   * What to write, in the person's own words, like a message to the AI. The model looks up what it needs.
   */
  instructions: string;
  /**
   * What to put in only the next one. A note stops counting once a message has gone out after it.
   */
  nextTimeOnly: { text: string; addedAt: number }[];
  /**
   * Names from HOME_AI_TEXT_PEOPLE
   */
  sendTo: string[];
  /**
   * When its day or time was last set. A job never runs for a time that had already passed by then.
   */
  scheduledAt: number;
  /**
   * When someone last asked to send it right away
   */
  sendNowAt?: number;
};

/**
 * A job the way the Jobs tab shows it. The times are in milliseconds.
 */
export type JobDetails = Omit<Job, "date" | "nextTimeOnly" | "scheduledAt" | "sendNowAt"> & {
  date: string | null;
  nextTimeOnly: string[];
  lastSentAt: number | null;
  nextSendAt: number | null;
};

export const timeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use a 24-hour time like 07:00 or 18:30");

export const dateSchema = z
  .string()
  .refine((text) => parseCalendarDate(text) !== null, "Use a real date like 2027-01-01");

/**
 * Checks a job read from the file, in case it was edited by hand.
 */
export const jobSchema = z.object({
  name: z.string().min(1),
  days: z.array(z.enum(WEEKDAYS)),
  date: dateSchema.optional(),
  time: timeSchema,
  instructions: z.string().min(1),
  nextTimeOnly: z.array(z.object({ text: z.string(), addedAt: z.number() })),
  sendTo: z.array(z.string()).min(1),
  scheduledAt: z.number(),
  sendNowAt: z.number().optional(),
});

/**
 * Whether two names mean the same job or person. People don't bother with capitals.
 */
export function isSameName(first: string, second: string): boolean {
  return first.trim().toLowerCase() === second.trim().toLowerCase();
}

/**
 * Writes out everything a job does, one thing per line. The approval card compares these lines.
 */
export function describeJob(job: Job): string[] {
  const time = new Date(`2000-01-01T${job.time}:00`).toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
  });
  const days = job.date
    ? `Once, on ${describeCalendarDate(job.date)}`
    : job.days.length === 7
      ? "Every day"
      : `Every ${job.days.join(", ")}`;
  return [
    `Name: ${job.name}`,
    `When: ${days} at ${time}`,
    `Texts: ${job.sendTo.join(", ")}`,
    "Instructions:",
    ...job.instructions.split("\n").filter((line) => line.trim()),
    ...job.nextTimeOnly.map((note) => `Next time only: ${note.text}`),
  ];
}
