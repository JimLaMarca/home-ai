import type { JobDetails } from "../../../../api/protocol.ts";

export type Weekday = JobDetails["days"][number];

export const WEEKDAYS: Weekday[] = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/**
 * Writes when a job goes out, like "Every Monday at 7:00 AM" or "Once, on Friday, January 1 at 7:00 AM".
 */
export function describeSchedule({ days, date, time }: Pick<JobDetails, "days" | "date" | "time">): string {
  const moment = new Date(`${date ?? "2000-01-01"}T${time}:00`);
  const clockTime = moment.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  if (date)
    return `Once, on ${moment.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })} at ${clockTime}`;
  return `${days.length === WEEKDAYS.length ? "Every day" : `Every ${days.join(", ")}`} at ${clockTime}`;
}
