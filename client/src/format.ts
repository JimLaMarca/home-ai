// Small display helpers shared by components.

export function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

/** "Dec 19 21:30:47" */
export function formatDateTime(iso: string | null): string {
  if (!iso) return "?";
  const d = new Date(iso);
  const date = d.toLocaleDateString([], { month: "short", day: "numeric" });
  return `${date} ${formatClock(d)}`;
}

/** "21:30:47.197" */
export function formatTimeMs(iso: string | undefined): string {
  if (!iso) return "?";
  const d = new Date(iso);
  return `${formatClock(d)}.${String(d.getMilliseconds()).padStart(3, "0")}`;
}

function formatClock(d: Date): string {
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
}

export function shortRunId(runId: string): string {
  return runId.slice(-8);
}
