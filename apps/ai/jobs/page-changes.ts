import { createHash } from "node:crypto";
import { diffArrays } from "diff";

/**
 * What a job remembers about a page it read: a short code for each line, not the text. That's a few KB a page.
 */
export type RememberedPage = {
  readAt: number;
  /**
   * The page's lines, in order
   */
  lines: string[];
};

/**
 * The most lines to remember. Even a long page has a few hundred.
 */
const MAX_LINES = 2000;
const PAGE_TEXT_TITLE = "## Page text";

/**
 * Finds what's new on a page since last time.
 *
 * @param report the page, as fetch_page gives it
 * @returns the new lines ("" when there are none), and what to remember for next time
 */
export function findPageChanges(
  report: string,
  earlier: RememberedPage | undefined,
  now: Date,
): { newText: string; page: RememberedPage } {
  const start = report.indexOf(PAGE_TEXT_TITLE);
  const lines = report
    .slice(start === -1 ? 0 : start + PAGE_TEXT_TITLE.length)
    .split("\n")
    .filter((line) => line.trim() !== "")
    .slice(0, MAX_LINES);
  const codes = lines.map(getLineCode);
  const page = { readAt: now.getTime(), lines: codes };
  if (!earlier) return { newText: lines.join("\n"), page };

  const earlierCodes = new Set(earlier.lines);
  const newLines = groupAddedLines(earlier.lines, codes)
    .filter((group) => group.some((index) => !earlierCodes.has(codes[index]!)))
    .flat()
    .filter((index) => !(earlierCodes.has(codes[index]!) && lines[index]!.includes("](http"))); // an old post that moved next to a new one
  return { newText: newLines.map((index) => lines[index]).join("\n"), page };
}

/**
 * A short code for a line, the same when only its place, bullet or age changed ("2 days ago").
 */
function getLineCode(line: string): string {
  const text = line
    .toLowerCase()
    .replace(/^\s*(?:(?:[-*+]|\d+\.|#+)\s+)*/, "")
    .replace(/\b(?:\d+|an?) (?:second|minute|min|hour|hr|day|week|month|year)s? ago\b|\byesterday\b|\bjust now\b/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return createHash("sha256").update(text).digest("hex").slice(0, 12);
}

/**
 * Compares two lists of lines in order, so a second "$25" next to a new donor counts as new too.
 *
 * @returns the positions of the added lines, with ones right after each other in a group
 */
function groupAddedLines(before: string[], after: string[]): number[][] {
  let position = 0;
  const groups: number[][] = [];
  for (const { added, removed, count } of diffArrays(before, after)) {
    if (removed) continue;
    if (added) groups.push(Array.from({ length: count }, (_, offset) => position + offset));
    position += count;
  }
  return groups;
}
