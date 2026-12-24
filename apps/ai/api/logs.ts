// Reads the JSONL run logs for the web UI's Logs tab.
//
// Log IDs come from the browser, so they are checked against a strict pattern before they go
// anywhere near a file path. That pattern can't contain "/" or "..", so no ID can name a file
// outside the logs folder.

import { readdir, readFile, unlink } from "node:fs/promises";
import path from "node:path";
import type { ChangeEntry, LogEvent, LogSummary } from "./protocol.ts";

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
  return (
    event.event === "model_error" || event.event === "fatal" || (event.event === "tool_call" && event.ok === false)
  );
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
 * Finds the ID of every run in the logs folder, newest first.
 *
 * @returns the IDs, or [] if there's no logs folder yet
 */
async function listRunIds(logDir: string): Promise<string[]> {
  let fileNames: string[];
  try {
    fileNames = await readdir(logDir);
  } catch {
    return []; // no logs folder yet
  }
  return fileNames
    .filter((fileName) => fileName.endsWith(".jsonl"))
    .map((fileName) => fileName.slice(0, -".jsonl".length))
    .filter((runId) => ID_PATTERN.test(runId))
    .sort() // IDs start with an ISO timestamp, so this is oldest to newest
    .reverse();
}

/**
 * Summarizes the newest runs (up to 200), newest first, for the list in the Logs tab.
 *
 * @param logDir the logs folder
 * @returns one summary per run, or [] if there's no logs folder yet
 */
export async function listLogs(logDir: string): Promise<Omit<LogSummary, "canDelete">[]> {
  const runIds = (await listRunIds(logDir)).slice(0, MAX_LISTED);

  const summaries = await Promise.all(
    runIds.map(async (runId) => {
      const events = await readLog(logDir, runId);
      return events && summarizeLog(runId, events);
    }),
  );
  return summaries.filter((summary) => summary !== null); // one may have just been deleted
}

/**
 * The changes in one run: tool calls the user approved that worked.
 */
export function findChanges(runId: string, events: LogEvent[]): ChangeEntry[] {
  const user = getRunOwner(events);
  return events
    .filter(
      (event) =>
        event.event === "tool_call" &&
        event.ok === true &&
        (event.approval === "approved" || event.approval === "allowed_for_chat"),
    )
    .map((event) => ({
      ts: String(event.ts ?? ""),
      user,
      runId,
      tool: String(event.tool),
      args: (event.args ?? {}) as Record<string, unknown>,
      approval: event.approval as ChangeEntry["approval"],
      result: typeof event.result === "string" ? event.result : "",
    }));
}

/**
 * Every approved change in the logs, newest first. Old logs get deleted, so this can't grow forever.
 *
 * @param logDir the logs folder
 */
export async function listChanges(logDir: string): Promise<ChangeEntry[]> {
  const runIds = await listRunIds(logDir);
  const changesPerRun = await Promise.all(
    runIds.map(async (runId) => findChanges(runId, (await readLog(logDir, runId)) ?? [])),
  );
  return changesPerRun.flat().sort((first, second) => second.ts.localeCompare(first.ts));
}

/**
 * Sums up one run for the list: who, when, and how much happened.
 */
export function summarizeLog(runId: string, events: LogEvent[]): Omit<LogSummary, "canDelete"> {
  return {
    runId,
    user: getRunOwner(events),
    startedAt: events[0]?.ts ?? null,
    lastAt: events.at(-1)?.ts ?? null,
    questions: events.filter((event) => event.event === "user_message").length,
    events: events.length,
    errors: events.filter(isErrorEvent).length,
    ended: events.some((event) => event.event === "run_end"),
  };
}

/**
 * Whether a run might still be writing to its log. A run that never wrote run_end could be
 * running in the terminal chat (a separate process the server can't see) or could have crashed;
 * once it's older than the run cap, it can't still be going.
 *
 * @param lastAt when the run last wrote anything
 * @param runCapMs the longest a run can last
 */
export function mightStillBeRunning(
  run: { ended: boolean; lastAt: string | null },
  now: number,
  runCapMs: number,
): boolean {
  if (run.ended) return false;
  const lastActivity = run.lastAt ? Date.parse(run.lastAt) : NaN;
  return Number.isNaN(lastActivity) || now - lastActivity < runCapMs;
}

/**
 * Deletes one run's log file for good.
 *
 * @returns true if it was deleted, false if the ID isn't valid or there's no such log
 */
export async function deleteLog(logDir: string, runId: string): Promise<boolean> {
  if (!ID_PATTERN.test(runId)) return false;
  try {
    await unlink(path.join(logDir, `${runId}.jsonl`));
    return true;
  } catch {
    return false;
  }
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
