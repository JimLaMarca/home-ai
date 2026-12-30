import { appendFileSync, mkdirSync, renameSync, statSync } from "node:fs";
import path from "node:path";
import { stripVTControlCharacters } from "node:util";
import { formatLogTime } from "./log-text.ts";

const MAX_BYTES = 2 * 1024 * 1024;

/**
 * Also writes everything this program prints to a log, with the time in front. When the log gets large, it starts a new
 * one and keeps the last one next to it.
 */
export function keepLog(logFile: string): void {
  const save = (text: string) => {
    const message = stripVTControlCharacters(text).trim();
    if (message) addToLog(logFile, `${formatLogTime(new Date())} ${message}\n`);
  };
  for (const stream of [process.stdout, process.stderr]) {
    const print = stream.write.bind(stream) as (...args: unknown[]) => boolean;
    stream.write = (chunk: string | Uint8Array, ...rest: unknown[]) => {
      save(typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8"));
      return print(chunk, ...rest);
    };
  }
  // Node prints a crash by itself, without the streams above.
  process.on("uncaughtExceptionMonitor", (error) => save(`[crash] ${error?.stack ?? String(error)}`));
}

/**
 * This waits until the line is written, so the last one before a crash is in there too.
 */
function addToLog(logFile: string, line: string): void {
  try {
    mkdirSync(path.dirname(logFile), { recursive: true, mode: 0o700 });
    const size = statSync(logFile, { throwIfNoEntry: false })?.size ?? 0;
    if (size > MAX_BYTES) renameSync(logFile, `${logFile}.old`);
    appendFileSync(logFile, line, { mode: 0o600 });
  } catch {
    // A full disk is no reason to stop the server. The line is still in the terminal.
  }
}
