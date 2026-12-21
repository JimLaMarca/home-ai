// Every call to the server goes through here, so the URLs and response shapes live in one place.

import type {
  ApprovalDecision,
  ApprovalRequestBody,
  ChangesResponse,
  ChatEvent,
  ChatRequest,
  LogResponse,
  LogsResponse,
  Status,
} from "../../../api/protocol.ts";
import type { AuthStatus, ErrorResponse, LoginRequest } from "../../../../../src/http/protocol.ts";
import { readNdjson } from "./ndjson";

export type { AuthStatus } from "../../../../../src/http/protocol.ts";
export type {
  ApprovalDecision,
  ApprovalOutcome,
  ChangeEntry,
  ChatEvent,
  LogEvent,
  LogResponse,
  LogsResponse,
  LogSummary,
  Status,
} from "../../../api/protocol.ts";

// Runs whenever a request comes back 401, so the app can show the login page, like after
// signing out everywhere from another device, or when a session expires.
let handleUnauthorized: () => void = () => {};

/**
 * Sets what happens when the server says we're not signed in (the login page, in practice).
 */
export function setUnauthorizedHandler(handler: () => void): void {
  handleUnauthorized = handler;
}

/**
 * Pulls the error message out of a failed response, falling back to the HTTP status.
 *
 * @returns the server's error message, or "HTTP <status>" if the reply didn't have one
 */
async function getErrorMessage(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as Partial<ErrorResponse>;
    return body.error ?? `HTTP ${response.status}`;
  } catch {
    return `HTTP ${response.status}`; // the body wasn't the JSON we expected
  }
}

/**
 * Throws the server's error message. A 401 also sends the app back to the login page.
 */
async function throwResponseError(response: Response): Promise<never> {
  const message = await getErrorMessage(response);
  if (response.status === 401) handleUnauthorized();
  throw new Error(message);
}

/**
 * Sends a request to the server.
 *
 * @returns the parsed JSON reply
 * @throws the server's error message if the request fails
 */
async function requestJson<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(path, {
    ...options,
    headers: { "content-type": "application/json", ...options.headers },
  });
  if (!response.ok) await throwResponseError(response);
  return (await response.json()) as T;
}

/**
 * A POST with an empty JSON body, for actions that don't need any input.
 */
function postAction<T>(path: string): Promise<T> {
  return requestJson<T>(path, { method: "POST", body: "{}" });
}

export const api = {
  getAuthStatus: () => requestJson<AuthStatus>("/api/auth"),

  /**
   * Throws with the server's message on a wrong username or password, or too many tries.
   *
   * @returns who's signed in now
   * @throws the server's message, like "Wrong username or password."
   */
  async login(username: string, password: string): Promise<AuthStatus> {
    const response = await fetch("/api/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username, password } satisfies LoginRequest),
    });
    // A 401 here means "wrong username or password", not "session expired", so it shouldn't
    // trigger the unauthorized handler.
    if (!response.ok) throw new Error(await getErrorMessage(response));
    return (await response.json()) as AuthStatus;
  },

  logout: () => postAction<AuthStatus>("/api/logout"),
  logoutEverywhere: () => postAction<AuthStatus>("/api/logout-everywhere"),
  getStatus: () => requestJson<Status>("/api/status"),
  startNewRun: () => postAction<Status>("/api/new"),
  listLogs: () => requestJson<LogsResponse>("/api/logs"),
  listChanges: () => requestJson<ChangesResponse>("/api/changes"),
  getLog: (runId: string) => requestJson<LogResponse>(`/api/logs/${encodeURIComponent(runId)}`),
  answerApproval: (id: string, decision: ApprovalDecision) =>
    requestJson<{ ok: true }>("/api/approve", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id, decision } satisfies ApprovalRequestBody),
    }),
  deleteLog: (runId: string) => requestJson<{ deleted: string }>(`/api/logs/${encodeURIComponent(runId)}`, { method: "DELETE" }),

  /**
   * Sends a chat message and streams back what the agent does.
   *
   * @param onEvent called for each event as it arrives: tool calls, tool results, then the answer
   * @returns once the stream ends
   */
  async sendChatMessage(message: string, onEvent: (event: ChatEvent) => void): Promise<void> {
    const response = await fetch("/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ message } satisfies ChatRequest),
    });
    if (!response.ok || !response.body) return throwResponseError(response);
    for await (const event of readNdjson(response.body)) {
      onEvent(event as ChatEvent);
    }
  },
};
