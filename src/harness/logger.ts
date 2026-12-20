// JSON Lines logger: one JSON object per line, one file per run, every line tagged with the
// run ID. JSONL is easy to append to, survives a crash mid-run, and reads with `jq`:
//   jq 'select(.event=="tool_call")' logs/<runId>.jsonl

import { randomUUID } from "node:crypto";
import { appendFileSync, mkdirSync } from "node:fs";
import path from "node:path";

export class Logger {
  readonly runId: string;
  readonly file: string;

  constructor(dir: string) {
    // Timestamp first so `ls logs/` sorts runs by time.
    this.runId = `${new Date().toISOString().replace(/[:.]/g, "-")}-${randomUUID().slice(0, 8)}`;
    mkdirSync(dir, { recursive: true });
    this.file = path.join(dir, `${this.runId}.jsonl`);
  }

  log(event: string, data: Record<string, unknown> = {}): void {
    const line = { ts: new Date().toISOString(), runId: this.runId, event, ...data };
    // Synchronous on purpose: lines land in order and are on disk even if the process dies.
    appendFileSync(this.file, JSON.stringify(line) + "\n");
  }
}

/** Turns anything thrown into a short, loggable string. */
export function describeError(err: unknown): string {
  if (err instanceof Error) return `${err.name}: ${err.message}`;
  return String(err);
}
