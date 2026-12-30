import { open } from "node:fs/promises";
import type { ServerLog } from "../http/protocol.ts";
import { pickNewestLines } from "./log-text.ts";

const MAX_BYTES = 256 * 1024;

/**
 * Reads the end of a log. It never reads all of it, since logs can get large.
 *
 * @param checkPath see pickNewestLines
 * @returns no lines when there's no log yet
 */
export async function readLog(logFile: string, checkPath?: string): Promise<ServerLog> {
  try {
    await using file = await open(logFile);
    const { size, mtime } = await file.stat();
    const start = Math.max(0, size - MAX_BYTES);
    const { buffer, bytesRead } = await file.read(Buffer.alloc(size - start), 0, size - start, start);
    const text = buffer.toString("utf8", 0, bytesRead);
    // When it starts halfway, the first line is most likely only half a line.
    const wholeLines = start > 0 ? text.slice(text.indexOf("\n") + 1) : text;
    return { lines: pickNewestLines(wholeLines, checkPath), changedAt: mtime.toISOString() };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { lines: [], changedAt: null };
    throw error;
  }
}
