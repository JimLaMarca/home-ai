// Typed wrappers around the server's API. Components and hooks call these, never fetch
// directly, so the URLs and response shapes live in one place.

import type {
  AuthStatus,
  ChatEvent,
  ChatRequest,
  ErrorResponse,
  LoginRequest,
  LogResponse,
  LogsResponse,
  Status,
} from "../../../src/api/protocol.ts";
import { readNdjson } from "./ndjson";

export type {
  AuthStatus,
  ChatEvent,
  LogEvent,
  LogResponse,
  LogsResponse,
  LogSummary,
  Status,
} from "../../../src/api/protocol.ts";

// Called whenever a request comes back 401, so the app can show the login page, e.g. after
// signing out everywhere from another device, or when a session expires.
let onUnauthorized: () => void = () => {};
export function setUnauthorizedHandler(handler: () => void): void {
  onUnauthorized = handler;
}

async function errorMessage(res: Response): Promise<string> {
  const body = (await res.json().catch(() => null)) as ErrorResponse | null;
  return body?.error ?? `HTTP ${res.status}`;
}

async function fail(res: Response): Promise<never> {
  const message = await errorMessage(res);
  if (res.status === 401) onUnauthorized();
  throw new Error(message);
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: { "content-type": "application/json", ...init.headers },
  });
  if (!res.ok) await fail(res);
  return (await res.json()) as T;
}

export const api = {
  auth: () => request<AuthStatus>("/api/auth"),

  /** Throws with the server's message on a wrong username/password or too many tries. */
  async login(username: string, password: string): Promise<AuthStatus> {
    const res = await fetch("/api/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username, password } satisfies LoginRequest),
    });
    // A 401 here means "wrong username or password", not "session expired", so don't call fail().
    if (!res.ok) throw new Error(await errorMessage(res));
    return (await res.json()) as AuthStatus;
  },

  logout: () => request<AuthStatus>("/api/logout", { method: "POST", body: "{}" }),
  logoutEverywhere: () => request<AuthStatus>("/api/logout-everywhere", { method: "POST", body: "{}" }),
  status: () => request<Status>("/api/status"),
  newRun: () => request<Status>("/api/new", { method: "POST", body: "{}" }),
  logs: () => request<LogsResponse>("/api/logs"),
  log: (runId: string) => request<LogResponse>(`/api/logs/${encodeURIComponent(runId)}`),

  /** Sends a message and calls onEvent for each event as it streams in. */
  async chat(message: string, onEvent: (event: ChatEvent) => void, signal?: AbortSignal): Promise<void> {
    const res = await fetch("/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ message } satisfies ChatRequest),
      signal,
    });
    if (!res.ok || !res.body) await fail(res);
    for await (const event of readNdjson(res.body!)) onEvent(event as ChatEvent);
  },
};
