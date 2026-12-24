/**
 * @param isoTime like "2026-12-30T14:00:00Z"
 * @returns like "Dec 30, 2026"
 */
export function formatDay(isoTime: string): string {
  return new Date(isoTime).toLocaleDateString("en-US", { dateStyle: "medium" });
}
