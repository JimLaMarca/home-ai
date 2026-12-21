/**
 * "1 question", "3 questions"
 */
export function pluralize(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

/**
 * Formats a timestamp like "Dec 19 21:30:47".
 *
 * @param isoTime an ISO timestamp, or null when there isn't one
 * @returns the formatted time, or "?" when there's no timestamp
 */
export function formatDateTime(isoTime: string | null): string {
  if (!isoTime) return "?";
  const date = new Date(isoTime);
  const day = date.toLocaleDateString([], { month: "short", day: "numeric" });
  return `${day} ${formatClockTime(date)}`;
}

/**
 * Formats a timestamp like "21:30:47.197", down to the millisecond, for log lines.
 *
 * @param isoTime an ISO timestamp, or undefined when the event doesn't have one
 * @returns the formatted time, or "?" when there's no timestamp
 */
export function formatTimeWithMs(isoTime: string | undefined): string {
  if (!isoTime) return "?";
  const date = new Date(isoTime);
  const milliseconds = String(date.getMilliseconds()).padStart(3, "0");
  return `${formatClockTime(date)}.${milliseconds}`;
}

function formatClockTime(date: Date): string {
  return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
}

/**
 * The last 8 characters of a run ID, which is enough to tell runs apart on screen.
 */
export function getShortRunId(runId: string): string {
  return runId.slice(-8);
}
