// The AI app's API: chat, approvals, run logs and changes. Home has already checked who's asking.
//
//   GET  /api/status              model, tools, your current run
//   POST /api/chat                {message} -> NDJSON stream of tool calls, then the answer
//   POST /api/approve             {id, decision, message?} -> answers a tool call waiting for your OK
//   POST /api/stop                cancel the message being worked on
//   POST /api/new                 close your current run and start a fresh one
//   GET  /api/logs                run logs you may see, newest first
//   GET  /api/changes             changes you approved (admins: everyone's), newest first
//   GET  /api/logs/:runId         one run's events
//   DELETE /api/logs/:runId       delete a finished run's log, for good
//   /api/jobs                     the Jobs tab, for admins (see ./job-routes.ts)
//
// The response shapes are defined once in ./protocol.ts and shared with the browser app.

import { randomUUID } from "node:crypto";
import type http from "node:http";
import { canOpenApp } from "../../../src/auth/access.ts";
import type { Identity } from "../../../src/auth/auth.ts";
import type { PersonalCalendars } from "../../../src/calendars/personal-calendars.ts";
import { asString, readJsonBody, sendError, sendJson } from "../../../src/http/json.ts";
import type { AppRequest } from "../../../src/http/mounted-app.ts";
import type { Config } from "../config.ts";
import type { ApprovalRequest } from "../harness/approval-gate.ts";
import { toLocalTool } from "../harness/define-tool.ts";
import { describeError } from "../harness/logger.ts";
import { BusyError, StoppedError, ChatSession, type ApprovalReply } from "../harness/session.ts";
import type { ToolRegistry } from "../harness/registry.ts";
import { JobEditor } from "../jobs/job-editor.ts";
import { readPeople } from "../jobs/people.ts";
import { handleJobRequest } from "./job-routes.ts";
import { CalendarReader } from "../shared/calendar-reader.ts";
import { createCalendarTools } from "../tools/calendar.ts";
import { deleteLog, getRunOwner, listChanges, listLogs, mightStillBeRunning, readLog, summarizeLog } from "./logs.ts";
import type {
  ApprovalDecision,
  ApprovalOutcome,
  ChangesResponse,
  ChatEvent,
  LogResponse,
  LogsResponse,
  Status,
} from "./protocol.ts";

/**
 * Longest "change this" answer to an approval.
 */
const MAX_CHANGE_REQUEST_LENGTH = 1000;

/**
 * Reads the answer in a POST /api/approve body.
 *
 * @returns the reply for the agent and how the card should show it, or null if it isn't valid
 */
function parseApprovalReply(
  decision: string,
  message: string,
): { reply: ApprovalReply; outcome: ApprovalOutcome } | null {
  switch (decision as ApprovalDecision) {
    case "approve":
      return { reply: "approve", outcome: "approved" };
    case "allow_for_chat":
      return { reply: "allow_for_chat", outcome: "allowed_for_chat" };
    case "decline":
      return { reply: "decline", outcome: "declined" };
    case "change":
      if (!message || message.length > MAX_CHANGE_REQUEST_LENGTH) return null;
      return { reply: { changeRequest: message }, outcome: "change_requested" };
    default:
      return null;
  }
}

export type AiApiOptions = { tools: ToolRegistry; calendars: PersonalCalendars; config: Config };

/**
 * The AI API and the conversations behind it.
 *
 * @param tools the running tool server every conversation shares
 * @returns handleApiRequest for everything under /api/, and closeAll to end every conversation
 */
export function createAiApi({ tools, calendars, config }: AiApiOptions) {
  const jobEditor = new JobEditor({
    folder: config.jobsFolder,
    peopleNames: readPeople(config.textPeople).map((person) => person.name),
  });

  /**
   * Each user's conversation, keyed by username ("" is the one shared conversation when login is
   * off). Each one is created on first use, so a server nobody talks to leaves no empty run logs.
   */
  const sessions = new Map<string, ChatSession>();

  /**
   * Gets this person's conversation, starting one if they don't have one yet.
   */
  function getSessionFor(requester: Identity): ChatSession {
    const sessionKey = requester.user ?? "";
    let session = sessions.get(sessionKey);
    if (!session) {
      session = new ChatSession(tools, config, requester.user);
      sessions.set(sessionKey, session);
    }
    return session;
  }

  /**
   * The tools this person may use. Checked for every message, so a change to someone's apps counts
   * right away.
   */
  function getToolsFor(requester: Identity): ToolRegistry {
    const username = requester.user;
    const people = username ? { readCalendars: () => calendars.readVisibleTo(username), username } : null;
    const calendarTools = createCalendarTools(new CalendarReader(config.familyHubUrl, people)).map(toLocalTool);
    return tools.with(calendarTools).limitToPerson({
      admin: requester.admin,
      canOpenApp: (app) => canOpenApp(requester, { kind: "signed-in", app }),
    });
  }

  /**
   * Closes this person's conversation (ending its run log) and starts a fresh one.
   */
  function startNewSessionFor(requester: Identity): ChatSession {
    const sessionKey = requester.user ?? "";
    sessions.get(sessionKey)?.close();
    sessions.delete(sessionKey);
    return getSessionFor(requester);
  }

  /**
   * Tool calls waiting for an answer, by a random ID that only goes to the person's own chat
   * stream. Only that person can answer it (see POST /api/approve), never the model.
   */
  const pendingApprovals = new Map<
    string,
    { sessionKey: string; answer: (reply: ApprovalReply, outcome: ApprovalOutcome) => void }
  >();

  /**
   * Sends an approval request down the chat stream and waits for the person to answer it. Closing
   * the page, the wait timing out, or the run ending all count as declined.
   *
   * @param sendEvent writes to this person's chat stream
   * @param response the chat stream, to notice the page going away
   * @param signal aborted when the wait is over (timeout or run end)
   * @returns the person's answer
   */
  function waitForApproval(
    requester: Identity,
    request: ApprovalRequest,
    sendEvent: (event: ChatEvent) => void,
    response: http.ServerResponse,
    signal: AbortSignal,
  ): Promise<ApprovalReply> {
    const id = randomUUID();
    return new Promise((resolve) => {
      const finish = (reply: ApprovalReply, outcome: ApprovalOutcome) => {
        if (!pendingApprovals.delete(id)) return; // already answered
        signal.removeEventListener("abort", onGiveUp);
        response.off("close", onGiveUp);
        if (!response.writableEnded) {
          sendEvent({
            type: "approval_result",
            id,
            outcome,
            ...(typeof reply === "object" ? { message: reply.changeRequest } : {}),
          });
        }
        resolve(reply);
      };
      const onGiveUp = () => finish("decline", "no_answer");
      pendingApprovals.set(id, {
        sessionKey: requester.user ?? "",
        answer: finish,
      });
      signal.addEventListener("abort", onGiveUp, { once: true });
      response.once("close", onGiveUp);
      sendEvent({ type: "approval_request", id, ...request });
    });
  }

  /**
   * People see their own run logs. Admins (and open local mode) see everyone's.
   *
   * @param runOwner the run's username, or null for terminal and local runs
   */
  function canSeeRun(requester: Identity, runOwner: string | null): boolean {
    return requester.admin || runOwner === requester.user;
  }

  /**
   * People can delete the runs they can see (their own; admins any), but never one that's still
   * running: its conversation would keep writing and bring the file back half empty.
   */
  function canDeleteRun(
    requester: Identity,
    run: { runId: string; user: string | null; ended: boolean; lastAt: string | null },
  ): boolean {
    if (!canSeeRun(requester, run.user)) return false;
    const isOpenConversation = [...sessions.values()].some((session) => session.runId === run.runId);
    return !isOpenConversation && !mightStillBeRunning(run, Date.now(), config.runCapMs);
  }

  function buildStatus(requester: Identity, session: ChatSession): Status {
    return {
      model: config.model.name,
      tools: getToolsFor(requester).listToolNames(),
      runId: session.runId,
      startedAt: session.startedAt.toISOString(),
      busy: session.busy,
      limits: { maxTurns: config.maxTurns, runCapMinutes: config.runCapMs / 60_000 },
    };
  }

  /**
   * POST /api/chat. Streams one JSON object per line as things happen, so the page can show tool
   * calls live instead of a spinner until the final answer.
   *
   * @param requester who's asking; their own conversation gets the message
   */
  async function handleChat(
    requester: Identity,
    request: http.IncomingMessage,
    response: http.ServerResponse,
  ): Promise<void> {
    const body = await readJsonBody(request);
    const message = asString(body.message).trim();
    if (!message) return sendError(response, 400, "message is required");
    let session = getSessionFor(requester);
    if (session.busy) return sendError(response, 409, "Still working on the previous message.");

    response.writeHead(200, { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store" });
    const sendEvent = (event: ChatEvent) => response.write(`${JSON.stringify(event)}\n`);

    if (session.ended) {
      // The last run hit its time cap; start a fresh one rather than refusing.
      const old = session.runId;
      session = startNewSessionFor(requester);
      sendEvent({ type: "info", text: `Run ${old} reached its time cap. Started a new run.`, runId: session.runId });
    }

    try {
      const answer = await session.ask(
        message,
        {
          onToolCall: (name, args) => sendEvent({ type: "tool_call", name, args }),
          onToolResult: (name, result) =>
            sendEvent({
              type: "tool_result",
              name,
              ok: result.ok,
              ...(result.declined ? { declined: true } : {}),
              ...(result.ok ? {} : { error: result.text }),
            }),
          onApprovalNeeded: (request, signal) => waitForApproval(requester, request, sendEvent, response, signal),
        },
        getToolsFor(requester),
        { thinkHarder: body.thinkHarder === true },
      );
      sendEvent({ type: "answer", text: answer, links: session.listSafeLinks(answer) });
    } catch (error) {
      if (error instanceof StoppedError) sendEvent({ type: "info", text: error.message });
      else sendEvent({ type: "error", message: describeError(error), busy: error instanceof BusyError });
    }
    response.end();
  }

  /**
   * Routes one API request. See the route list at the top of this file.
   */
  async function handleApiRequest(appRequest: AppRequest): Promise<void> {
    const { request, response, path, requester } = appRequest;
    if (path === "/api/jobs" || path.startsWith("/api/jobs/")) return handleJobRequest(jobEditor, appRequest);
    const route = `${request.method} ${path}`;
    if (route === "GET /api/status") return sendJson(response, 200, buildStatus(requester, getSessionFor(requester)));
    if (route === "POST /api/chat") return handleChat(requester, request, response);
    if (route === "POST /api/approve") {
      const body = await readJsonBody(request);
      const pending = pendingApprovals.get(asString(body.id));
      const answer = parseApprovalReply(asString(body.decision), asString(body.message).trim());
      // Someone else's approval answers exactly like a missing one.
      if (!pending || pending.sessionKey !== (requester.user ?? ""))
        return sendError(response, 404, "Nothing is waiting for that approval.");
      if (!answer)
        return sendError(
          response,
          400,
          `decision must be approve, allow_for_chat, decline, or change with a message of up to ${MAX_CHANGE_REQUEST_LENGTH} characters`,
        );
      pending.answer(answer.reply, answer.outcome);
      return sendJson(response, 200, { ok: true });
    }
    if (route === "POST /api/stop") {
      getSessionFor(requester).stop(); // only ever your own conversation
      return sendJson(response, 200, { ok: true });
    }
    if (route === "POST /api/new") {
      if (getSessionFor(requester).busy) return sendError(response, 409, "Still working on the previous message.");
      return sendJson(response, 200, buildStatus(requester, startNewSessionFor(requester)));
    }
    if (route === "GET /api/changes") {
      const changes = (await listChanges(config.logDir)).filter((change) => canSeeRun(requester, change.user));
      return sendJson(response, 200, { changes } satisfies ChangesResponse);
    }
    if (route === "GET /api/logs") {
      const logs = (await listLogs(config.logDir))
        .filter((logSummary) => canSeeRun(requester, logSummary.user))
        .map((logSummary) => ({ ...logSummary, canDelete: canDeleteRun(requester, logSummary) }));
      return sendJson(response, 200, { current: getSessionFor(requester).runId, logs } satisfies LogsResponse);
    }
    if (request.method === "GET" && path.startsWith("/api/logs/")) {
      const runId = decodeURIComponent(path.slice("/api/logs/".length));
      const events = await readLog(config.logDir, runId);
      // Someone else's log answers exactly like a missing one, so IDs reveal nothing.
      if (!events || !canSeeRun(requester, getRunOwner(events))) return sendError(response, 404, "No such log");
      return sendJson(response, 200, {
        runId,
        current: runId === getSessionFor(requester).runId,
        events,
      } satisfies LogResponse);
    }
    if (request.method === "DELETE" && path.startsWith("/api/logs/")) {
      const runId = decodeURIComponent(path.slice("/api/logs/".length));
      const events = await readLog(config.logDir, runId);
      const summary = events && summarizeLog(runId, events);
      if (!summary || !canSeeRun(requester, summary.user)) return sendError(response, 404, "No such log");
      if (!canDeleteRun(requester, summary))
        return sendError(response, 409, "That run is still going. Start a new chat first, then delete it.");
      if (!(await deleteLog(config.logDir, runId))) return sendError(response, 404, "No such log");
      console.log(
        `[logs] ${requester.user ?? "local"} deleted run ${runId}${summary.user !== requester.user ? ` (owner: ${summary.user ?? "terminal / local"})` : ""}`,
      );
      return sendJson(response, 200, { deleted: runId });
    }
    sendError(response, 404, "Not found");
  }

  /**
   * Closes every conversation, so their logs get a run_end line.
   */
  function closeAll(): void {
    for (const session of sessions.values()) session.close();
  }

  return { handleApiRequest, closeAll };
}
