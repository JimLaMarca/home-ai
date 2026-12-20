// get_time: the current date and time, in the user's time zone or a named one.
//
// Why a tool at all? The model has no clock. Its sense of "now" is its training data, so asked
// the time it will guess (or confidently invent) one. A tool gives it the real value.
// describeTime takes `now` as a parameter so tests can pass a fixed time.

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

export function registerGetTime(server: McpServer): void {
  server.registerTool(
    "get_time",
    {
      // The description is the model's only guide to when and how to use the tool, so say both.
      description:
        "Get the current date and time. Use it whenever the answer depends on today's date or the " +
        `current time; you do not know them otherwise. Defaults to the user's time zone (${systemTimeZone()}).`,
      inputSchema: {
        timeZone: z
          .string()
          .optional()
          .describe("IANA time zone name, e.g. 'Asia/Tokyo'. Omit for the user's own time zone."),
      },
    },
    async ({ timeZone }) => {
      try {
        const info = describeTime(new Date(), timeZone);
        // JSON is easy for the model to read field by field.
        return { content: [{ type: "text", text: JSON.stringify(info) }] };
      } catch (err) {
        const message = err instanceof TimeZoneError ? err.message : `get_time failed: ${String(err)}`;
        return { content: [{ type: "text", text: message }], isError: true };
      }
    },
  );
}

export class TimeZoneError extends Error {}

export type TimeInfo = {
  timeZone: string; // IANA name, e.g. "America/New_York"
  local: string; // human-readable, e.g. "Saturday, December 19, 2026 at 8:51:35 PM EST"
  utcOffset: string; // e.g. "-05:00"
  utc: string; // ISO 8601 in UTC
};

/** The zone this machine is set to, e.g. "America/New_York". */
export function systemTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

export function describeTime(now: Date, timeZone: string = systemTimeZone()): TimeInfo {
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
    .find((p) => p.type === "timeZoneName")?.value;
  const utcOffset = offsetPart && offsetPart !== "GMT" ? offsetPart.replace("GMT", "") : "+00:00";

  return { timeZone, local, utcOffset, utc: now.toISOString() };
}
