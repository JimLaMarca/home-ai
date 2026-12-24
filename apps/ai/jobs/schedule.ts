import { toCalendarDate } from "../shared/calendar-date.ts";
import type { JobProgress } from "./job-files.ts";
import { WEEKDAYS, type Job } from "./job.ts";

const HOUR_MS = 60 * 60_000;

/**
 * How late a message may still go out, when the Mac was asleep or home-ai was off at its time.
 */
const LATEST_MS = 4 * HOUR_MS;
export const MAX_TRIES = 3;
const RETRY_AFTER_MS = 5 * 60_000;

/**
 * Works out whether a job should send something now.
 *
 * @returns the time it was meant to go out, in milliseconds, or null if there's nothing to do
 */
export function findDueTime(job: Job, progress: JobProgress | undefined, now: Date): number | null {
  const dueTimes = [getTodaysTime(job, now), job.sendNowAt ?? null].filter((time) => time !== null);
  // The newest first, so "send it now" also counts for a scheduled one that hasn't gone out yet.
  for (const dueTime of dueTimes.sort((first, second) => second - first)) {
    if (now.getTime() < dueTime || now.getTime() - dueTime > LATEST_MS) continue;
    if (progress && progress.sendTime > dueTime) return null;
    if (progress?.sendTime !== dueTime) return dueTime;
    const isDone = job.sendTo.every((name) => progress.sentTo.includes(name));
    const canRetry = progress.tries < MAX_TRIES && now.getTime() - progress.lastTryAt >= RETRY_AFTER_MS;
    return !isDone && canRetry ? dueTime : null;
  }
  return null;
}

/**
 * Works out when a job goes out next on its schedule, not counting "send it now".
 */
export function findNextTime(job: Job, now: Date): number | null {
  if (job.date) {
    const time = getTimeOn(new Date(`${job.date}T12:00:00`), job);
    return time !== null && time > now.getTime() ? time : null;
  }
  for (let daysAhead = 0; daysAhead <= 7; daysAhead++) {
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() + daysAhead);
    const time = getTimeOn(day, job);
    if (time !== null && time > now.getTime()) return time;
  }
  return null;
}

/**
 * When the job is meant to go out today, or null if today isn't one of its days. A time that had
 * already passed when the job was set up doesn't count.
 */
function getTodaysTime(job: Job, now: Date): number | null {
  const time = getTimeOn(now, job);
  return time !== null && time > job.scheduledAt ? time : null;
}

/**
 * @returns when the job goes out on that day, or null if it's not one of its days
 */
function getTimeOn(day: Date, job: Job): number | null {
  const goesOut = job.date ? job.date === toCalendarDate(day) : job.days.includes(WEEKDAYS[day.getDay()]!);
  if (!goesOut) return null;
  const [hours, minutes] = job.time.split(":").map(Number);
  return new Date(day.getFullYear(), day.getMonth(), day.getDate(), hours, minutes).getTime();
}
