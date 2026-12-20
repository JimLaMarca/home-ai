// Reads the JSONL run logs for the web UI's Logs tab.
//
// Log IDs come from the browser, so they are checked against a strict pattern before they go
// anywhere near a file path. That pattern can't contain "/" or "..", so no ID can name a file
// outside the logs folder.

import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import type { LogEvent, LogSummary } from "./protocol.ts";

const ID_PATTERN = /^[A-Za-z0-9_-]+$/;
const MAX_LISTED = 200;

/**
 * Parses a log file's text into events. A broken line is kept as an "unparsable_line" event.
 */
function parseLogLines(text: string): LogEvent[] {
  const events: LogEvent[] = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      events.push(JSON.parse(line) as LogEvent);
    } catch {
      events.push({ event: "unparsable_line", line }); // a crash mid-write can leave half a line
    }
  }
  return events;
}

function isErrorEvent(event: LogEvent): boolean {
  return event.event === "model_error" || event.event === "fatal" || (event.event === "tool_call" && event.ok === false);
}

/**
 * Finds who a run belongs to, from its run_start event.
 *
 * @returns the username, or null for the terminal chat, open local mode, or a run from before
 *   accounts existed
 */
export function getRunOwner(events: LogEvent[]): string | null {
  const startEvent = events.find((event) => event.event === "run_start");
  return typeof startEvent?.user === "string" ? startEvent.user : null;
}

/**
 * Summarizes the newest runs (up to 200), newest first, for the list in the Logs tab.
 *
 * @param logDir the logs folder
 * @returns one summary per run, or [] if there's no logs folder yet
 */
export async function listLogs(logDir: string): Promise<LogSummary[]> {
  let fileNames: string[];
  try {
    fileNames = await readdir(logDir);
  } catch {
    return []; // no logs folder yet
  }
  const runIds = fileNames
    .filter((fileName) => fileName.endsWith(".jsonl"))
    .map((fileName) => fileName.slice(0, -".jsonl".length))
    .filter((runId) => ID_PATTERN.test(runId))
    .sort() // IDs start with an ISO timestamp, so this is oldest to newest
    .reverse()
    .slice(0, MAX_LISTED);

  return Promise.all(
    runIds.map(async (runId) => {
      const events = parseLogLines(await readFile(path.join(logDir, `${runId}.jsonl`), "utf8"));
      return {
        runId,
        user: getRunOwner(events),
        startedAt: events[0]?.ts ?? null,
        lastAt: events.at(-1)?.ts ?? null,
        questions: events.filter((event) => event.event === "user_message").length,
        events: events.length,
        errors: events.filter(isErrorEvent).length,
      };
    }),
  );
}

/**
 * Reads one run's events.
 *
 * @returns the events, or null if the ID isn't valid or there's no such log
 */
export async function readLog(logDir: string, runId: string): Promise<LogEvent[] | null> {
  if (!ID_PATTERN.test(runId)) return null;
  try {
    return parseLogLines(await readFile(path.join(logDir, `${runId}.jsonl`), "utf8"));
  } catch {
    return null;
  }
}
