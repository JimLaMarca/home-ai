import { stripVTControlCharacters } from "node:util";

const MAX_LINES = 200;

/**
 * Splits a log into lines and keeps the newest ones, without colors and empty lines.
 *
 * @param checkPath the page we ask for to see if the app is running. Those requests are left out when they went fine,
 *   since there are so many of them that nothing else would be left.
 */
export function pickNewestLines(text: string, checkPath?: string): string[] {
  const isCheck = (line: string) => checkPath !== undefined && line.includes(checkPath) && /\b200\b/.test(line);
  const lines = stripVTControlCharacters(text).split(/\r?\n/);
  return lines.filter((line) => line.trim() && !isCheck(line)).slice(-MAX_LINES);
}

/**
 * @returns like "2026-12-29 21:48:31", in this computer's own time zone
 */
export function formatLogTime(date: Date): string {
  return date.toLocaleString("sv-SE"); // Sweden writes it like that
}
