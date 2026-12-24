import { z } from "zod";
import { defineTool, type ToolDefinition } from "../harness/define-tool.ts";
import { ToolError } from "../shared/tool-error.ts";

/**
 * get_time: the current date and time, in the user's time zone or a named one. The model has no clock, so
 * without this it guesses.
 */
export function createGetTimeTool(): ToolDefinition {
  return defineTool({
    name: "get_time",
    description:
      "Get the current date and time. Use it whenever the answer depends on today's date or the " +
      `current time; you do not know them otherwise. Defaults to the user's time zone (${getSystemTimeZone()}).`,
    access: "everyone",
    haiku: "always",
    changesThings: false,
    failure: "Couldn't get the time",
    input: {
      timeZone: z
        .string()
        .optional()
        .describe("IANA time zone name, e.g. 'Asia/Tokyo'. Omit for the user's own time zone."),
    },
    run: ({ timeZone }) => JSON.stringify(describeTime(new Date(), timeZone)),
  });
}

export class TimeZoneError extends ToolError {}

export type TimeInfo = {
  /**
   * IANA name, like "America/New_York"
   */
  timeZone: string;
  /**
   * readable, like "Saturday, December 19, 2026 at 8:51:35 PM EST"
   */
  local: string;
  /**
   * like "-05:00"
   */
  utcOffset: string;
  /**
   * ISO 8601, in UTC
   */
  utc: string;
};

/**
 * The zone this machine is set to, e.g. "America/New_York".
 */
export function getSystemTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/**
 * Describes a moment in a time zone.
 *
 * @param now the moment to describe (a parameter, not the clock, so tests can pass a fixed time)
 * @param timeZone an IANA name; defaults to this machine's zone
 * @throws TimeZoneError if the zone name isn't one it knows
 *
 * @returns the zone, a readable local time, the UTC offset, and the time in UTC
 */
export function describeTime(now: Date, timeZone: string = getSystemTimeZone()): TimeInfo {
  let local: string;
  try {
    // Throws RangeError for a zone name it doesn't know, which is our validation.
    local = new Intl.DateTimeFormat("en-US", { timeZone, dateStyle: "full", timeStyle: "long" }).format(now);
  } catch {
    throw new TimeZoneError(
      `Unknown time zone "${timeZone}". Use an IANA name such as "America/New_York" or "Europe/London".`,
    );
  }

  // "longOffset" gives "GMT-05:00", or plain "GMT" for UTC itself.
  const offsetPart = new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "longOffset" })
    .formatToParts(now)
    .find((part) => part.type === "timeZoneName")?.value;
  const utcOffset = offsetPart && offsetPart !== "GMT" ? offsetPart.replace("GMT", "") : "+00:00";

  return { timeZone, local, utcOffset, utc: now.toISOString() };
}
