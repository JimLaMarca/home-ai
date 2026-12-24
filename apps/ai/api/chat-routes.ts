import { type Context, Hono } from "hono";
import { stream } from "hono/streaming";
import type { StreamingApi } from "hono/utils/stream";
import { z } from "zod";
import type { Identity } from "../../../src/auth/auth.ts";
import { type HomeEnvironment, readBody } from "../../../src/http/api.ts";
import { RequestError } from "../../../src/http/request-error.ts";
import type { Config } from "../config.ts";
import { HaikuError } from "../harness/anthropic.ts";
import { describeError } from "../harness/logger.ts";
import { type ApprovalReply, BusyError, type ChatEvents, type ChatSession, StoppedError } from "../harness/session.ts";
import { HAIKU_SWITCH_IDS } from "../shared/haiku-switches.ts";
import { Approvals } from "./approvals.ts";
import type { Chats } from "./chats.ts";
import type { ApprovalOutcome, ChatEvent, Status } from "./protocol.ts";

/**
 * Longest "change this" answer to an approval.
 */
const MAX_CHANGE_REQUEST_LENGTH = 1000;
/**
 * How often to send an empty line while the AI is thinking. Proxies like Cloudflare cut off an answer that's quiet for
 * too long.
 */
const KEEP_ALIVE_MS = 20_000;
const STILL_WORKING = "Still working on the previous message.";

const chatSchema = z.object({
  message: z.string().trim().min(1, "Type a message first."),
  thinkHarder: z.boolean().default(false),
  haiku: z.boolean().default(false),
});

const haikuSchema = z.object({ canSee: z.array(z.enum(HAIKU_SWITCH_IDS)) });

const approvalSchema = z.discriminatedUnion("decision", [
  z.object({ id: z.string(), decision: z.enum(["approve", "allow_for_chat", "decline"]) }),
  z.object({
    id: z.string(),
    decision: z.literal("change"),
    message: z.string().trim().min(1).max(MAX_CHANGE_REQUEST_LENGTH),
  }),
]);

/**
 * The chat: sending a message, answering what it asks, stopping it, and starting over.
 */
export function createChatRoutes(chats: Chats, config: Config) {
  const approvals = new Approvals();

  const buildStatus = (requester: Identity): Status => {
    const session = chats.find(requester);
    const openSession = session?.ended ? null : session; // after one that ended, you're back on the home model
    const haikuCanSee = openSession?.haikuCanSee ?? null;
    return {
      model: haikuCanSee && config.haiku ? config.haiku.name : config.model.name,
      tools: chats.getToolsFor(requester, openSession).listToolNames(),
      mayUseHaiku: chats.mayUseHaiku(requester),
      haikuCanSee: haikuCanSee && [...haikuCanSee],
      runId: session?.runId ?? null,
      busy: session?.busy ?? false,
    };
  };

  return new Hono<HomeEnvironment>()
    .get("/status", (context) => context.json(buildStatus(context.var.requester)))
    .post("/chat", readBody(chatSchema), (context) => {
      const { requester } = context.var;
      const { message, thinkHarder, haiku } = context.req.valid("json");
      const earlier = chats.find(requester);
      if (earlier?.busy) throw new RequestError(STILL_WORKING, 409);
      const isHaikuChat = earlier !== null && !earlier.ended && earlier.haikuCanSee !== null;
      if (isHaikuChat && !chats.mayUseHaiku(requester)) {
        chats.end(requester);
        throw new RequestError("Only admins can use Haiku. Send it again to ask the home model.", 403);
      }
      // Like a second tab from before the switch. What you type there shouldn't go to Anthropic.
      if (isHaikuChat && !haiku) {
        throw new RequestError("This chat uses Haiku now. If that's OK, send it again. Or click New chat.", 409);
      }
      const session = earlier && !earlier.ended ? earlier : chats.start(requester);
      // Started before the reply does, so a second message right behind this one finds it busy.
      return streamEvents(context, async (sendEvent, pageClosed) => {
        if (earlier?.ended) sendEvent({ type: "info", text: "Your last chat ended, so this is a new one." });
        if (haiku && !isHaikuChat) sendEvent({ type: "info", text: "The home model is answering, not Haiku." });
        const events = buildChatEvents(approvals, requester.user, sendEvent, pageClosed);
        await answerMessage(session, sendEvent, () =>
          session.ask(message, events, chats.getToolsFor(requester, session), { thinkHarder }),
        );
      });
    })
    .post("/approve", readBody(approvalSchema), (context) => {
      const answer = context.req.valid("json");
      const [reply, outcome] = readApproval(answer);
      // Someone else's approval answers exactly like a missing one.
      if (!approvals.answer(answer.id, context.var.requester.user, reply, outcome))
        throw new RequestError("Nothing is waiting for that approval.", 404);
      return context.json({ ok: true });
    })
    .post("/stop", (context) => {
      chats.find(context.var.requester)?.stop(); // only ever your own chat
      return context.json({ ok: true });
    })
    .post("/new", (context) => {
      const { requester } = context.var;
      if (chats.find(requester)?.busy) throw new RequestError(STILL_WORKING, 409);
      chats.end(requester); // the next message starts the new one
      return context.json(buildStatus(requester));
    })
    .post("/haiku", readBody(haikuSchema), (context) => {
      const { requester } = context.var;
      if (chats.find(requester)?.busy) throw new RequestError(STILL_WORKING, 409);
      chats.startWithHaiku(requester, context.req.valid("json").canSee);
      return context.json(buildStatus(requester));
    });
}

function readApproval(answer: z.infer<typeof approvalSchema>): [ApprovalReply, ApprovalOutcome] {
  switch (answer.decision) {
    case "approve":
      return ["approve", "approved"];
    case "allow_for_chat":
      return ["allow_for_chat", "allowed_for_chat"];
    case "decline":
      return ["decline", "declined"];
    case "change":
      return [{ changeRequest: answer.message }, "change_requested"];
  }
}

type SendEvent = (event: ChatEvent) => void;

/**
 * Answers with one JSON object per line as things happen, so the page can show tool calls live. The page skips the
 * empty lines.
 *
 * @param run gets a function that sends an event, and a signal that's aborted when the page closes
 */
function streamEvents(
  context: Context,
  run: (sendEvent: SendEvent, pageClosed: AbortSignal) => Promise<void>,
): Response {
  context.header("content-type", "application/x-ndjson; charset=utf-8");
  return stream(context, async (response: StreamingApi) => {
    const page = new AbortController();
    response.onAbort(() => page.abort(new Error("The page was closed.")));
    // Lines go out in order without waiting: the stream keeps them until the page reads them.
    const sendLine = (line: string) => void response.write(`${line}\n`);
    sendLine("");
    const keepAlive = setInterval(sendLine, KEEP_ALIVE_MS, "");
    try {
      await run((event) => sendLine(JSON.stringify(event)), page.signal);
    } finally {
      clearInterval(keepAlive);
    }
  });
}

/**
 * Sends the answer, or what went wrong.
 */
async function answerMessage(session: ChatSession, sendEvent: SendEvent, ask: () => Promise<string>): Promise<void> {
  try {
    const answer = await ask();
    sendEvent({ type: "answer", text: answer, links: session.listSafeLinks(answer) });
  } catch (error) {
    if (error instanceof StoppedError) sendEvent({ type: "info", text: error.message });
    else if (error instanceof HaikuError) sendEvent({ type: "error", message: error.message });
    else sendEvent({ type: "error", message: describeError(error), busy: error instanceof BusyError });
  }
}

/**
 * Sends the page everything the AI does with a message, and asks there when something needs an OK.
 */
function buildChatEvents(
  approvals: Approvals,
  user: string | null,
  sendEvent: SendEvent,
  pageClosed: AbortSignal,
): ChatEvents {
  return {
    onToolCall: (name, args) => sendEvent({ type: "tool_call", name, args }),
    onToolResult: (name, { ok, declined, text }) =>
      sendEvent({
        type: "tool_result",
        name,
        ok,
        ...(declined ? { declined: true } : {}),
        ...(ok ? {} : { error: text }),
      }),
    onApprovalNeeded: (request, waitIsOver) =>
      approvals.wait({
        user,
        signal: AbortSignal.any([waitIsOver, pageClosed]),
        onAsk: (id) => sendEvent({ type: "approval_request", id, ...request }),
        onAnswered: (id, outcome, reply) =>
          sendEvent({
            type: "approval_result",
            id,
            outcome,
            ...(typeof reply === "object" ? { message: reply.changeRequest } : {}),
          }),
      }),
  };
}
