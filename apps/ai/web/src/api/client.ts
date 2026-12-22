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
import { postAction, requestJson, throwResponseError } from "../../../../../web/shared/request";
import { readNdjson } from "./ndjson";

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

export const api = {
  getStatus: () => requestJson<Status>("/ai/api/status"),
  startNewRun: () => postAction<Status>("/ai/api/new"),
  listLogs: () => requestJson<LogsResponse>("/ai/api/logs"),
  listChanges: () => requestJson<ChangesResponse>("/ai/api/changes"),
  getLog: (runId: string) => requestJson<LogResponse>(`/ai/api/logs/${encodeURIComponent(runId)}`),
  answerApproval: (id: string, decision: ApprovalDecision, message?: string) =>
    requestJson<{ ok: true }>("/ai/api/approve", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id, decision, message } satisfies ApprovalRequestBody),
    }),
  stopChat: () => postAction<{ ok: true }>("/ai/api/stop"),
  deleteLog: (runId: string) => requestJson<{ deleted: string }>(`/ai/api/logs/${encodeURIComponent(runId)}`, { method: "DELETE" }),

  /**
   * Sends a chat message and streams back what the agent does.
   *
   * @param request the message, and whether to think harder about it
   * @param onEvent called for each event as it arrives: tool calls, tool results, then the answer
   * @param signal gives up on the stream, for when it has gone quiet
   * @returns once the stream ends
   */
  async sendChatMessage(request: ChatRequest, onEvent: (event: ChatEvent) => void, signal?: AbortSignal): Promise<void> {
    const response = await fetch("/ai/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(request),
      signal,
    });
    if (!response.ok || !response.body) return throwResponseError(response);
    for await (const event of readNdjson(response.body)) {
      onEvent(event as ChatEvent);
    }
  },
};
