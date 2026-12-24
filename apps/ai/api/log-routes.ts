import { Hono } from "hono";
import type { Identity } from "../../../src/auth/auth.ts";
import type { HomeEnvironment } from "../../../src/http/api.ts";
import { RequestError } from "../../../src/http/request-error.ts";
import type { Config } from "../config.ts";
import type { Chats } from "./chats.ts";
import { deleteLog, getRunOwner, listChanges, listLogs, mightStillBeRunning, readLog, summarizeLog } from "./logs.ts";
import type { ChangesResponse, LogResponse, LogsResponse, LogSummary } from "./protocol.ts";

/**
 * People see their own chats' logs. Admins (and anyone at this computer when login is off) see everyone's.
 *
 * @param owner the chat's username, or null for terminal and local ones
 */
function canSeeRun(requester: Identity, owner: string | null): boolean {
  return requester.admin || owner === requester.user;
}

/**
 * The Logs and Changes tabs. Someone else's log answers exactly like a missing one, so IDs reveal nothing.
 */
export function createLogRoutes(chats: Chats, { logDir, runCapMs }: Config) {
  /**
   * People can delete the logs they can see, but never one that's still in use: the chat would keep
   * writing and bring the file back half empty.
   */
  const canDeleteRun = (requester: Identity, run: Omit<LogSummary, "canDelete">) =>
    canSeeRun(requester, run.user) && !chats.isOpen(run.runId) && !mightStillBeRunning(run, Date.now(), runCapMs);

  return new Hono<HomeEnvironment>()
    .get("/changes", async (context) => {
      const { requester } = context.var;
      const changes = (await listChanges(logDir)).filter((change) => canSeeRun(requester, change.user));
      return context.json({ changes } satisfies ChangesResponse);
    })
    .get("/logs", async (context) => {
      const { requester } = context.var;
      const logs = (await listLogs(logDir))
        .filter((run) => canSeeRun(requester, run.user))
        .map((run) => ({ ...run, canDelete: canDeleteRun(requester, run) }));
      return context.json({ current: chats.find(requester)?.runId ?? null, logs } satisfies LogsResponse);
    })
    .get("/logs/:runId", async (context) => {
      const { requester } = context.var;
      const runId = context.req.param("runId");
      const events = await readLog(logDir, runId);
      if (!events || !canSeeRun(requester, getRunOwner(events))) throw new RequestError("No such log", 404);
      const isCurrent = runId === chats.find(requester)?.runId;
      return context.json({ runId, current: isCurrent, events } satisfies LogResponse);
    })
    .delete("/logs/:runId", async (context) => {
      const { requester } = context.var;
      const runId = context.req.param("runId");
      const events = await readLog(logDir, runId);
      const run = events && summarizeLog(runId, events);
      if (!run || !canSeeRun(requester, run.user)) throw new RequestError("No such log", 404);
      if (!canDeleteRun(requester, run))
        throw new RequestError("That chat is still going. Start a new one first, then delete it.", 409);
      if (!(await deleteLog(logDir, runId))) throw new RequestError("No such log", 404);
      const ownerNote = run.user === requester.user ? "" : ` (owner: ${run.user ?? "terminal / local"})`;
      console.log(`[logs] ${requester.user ?? "local"} deleted run ${runId}${ownerNote}`);
      return context.json({ deleted: runId });
    });
}
