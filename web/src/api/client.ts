// Typed wrappers around the server's API. Components and hooks call these, never fetch
// directly, so the URLs and response shapes live in one place.

import type {
  ChatEvent,
  ChatRequest,
  ErrorResponse,
  LogResponse,
  LogsResponse,
  Status,
} from "../../../src/web/protocol.ts";
import { readNdjson } from "./ndjson";

export type { ChatEvent, LogEvent, LogResponse, LogsResponse, LogSummary, Status } from "../../../src/web/protocol.ts";

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: { "content-type": "application/json", ...init.headers },
  });
  if (!res.ok) throw new Error(await errorMessage(res));
  return (await res.json()) as T;
}

async function errorMessage(res: Response): Promise<string> {
  const body = (await res.json().catch(() => null)) as ErrorResponse | null;
  return body?.error ?? `HTTP ${res.status}`;
}

export const api = {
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
    if (!res.ok || !res.body) throw new Error(await errorMessage(res));
    for await (const event of readNdjson(res.body)) onEvent(event as ChatEvent);
  },
};
