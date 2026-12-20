// The web API's data shapes, shared by the server (src/web/server.ts) and the browser app
// (web/src/api/client.ts). Types only, no code: both sides import them with `import type`, so
// changing a shape here makes tsc flag every place on either side that needs updating.

/** GET /api/auth, and the reply to POST /api/login and /api/logout. */
export type AuthStatus = { required: boolean; authenticated: boolean };
export type LoginRequest = { password: string };

export type Status = {
  model: string;
  tools: string[];
  runId: string;
  startedAt: string; // ISO time
  busy: boolean;
  limits: { maxTurns: number; runCapMinutes: number };
};

/** One line of the POST /api/chat response stream. */
export type ChatEvent =
  | { type: "tool_call"; name: string; args: Record<string, unknown> }
  | { type: "tool_result"; name: string; ok: boolean; error?: string }
  | { type: "answer"; text: string }
  | { type: "info"; text: string; runId?: string }
  | { type: "error"; message: string; busy?: boolean };

export type ChatRequest = { message: string };

export type LogSummary = {
  runId: string;
  startedAt: string | null;
  lastAt: string | null;
  questions: number;
  events: number;
  errors: number;
};

/** One line of a run log: always has ts and event, plus event-specific fields. */
export type LogEvent = { ts?: string; event?: string; [key: string]: unknown };

export type LogsResponse = { current: string; logs: LogSummary[] };
export type LogResponse = { runId: string; current: boolean; events: LogEvent[] };
export type ErrorResponse = { error: string };
