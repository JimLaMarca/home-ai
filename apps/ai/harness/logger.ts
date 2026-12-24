// JSON Lines logger: one JSON object per line, one file per run, and every line tagged with the
// run ID. JSONL is easy to add to, survives a crash mid-run, and reads with `jq`:
//   jq 'select(.event=="tool_call")' logs/<runId>.jsonl

import { randomUUID } from "node:crypto";
import { appendFileSync, mkdirSync } from "node:fs";
import path from "node:path";

export class Logger {
  readonly runId: string;
  readonly file: string;

  constructor(logDir: string) {
    // Timestamp first, so `ls logs/` sorts runs by time.
    const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
    this.runId = `${timestamp}-${randomUUID().slice(0, 8)}`;
    mkdirSync(logDir, { recursive: true, mode: 0o700 });
    this.file = path.join(logDir, `${this.runId}.jsonl`);
  }

  /**
   * Writes one event line, stamped with the time and run ID.
   *
   * @param event what happened, like "tool_call" or "model_error"
   * @param data any extra fields to include on the line
   */
  log(event: string, data: Record<string, unknown> = {}): void {
    const line = { ts: new Date().toISOString(), runId: this.runId, event, ...data };
    // Synchronous on purpose: lines land in order, and they're on disk even if the process dies.
    appendFileSync(this.file, `${JSON.stringify(line)}\n`, { mode: 0o600 });
  }
}

/**
 * Turns anything thrown into a short string for logs and messages.
 */
export function describeError(error: unknown): string {
  if (error instanceof Error) return `${error.name}: ${error.message}`;
  return String(error);
}
