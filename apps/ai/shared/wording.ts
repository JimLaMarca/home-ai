/**
 * @returns like "1 PM" or "1:30 PM"
 */
export function formatClockTime(date: Date): string {
  return date.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }).replace(":00", "");
}

/**
 * @returns like "Mon, Tue and Wed"
 */
export function joinWords(words: string[]): string {
  return words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
}
