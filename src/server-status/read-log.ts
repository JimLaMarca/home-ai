import { open } from "node:fs/promises";
import { stripVTControlCharacters } from "node:util";
import type { ServerLog } from "../http/protocol.ts";

const MAX_BYTES = 64 * 1024;
const MAX_LINES = 200;

/**
 * Reads the end of a log. It never reads all of it, since logs can get large.
 *
 * @returns no lines when there's no log yet
 */
export async function readLog(logFile: string): Promise<ServerLog> {
  try {
    await using file = await open(logFile);
    const { size, mtime } = await file.stat();
    const start = Math.max(0, size - MAX_BYTES);
    const { buffer, bytesRead } = await file.read(Buffer.alloc(size - start), 0, size - start, start);
    const lines = stripVTControlCharacters(buffer.toString("utf8", 0, bytesRead)).split(/\r?\n/);
    if (start > 0) lines.shift(); // most likely only half a line
    return { lines: lines.filter((line) => line.trim()).slice(-MAX_LINES), changedAt: mtime.toISOString() };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { lines: [], changedAt: null };
    throw error;
  }
}
