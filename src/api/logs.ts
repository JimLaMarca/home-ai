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

function parseLines(text: string): LogEvent[] {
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

function isError(e: LogEvent): boolean {
  return e.event === "model_error" || e.event === "fatal" || (e.event === "tool_call" && e.ok === false);
}

/** Who a run belongs to, from its run_start event. null: the terminal chat, open local mode,
 *  or a run from before accounts existed. */
export function runOwner(events: LogEvent[]): string | null {
  const start = events.find((e) => e.event === "run_start");
  return typeof start?.user === "string" ? start.user : null;
}

/** Newest first. */
export async function listLogs(dir: string): Promise<LogSummary[]> {
  let names: string[];
  try {
    names = await readdir(dir);
  } catch {
    return []; // no logs folder yet
  }
  const ids = names
    .filter((n) => n.endsWith(".jsonl") && ID_PATTERN.test(n.slice(0, -6)))
    .map((n) => n.slice(0, -6))
    .sort() // IDs start with an ISO timestamp, so this is oldest to newest
    .reverse()
    .slice(0, MAX_LISTED);

  return Promise.all(
    ids.map(async (runId) => {
      const events = parseLines(await readFile(path.join(dir, `${runId}.jsonl`), "utf8"));
      return {
        runId,
        user: runOwner(events),
        startedAt: events[0]?.ts ?? null,
        lastAt: events.at(-1)?.ts ?? null,
        questions: events.filter((e) => e.event === "user_message").length,
        events: events.length,
        errors: events.filter(isError).length,
      };
    }),
  );
}

/** Returns the events of one run, or null if the ID is invalid or there is no such log. */
export async function readLog(dir: string, runId: string): Promise<LogEvent[] | null> {
  if (!ID_PATTERN.test(runId)) return null;
  try {
    return parseLines(await readFile(path.join(dir, `${runId}.jsonl`), "utf8"));
  } catch {
    return null;
  }
}
