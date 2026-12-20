// The web API's data shapes, shared by the server (src/api/server.ts) and the browser app
// (client/src/api/client.ts). Types only, no code: both sides import them with `import type`, so
// changing a shape here makes tsc flag every place on either side that needs updating.

/** GET /api/auth, and the reply to POST /api/login, /api/logout and /api/logout-everywhere.
 *  user is null when signed out, or when login is off (local-only with no accounts). */
export type AuthStatus = { required: boolean; authenticated: boolean; user: string | null; admin: boolean };
export type LoginRequest = { username: string; password: string };

export type Status = {
  model: string;
  tools: string[];
  runId: string;
  startedAt: string; // ISO time
  busy: boolean;
  limits: { maxTurns: number; runCapMinutes: number };
};

/**
 * One line of the POST /api/chat response stream.
 */
export type ChatEvent =
  | { type: "tool_call"; name: string; args: Record<string, unknown> }
  | { type: "tool_result"; name: string; ok: boolean; error?: string }
  | { type: "answer"; text: string }
  | { type: "info"; text: string; runId?: string }
  | { type: "error"; message: string; busy?: boolean };

export type ChatRequest = { message: string };

export type LogSummary = {
  runId: string;
  user: string | null; // who the run belongs to; null for the terminal chat and older runs
  startedAt: string | null;
  lastAt: string | null;
  questions: number;
  events: number;
  errors: number;
  ended: boolean; // the run wrote its run_end line
  canDelete: boolean; // you may delete it: it's yours (or you're an admin) and it isn't still running
};

/**
 * One line of a run log: always has ts and event, plus event-specific fields.
 */
export type LogEvent = { ts?: string; event?: string; [key: string]: unknown };

export type LogsResponse = { current: string; logs: LogSummary[] };
export type LogResponse = { runId: string; current: boolean; events: LogEvent[] };
export type ErrorResponse = { error: string };
