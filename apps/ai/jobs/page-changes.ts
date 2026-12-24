import { createHash } from "node:crypto";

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
  // matches[row][column] is how many lines the rest of both lists have in common, in order.
  const matches = Array.from({ length: before.length + 1 }, () => new Uint16Array(after.length + 1));
  for (let row = before.length - 1; row >= 0; row--) {
    for (let column = after.length - 1; column >= 0; column--) {
      matches[row]![column] =
        before[row] === after[column]
          ? matches[row + 1]![column + 1]! + 1
          : Math.max(matches[row + 1]![column]!, matches[row]![column + 1]!);
    }
  }

  const groups: number[][] = [];
  let row = 0;
  for (let column = 0; column < after.length; column++) {
    while (
      row < before.length &&
      before[row] !== after[column] &&
      matches[row + 1]![column]! >= matches[row]![column + 1]!
    )
      row++;
    const isKept = row < before.length && before[row] === after[column];
    if (isKept) {
      row++;
      continue;
    }
    const group = groups.at(-1);
    if (group && group.at(-1) === column - 1) group.push(column);
    else groups.push([column]);
  }
  return groups;
}
